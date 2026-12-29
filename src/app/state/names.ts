// SPDX-License-Identifier: MIT
/**
 * The defined names of a workbook as the user makes, changes and deletes them,
 * each time as one undoable step. What becomes of them when places move is in
 * `name-rewrites.ts`.
 */
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import { markedDefinition } from '../../core/formula/definition';
import { withNameChanged } from '../../core/formula/name-change';
import { nameKey, shiftedDefinition } from '../../core/formula/names';
import type { Operation } from '../../core/workbook/history';
import type { WorkbookName } from '../../core/workbook/names';
import type { RsfDocument } from '../../core/rsf/document';
import type { AppState } from './index';
import { ruleRewrites } from './rule-rewrites';
import { rewritesOn } from './structural-rewrites';
import type { Tab } from './types';

const replaced = (doc: RsfDocument, after: readonly WorkbookName[]): Operation => ({
  type: 'names',
  before: doc.names.list,
  after,
});

/** Add a name to the workbook. */
export const addName = (state: AppState, tab: Tab, doc: RsfDocument, name: WorkbookName): boolean =>
  state.pushEntry(tab, {
    label: 'history.addName',
    ops: [replaced(doc, [...doc.names.list, name])],
  });

export const deleteName = (state: AppState, tab: Tab, doc: RsfDocument, name: WorkbookName): boolean =>
  state.pushEntry(tab, {
    label: 'history.deleteName',
    ops: [
      replaced(
        doc,
        doc.names.list.filter((own) => own !== name),
      ),
    ],
  });

/** Have `now` take the place of `known`, a name of the same worksheet; formulas follow when it is called something else. */
export function changeName(
  state: AppState,
  tab: Tab,
  doc: RsfDocument,
  known: WorkbookName,
  now: WorkbookName,
): boolean {
  const names = (rename: (formula: string, sheetId: string | null) => string): WorkbookName[] =>
    doc.names.list.map((own) => {
      const next = own === known ? now : own;
      const formula = rename(next.formula, next.sheetId);
      return formula === next.formula ? next : { ...next, formula };
    });
  if (known.name === now.name) {
    return state.pushEntry(tab, {
      label: 'history.changeName',
      ops: [
        replaced(
          doc,
          names((own) => own),
        ),
      ],
    });
  }
  const renamed = (formula: string, sheetId: string | null): string =>
    withNameChanged(formula, (name, sheet) => doc.names.find(name, sheetId, sheet) === known, now.name);
  const onSheet = (formula: string, home: string): string =>
    renamed(formula, doc.sheetByName(home)?.id ?? null);
  return state.pushEntry(tab, {
    label: 'history.changeName',
    ops: [
      replaced(doc, names(renamed)),
      ...rewritesOn(doc.sheets, onSheet),
      ...ruleRewrites(doc.sheets, onSheet),
    ],
  });
}

/** How many formulas in cells use `own`. */
export function formulasWith(doc: RsfDocument, own: WorkbookName): number {
  let count = 0;
  for (const { id, formulas } of doc.sheets) {
    const isIt = (name: string, sheet: string | undefined): boolean =>
      doc.names.find(name, id, sheet) === own;
    for (const { template, start, end } of formulas.runs().flat()) {
      if (template.names && withNameChanged(template.src, isIt, '') !== template.src) {
        count += end - start + 1;
      }
    }
  }
  return count;
}

/** A name that completes a word of a formula, and what it stands for there. */
export interface NameChoice {
  name: string;
  meaning: string;
}

/** Most names that are offered for a word: the more is typed, the fewer there are. */
const MOST_CHOICES = 20;

/**
 * The names that complete `word` in the formula of a cell. `isName` when the
 * word is one already, even if longer ones start with it.
 */
export function nameChoices(
  doc: EditorDocument,
  word: string,
  row: number,
  col: number,
): { isName: boolean; names: NameChoice[] } {
  if (!isWorkbook(doc) || word === '' || doc.names.list.length === 0) {
    return { isName: false, names: [] };
  }
  const { activeSheetId } = doc;
  const start = nameKey(word);
  const found = doc.names.list.filter(
    (own) =>
      !own.hidden && nameKey(own.name).startsWith(start) && doc.names.find(own.name, activeSheetId) === own,
  );
  return {
    isName: found.some(({ name }) => nameKey(name) === start),
    names: found
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MOST_CHOICES)
      .map(({ name, formula }) => ({
        name,
        meaning: markedDefinition(shiftedDefinition(formula, row, col)),
      })),
  };
}
