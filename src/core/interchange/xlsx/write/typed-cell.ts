// SPDX-License-Identifier: MIT
/** What a cell of the file is to hold once a value was typed into it: a formula is not one. */
import { type FormulaValue, literalToValue } from '../../../formula';
import type { RsfDocument } from '../../../rsf/document';
import { serialInFile } from '../../../workbook/cell/number-format';
import type { NumberFormat } from '../../../workbook/cell/style';
import { runsForText } from '../../../workbook/rich-text';
import type { Worksheet } from '../../../workbook/worksheet';
import { FIRST_DAY, showsDay } from '../days-1904';
import type { Write } from '../edit-plan';
import type { LossLog, XlsxEditLossKind } from '../losses';
import type { ReadNumberFormat } from '../number-format';
import type { StylePatcher } from '../patch/style';
import { MAX_CELL_TEXT } from '../sheet/frame';
import { richItem } from './shared-strings';

export interface TypedContext {
  doc: RsfDocument;
  losses: LossLog<XlsxEditLossKind>;
  /** The number format that a cell format of the file has. */
  numberOf(format: number): ReadNumberFormat | undefined;
  /** The styles of the file, once they get new ones. */
  styles(): StylePatcher | null | undefined;
  /** The file counts its days from 1904. */
  date1904: boolean;
}

/** `value` no longer than a cell of the format can hold. */
export const cutText = (value: FormulaValue): FormulaValue =>
  value.type === 'string' && value.value.length > MAX_CELL_TEXT
    ? { type: 'string', value: value.value.slice(0, MAX_CELL_TEXT) }
    : value;

/** Text as it was typed: a number when the app reads it as one, by the cell's format in the file. */
export function typedCell(
  { doc, losses, numberOf, styles, date1904 }: TypedContext,
  sheet: Worksheet,
  row: number,
  col: number,
  input: string,
): Write {
  const read = literalToValue(input);
  const value = cutText(read);
  if (value !== read) {
    losses.add('longText', sheet.name, row, col);
  }
  const style = sheet.getStyle(row, col);
  if (date1904 && isEarlyDay(value, style?.numberFormat)) {
    losses.add('earlyDate', sheet.name, row, col);
    const text: FormulaValue = { type: 'string', value: doc.getSheetDisplayValue(sheet.id, row, col) };
    return () => ({ kind: 'value', value: text });
  }
  const runs = value === read ? runsForText(style?.runs, input) : null;
  return (format) => {
    const number = numberOf(format);
    const serial =
      value.type === 'string' && number?.isDate ? serialInFile(value.value, style?.numberFormat) : null;
    if (serial !== null) {
      return { kind: 'value', value: { type: 'number', value: serial } };
    }
    const text = number?.isText ? cutText({ type: 'string', value: input }) : value;
    const font = runs && text.type === 'string' ? styles()?.font : undefined;
    return { kind: 'value', value: text, rich: font && richItem(runs!, style, font) };
  };
}

/** Whether `value` is shown as a day before the first one a file has that counts from 1904. */
function isEarlyDay(value: FormulaValue, format: NumberFormat | undefined): boolean {
  const day =
    value.type === 'number'
      ? value.value
      : value.type === 'string'
        ? serialInFile(value.value, format)
        : null;
  return day !== null && day < FIRST_DAY && showsDay(format);
}
