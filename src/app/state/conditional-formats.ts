// SPDX-License-Identifier: MIT
/**
 * The active worksheet's conditional-formatting rules (Format > Conditional
 * Formatting…). An `.rsf` worksheet keeps them in the file
 * (`Worksheet.conditionalFormats`), so applying or clearing one is an
 * undoable history entry, like a data-validation rule. The dialog keeps one
 * rule per exact range: applying a rule replaces the one on the same range.
 */
import { activeSheetOf, isWorkbook } from '../../core/editor-document';
import {
  conditionalFormatRangesEqual,
  type CellConditionalFormat,
} from '../../core/workbook/conditional-format';
import type { AppState } from './index';
import type { Tab } from './types';

type Range = Pick<CellConditionalFormat, 'top' | 'left' | 'bottom' | 'right'>;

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

/** Apply (add or replace) a rule for its exact range; it becomes the most recent. */
export function setConditionalFormat(state: AppState, tab: Tab, format: CellConditionalFormat): boolean {
  return replaceConditionalFormats(
    state,
    tab,
    (rules) => [...rules.filter((cf) => !conditionalFormatRangesEqual(cf, format)), format],
    'history.setConditionalFormat',
  );
}

/** Clear the rule covering exactly `range`; false when there is none. */
export function clearConditionalFormat(state: AppState, tab: Tab, range: Range): boolean {
  return replaceConditionalFormats(
    state,
    tab,
    (rules) => rules.filter((cf) => !conditionalFormatRangesEqual(cf, range)),
    'history.clearConditionalFormat',
  );
}

/** The rule covering exactly `range` on the active worksheet, or null. */
export function conditionalFormatForRange(tab: Tab, range: Range): CellConditionalFormat | null {
  const doc = tab.doc;
  if (!isWorkbook(doc)) {
    return null;
  }
  return doc.activeSheet.conditionalFormats.find((cf) => conditionalFormatRangesEqual(cf, range)) ?? null;
}
