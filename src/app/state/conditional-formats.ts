// SPDX-License-Identifier: MIT
/**
 * The active worksheet's conditional-formatting rules (Format > Conditional
 * Formatting…). An `.rsf` worksheet keeps them in the file
 * (`Worksheet.conditionalFormats`), so applying or clearing one is an
 * undoable history entry, like a data-validation rule. The dialog keeps one
 * rule per exact range: applying a rule replaces the one on the same range.
 */
import { activeSheetOf, isWorkbook } from '../../core/editor-document';
import { withFormulas } from '../../core/workbook/conditional/places';
import { type CellConditionalFormat, isOnRange, samePlaces } from '../../core/workbook/conditional/rule';
import type { Operation } from '../../core/workbook/history';
import type { PrintArea } from '../../core/print-layout';
import type { RsfDocument } from '../../core/rsf/document';
import type { AppState } from './index';
import type { Tab } from './types';

/** Replace the active worksheet's rules with `next` as one undoable entry; false when nothing changed. */
function replaceConditionalFormats(
  state: AppState,
  tab: Tab,
  next: (rules: readonly CellConditionalFormat[]) => readonly CellConditionalFormat[],
  label: string,
): boolean {
  const sheet = activeSheetOf(tab.doc);
  if (!sheet) {
    return false;
  }
  const before = sheet.conditionalFormats;
  const sheetId = sheet.id;
  return state.pushEntry(tab, {
    label,
    sheetId,
    ops: [{ type: 'conditionalFormats', before, after: next(before), sheetId }],
  });
}

/**
 * Apply a rule: in place of `instead`, or of the last rule on the same ranges
 * when that is left out; as the last one, which counts first, when there is
 * none (`null`).
 */
export function setConditionalFormat(
  state: AppState,
  tab: Tab,
  format: CellConditionalFormat,
  instead?: CellConditionalFormat | null,
): boolean {
  return replaceConditionalFormats(
    state,
    tab,
    (rules) => {
      const old = instead === undefined ? rules.filter((cf) => samePlaces(cf, format)).pop() : instead;
      const at = old ? rules.indexOf(old) : -1;
      return at < 0 ? [...rules, format] : rules.map((cf, i) => (i === at ? format : cf));
    },
    'history.setConditionalFormat',
  );
}

/** Clear the rules covering exactly `range`; false when there is none. */
export function clearConditionalFormat(state: AppState, tab: Tab, range: PrintArea): boolean {
  return replaceConditionalFormats(
    state,
    tab,
    (rules) => rules.filter((cf) => !isOnRange(cf, range)),
    'history.clearConditionalFormat',
  );
}

/** Clear one rule; false when the sheet does not have it. */
export function removeConditionalFormat(state: AppState, tab: Tab, format: CellConditionalFormat): boolean {
  return replaceConditionalFormats(
    state,
    tab,
    (rules) => rules.filter((cf) => cf !== format),
    'history.clearConditionalFormat',
  );
}

/** Swap a rule with the one after it, which counts before it, or with the one before it. */
export function moveConditionalFormat(
  state: AppState,
  tab: Tab,
  format: CellConditionalFormat,
  by: 1 | -1,
): boolean {
  return replaceConditionalFormats(
    state,
    tab,
    (rules) => {
      const at = rules.indexOf(format);
      const next = rules.slice();
      if (at >= 0 && rules[at + by]) {
        [next[at], next[at + by]] = [rules[at + by], rules[at]];
      }
      return next;
    },
    'history.setConditionalFormat',
  );
}

/** The last rule covering exactly `range` on the active worksheet, or null. */
export function conditionalFormatForRange(tab: Tab, range: PrintArea): CellConditionalFormat | null {
  const { doc } = tab;
  return isWorkbook(doc)
    ? (doc.activeSheet.conditionalFormats.filter((cf) => isOnRange(cf, range)).pop() ?? null)
    : null;
}

/**
 * What `rewrite` makes of the formulas in the rules of `sheets` where a
 * change of places or names reaches them: the same it makes of a formula on
 * the worksheet `home`.
 */
export const formatRewrites = (
  sheets: RsfDocument['sheets'],
  rewrite: (formula: string, home: string) => string,
): Operation[] =>
  sheets.flatMap(({ id: sheetId, name, conditionalFormats: before }) => {
    const after = withFormulas(before, (formula) => rewrite(formula, name));
    return after === before ? [] : [{ type: 'conditionalFormats' as const, before, after, sheetId }];
  });
