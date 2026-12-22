// SPDX-License-Identifier: MIT
/** A worksheet written from plain text: the rows of a table, or the lines of a text worksheet. */
import { forEachIndexSliced, type SliceOptions } from '../../scheduler';
import { LAST_ROW } from './area';
import { needsQuoting } from './cell-input';
import type { LossLog, XlsxExportLossKind } from './losses';
import { MAX_COL_INDEX } from './sheet-read';
import { MAX_CELL_TEXT, type SheetLook, sheetViews, type SheetWriter } from './sheet-write';
import type { WorkbookWriter } from './workbook-write';

/**
 * A cell counts as a plain number only when its text is the exact canonical
 * decimal form it would be shown in again (no leading zeros, no plus sign, no
 * exponent). Anything else (formatted numbers, leading zeros, dates) is kept
 * as text so the visible characters never change on export.
 */
const CANONICAL_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;

export function isCanonicalNumber(text: string): boolean {
  return CANONICAL_NUMBER.test(text) && Number.isFinite(Number(text)) && String(Number(text)) === text;
}

export interface TableLook extends SheetLook {
  /** Keep every cell as text, numbers too. */
  text?: boolean;
}

/** Write `rows` as worksheet `index` of `book`, which opens on it when `selected`; false when `slices` ended it early. */
export async function writeTable(
  book: WorkbookWriter,
  index: number,
  rows: readonly (readonly string[])[],
  look: TableLook,
  selected: boolean,
  losses: LossLog<XlsxExportLossKind>,
  slices: SliceOptions = {},
): Promise<boolean> {
  const { colWidths = [], text = false } = look;
  const name = book.names[index];
  const out = book.sheet({ font: look.font, wrap: look.wrap }, colWidths);
  const rowCount = Math.min(rows.length, LAST_ROW + 1);
  losses.add('rowLimit', name, rowCount, 0, rows.length - rowCount);
  let columnCount = 0;
  let widest = 0;
  const writeRow = (row: number): void => {
    const cells = rows[row];
    const count = Math.min(cells.length, MAX_COL_INDEX + 1);
    widest = Math.max(widest, cells.length);
    columnCount = Math.max(columnCount, count);
    out.startRow(row, { always: true });
    for (let col = 0; col < count; col++) {
      if (cells[col].length > MAX_CELL_TEXT) {
        losses.add('longText', name, row, col);
      }
      writeCell(out, col, cells[col], text);
    }
  };
  if (!(await forEachIndexSliced(rowCount, writeRow, slices))) {
    return false;
  }
  losses.add('columnLimit', name, 0, columnCount, widest - columnCount);
  book.pack.add(
    book.pathOf(index),
    'worksheet',
    out.finish({ views: sheetViews(look, selected), columnCount, after: '', last: '' }),
  );
  return true;
}

function writeCell(out: SheetWriter, col: number, text: string, asText: boolean): void {
  if (text === '') {
    return;
  }
  if (!asText && isCanonicalNumber(text)) {
    out.value(col, { type: 'number', value: Number(text) }, null, text);
  } else {
    out.text(col, text.slice(0, MAX_CELL_TEXT), null, needsQuoting(text));
  }
}
