// SPDX-License-Identifier: MIT
import type { AppState } from '../app/state';
import type { Commands } from '../app/commands';
import { jsonTree } from '../core/source/data-tree';
import { indentUnit } from '../core/source/indentation';
import { reindentJson } from '../core/source/json-format';
import { validateJson } from '../core/source/validation';
import { DataSheetView, type DataSheetFormat } from './data-sheet-view';

const JSON_FORMAT: DataSheetFormat = {
  kind: 'json',
  name: 'json',
  keys: {
    source: 'dialog.jsonEditor.source',
    preview: 'dialog.jsonEditor.preview',
    hidePreview: 'dialog.jsonEditor.hidePreview',
    previewTooLarge: 'dialog.jsonEditor.previewTooLarge',
    invalid: 'dialog.jsonEditor.invalidJson',
  },
  validate: validateJson,
  validKey: 'sourceCheck.validJson',
  // A blank sheet shows an empty tree, not a syntax error.
  tree: (text) => {
    if (text.trim() === '') {
      return [];
    }
    const root = jsonTree(text);
    return root === null ? null : [{ label: null, node: root }];
  },
  format: (text, indentation) => {
    try {
      JSON.parse(text);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    // Re-indent the text itself rather than re-serialize the parsed value,
    // which would rewrite numbers (`1.0` → `1`) and lose big integers' digits.
    return { ok: true, text: reindentJson(text, indentUnit(indentation)) };
  },
};

/** The docked source surface for a JSON worksheet: a `DataSheetView` that reads its text as JSON. */
export class JsonSheetView extends DataSheetView {
  constructor(state: AppState, commands: Commands) {
    super(state, commands, JSON_FORMAT);
  }
}
