// SPDX-License-Identifier: MIT
/**
 * What the app says about a cell whose result is easy to take for something
 * else (`src/core/workbook/cell/hints.ts` finds them): a notice right after the
 * cell was typed or pasted, and the step that makes a number text again, as
 * it was typed. The formula bar has the same for the selected cell at any
 * time (`src/ui/cell/hint.ts`).
 */
import { cellLabel, isFormula, quoteSheetName } from '../../core/formula';
import { momentFromText } from '../../core/formula/text-number';
import { parseNumericText } from '../../core/formula/value';
import { isWorkbook } from '../../core/editor-document';
import { forEachIndexSliced } from '../../core/scheduler';
import {
  type CellPlace,
  changedNumber,
  findTextNumbers,
  formulaHints,
  type TextNumbers,
} from '../../core/workbook/cell/hints';
import { shownParts } from '../../core/workbook/cell/number-format';
import { applyCellStylePatch, type NumberFormat } from '../../core/workbook/cell/style';
import { cellTypeAt } from '../../core/workbook/cell/types';
import { type DayInYear, inputInYear, nearbyYears, withYear } from '../../core/workbook/date-years';
import { inputOfValue } from '../../core/workbook/entered-input';
import type { CellChange, Operation, StyleChange } from '../../core/workbook/history';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import { t } from '../i18n';
import { joinList } from '../list-text';
import type { AppState, Selection, Tab } from '../state';
import { styleOps, textsAsNumbers } from '../state/entered';
import type { NotifyPort } from '../ports/ui-port';

/** A button of a notice that goes on from the change the notice reports. */
export interface NoticeStep {
  label: string;
  run(): void;
}

/** The document of `tab` when its active worksheet has cells with formulas and numbers. */
export function hintedDoc(tab: Tab): RsfDocument | null {
  return isWorkbook(tab.doc) && tab.doc.activeSheet.kind === 'grid' ? tab.doc : null;
}

/** How many numbers a formula of `sheet` passes over, and where the first one is. */
export function textNumbersMessage({ count, first, functions }: TextNumbers, sheet: Worksheet): string {
  return t('cellHint.skipped.message', {
    functions: joinList(functions),
    n: count.toLocaleString('en-US'),
    cell: placeLabel(first, sheet),
  });
}

/** The name of a cell, with that of its worksheet when it is not `sheet`. */
export function placeLabel(place: CellPlace, sheet: Worksheet): string {
  const cell = cellLabel(place.row, place.col);
  return place.sheet === sheet ? cell : `${quoteSheetName(place.sheet.name)}!${cell}`;
}

/** The cells of column `col` that `isLike` finds, or none when the file changed meanwhile. */
export async function cellsInColumn(
  tab: Tab,
  col: number,
  isLike: (doc: RsfDocument, row: number) => boolean,
): Promise<Selection[]> {
  const doc = hintedDoc(tab);
  if (!doc) {
    return [];
  }
  const { revisionCounter: revision, activeSheet: sheet } = doc;
  const found: Selection[] = [];
  const look = (row: number): void => {
    if (isLike(doc, row)) found.push({ row, col });
  };
  const shouldStop = (): boolean =>
    tab.doc !== doc || doc.revisionCounter !== revision || doc.activeSheet !== sheet;
  return (await forEachIndexSliced(sheet.rowCount, look, { shouldStop })) ? found : [];
}

/** Make the numbers in `cells` that show other digits than the ones typed the text that was typed. */
export function keepAsText(state: AppState, tab: Tab, cells: readonly Selection[]): boolean {
  const doc = hintedDoc(tab);
  const changes = cells.flatMap(({ row, col }): CellChange[] => {
    const changed = doc && changedNumber(doc, row, col);
    return changed
      ? [{ row, col, before: changed.typed, after: inputOfValue({ type: 'string', value: changed.typed }) }]
      : [];
  });
  return state.bulkEdit(tab, changes, 'history.keepAsText');
}

/**
 * The years a date that was typed into the cell can be moved to, or none for
 * any other cell and for a date far from this year, which was typed with it.
 */
