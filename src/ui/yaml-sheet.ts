// SPDX-License-Identifier: MIT
import { visit } from 'yaml';
import type { AppState } from '../app/state';
import type { Commands } from '../app/commands';
import { t } from '../app/i18n';
import { yamlTree } from '../core/source/data-tree';
import { validateYaml } from '../core/source/validation';
import { duplicateYamlKey, readYaml } from '../core/source/yaml-documents';
import { DataSheetView, type DataSheetFormat } from './data-sheet-view';
import { problemText } from './source/problem-bar';

const YAML_FORMAT: DataSheetFormat = {
  kind: 'yaml',
  name: 'yaml',
  keys: {
    source: 'dialog.yamlEditor.source',
    preview: 'dialog.yamlEditor.preview',
    hidePreview: 'dialog.yamlEditor.hidePreview',
    previewTooLarge: 'dialog.yamlEditor.previewTooLarge',
    invalid: 'dialog.yamlEditor.invalidYaml',
  },
  validate: validateYaml,
  validKey: 'sourceCheck.validYaml',
  // One top-level node per document when the text has several (`---`).
  tree: (text) => {
    const docs = yamlTree(text);
    return docs === null
      ? null
      : docs.map((node, i) => ({
          label: docs.length > 1 ? t('dataTree.document', { n: i + 1 }) : null,
          node,
        }));
  },
  // An empty document counts as "nothing to do", not an error — it parses
  // to `null`, but there is nothing useful to pretty-print, so a blank sheet
  // stays blank instead of gaining a literal "null" (#557).
  format: (text, { width }) => {
    if (text.trim() === '') {
      return { ok: true, text };
    }
    // Re-print the parsed documents rather than their values, so comments,
    // an empty value (`aaa:`), `~`, quoting and number spellings stay as
    // written; only indentation and spacing are normalized.
    const read = readYaml(text);
    if ('tooDeepAt' in read || read.errors.length > 0 || read.documents.some(duplicateYamlKey)) {
      // Said as the line under the editor says it: the check there reports all of these.
      const problem = validateYaml(text);
      return { ok: false, error: problem ? problemText(problem) : '' };
    }
    const { documents } = read;
    for (const doc of documents) {
      // Lay non-empty flow collections (`[1, 2]`, `{a: 1}`) out as blocks,
      // one item per line, as Format always has.
      visit(doc, {
        Collection(_, node) {
          if (node.items.length > 0) {
            node.flow = false;
          }
        },
      });
    }
    return { ok: true, text: documents.map((doc) => doc.toString({ indent: width })).join('') };
  },
};

/**
 * The docked source surface for a YAML worksheet: a `DataSheetView` that
 * reads and prints its text with the `yaml` package instead of
 * `JSON.parse`/`JSON.stringify` (see
 * `knowledge/operations/security-threat-model.md` § Dependency policy for why
 * this one dependency was added).
 */
export class YamlSheetView extends DataSheetView {
  constructor(state: AppState, commands: Commands) {
    super(state, commands, YAML_FORMAT);
  }
}
