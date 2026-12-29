// SPDX-License-Identifier: MIT
/**
 * The defined names of a workbook as the user makes, changes and deletes them,
 * each time as one undoable step. What becomes of them when places move is in
 * `name-rewrites.ts`.
 */
import { withNameChanged } from '../../core/formula/name-change';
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