export function otherYears(doc: RsfDocument, { row, col }: Selection): DayInYear[] {
  const input = doc.getValue(row, col);
  if (isFormula(input) || cellTypeAt(doc, row, col) !== 'date') {
    return [];
  }
  const years = nearbyYears(new Date().getFullYear());
  const days = years.flatMap((year) => {
    const moved = inputInYear(input, year);
    const serial = moved === null ? null : (parseNumericText(moved) ?? momentFromText(moved));
    return moved === null || serial === null ? [] : [{ year, serial, isNow: moved === input }];
  });
  return days.some(({ isNow }) => isNow) ? days.filter(({ isNow }) => !isNow) : [];
}

/** Move the date in the cell to `year`; its format shows the year from then on when it is not this one. */
export function changeYear(state: AppState, tab: Tab, { row, col }: Selection, year: number): boolean {
  const doc = hintedDoc(tab);
  const input = doc?.getValue(row, col) ?? '';
  const moved = inputInYear(input, year);
  if (!doc || moved === null) {
    return false;
  }
  const changes: CellChange[] = [{ row, col, before: input, after: moved }];
  const before = doc.getStyle(row, col);
  const own = before?.numberFormat;
  const isSeen = year === new Date().getFullYear() || shownParts(own).year;
  const numberFormat = own && !isSeen ? withYear(own) : null;
  const styles = numberFormat
    ? [{ row, col, before, after: applyCellStylePatch(before, { numberFormat }) }]
    : [];
  const ops: Operation[] = [{ type: 'cells', changes }, ...styleOps(styles)];
  return state.pushEntry(tab, { label: 'history.changeYear', ops }, changes);
}

const TEXT: NumberFormat = { kind: 'number', decimals: 0, thousands: false, code: '@' };

/** Leave the texts in `cells` texts that nothing is said of any more: the format of their cells says that they are. */
export function leaveAsText(state: AppState, tab: Tab, cells: readonly Selection[]): boolean {
  const doc = hintedDoc(tab);
  const changes = doc
    ? cells.map(({ row, col }): StyleChange => {
        const before = doc.getStyle(row, col);
        return { row, col, before, after: applyCellStylePatch(before, { numberFormat: TEXT }) };
      })
    : [];
  return state.pushEntry(tab, { label: 'history.keepAsText', ops: styleOps(changes) });
}

/** Make the texts in `cells` the numbers they stand for. */
export function makeNumbers(state: AppState, tab: Tab, cells: readonly Selection[]): boolean {
  const doc = hintedDoc(tab);
  if (!doc) {
    return false;
  }
  const { changes, styles } = textsAsNumbers(doc, cells);
  const ops: Operation[] = changes.length > 0 ? [{ type: 'cells', changes }] : [];
  return state.pushEntry(tab, { label: 'history.makeNumbers', ops: [...ops, ...styleOps(styles)] }, changes);
}

/** Say what is easy to miss about the cell that was just typed. */
export function tellAfterTyping(state: AppState, ui: NotifyPort, tab: Tab, row: number, col: number): void {
  const doc = hintedDoc(tab);
  if (!doc) {
    return;
  }
  const changed = changedNumber(doc, row, col);
  if (changed) {
    ui.notify(t('notify.numberChanged', { ...changed }), 'info', tab, {
      label: t('cellHint.keepAsText'),
      run: () => keepAsText(state, tab, [{ row, col }]),
    });
    return;
  }
  const { revisionCounter: revision, activeSheet: sheet } = doc;
  const ranges = isFormula(doc.getValue(row, col)) ? formulaHints(doc, sheet, row, col)?.ranges : undefined;
  if (ranges?.length) {
    const isPast = (): boolean => tab.doc !== doc || doc.revisionCounter !== revision;
    void findTextNumbers(doc, ranges, isPast).then((found) => {
      if (found && !isPast()) {
        ui.notify(textNumbersMessage(found, sheet), 'info');
      }
    });
  }
}

/** Say how many of the pasted numbers show other digits than the ones that were copied. */
export function tellAfterPaste(
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  pasted: readonly CellChange[],
): void {
  const doc = hintedDoc(tab);
  const cells = doc ? pasted.filter(({ row, col }) => changedNumber(doc, row, col)) : [];
  if (cells.length === 0) {
    return;
  }
  const text =
    cells.length === 1
      ? t('notify.numberChanged', { ...changedNumber(doc!, cells[0].row, cells[0].col)! })
      : t('notify.numbersChanged', { n: cells.length.toLocaleString('en-US') });
  ui.notify(text, 'info', tab, {
    label: t('cellHint.keepAsText'),
    run: () => keepAsText(state, tab, cells),
  });
}
