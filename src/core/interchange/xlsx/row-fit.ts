// SPDX-License-Identifier: MIT
/** How tall a row of the app has to be in its `.xlsx` file, where rows do not find their own height. */
import { isFormula } from '../../formula';
import type { Worksheet } from '../../workbook/worksheet';
import {
  APP_COL_WIDTH,
  ColumnWidths,
  lineUnits,
  MAX_ROW_POINTS,
  type SheetLook,
  textLines,
  textPoints,
  turnedPoints,
  turnOf,
} from './sheet/frame';

/** The height the text of a row needs, in points; `now` is how the app shows the worksheet. */
export function heightNeeded(
  sheet: Worksheet,
  now: Pick<SheetLook, 'colWidths' | 'wrap'> | null,
  row: number,
): number {
  const widths = new ColumnWidths(
    (now?.colWidths ?? []).map((px) => px || APP_COL_WIDTH),
    0,
  );
  let need = 0;
  for (let col = 0; row < sheet.rowCount && col < sheet.columnCount; col++) {
    const input = sheet.getValue(row, col);
    const style = sheet.getStyle(row, col);
    const turn = turnOf(style);
    if (input !== '' && turn) {
      need = Math.max(need, turnedPoints(isFormula(input) ? 0 : lineUnits(input), style, turn));
    } else if (input !== '') {
      const wraps = !isFormula(input) && ((style?.wrap ?? now?.wrap) || /[\r\n]/.test(input));
      const lines = (wraps ? textLines(input) : ['']).map((line) =>
        widths.lines(col, lineUnits(line), style),
      );
      need = Math.max(
        need,
        textPoints(
          lines.reduce((sum, n) => sum + n),
          style,
        ),
      );
    }
  }
  return Math.min(MAX_ROW_POINTS, need);
}
