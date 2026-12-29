// SPDX-License-Identifier: MIT
/**
 * Rows whose height the file leaves to the text in them. The app measures
 * them when it draws them; here it only matters which are likely taller than
 * usual, since the rest of their cells then show where they place their text.
 */
import type { CellMemo } from '../../../workbook/cell/memo';
import type { FormulaValue } from '../../../formula/value';
import type { CellStyle } from '../../../workbook/cell/style';

/** About the width of a letter in the usual font, px; one of Japanese or Chinese takes two. */
const LETTER = 7;
const FULL_WIDTH = /[\u1100-\u11FF\u2E80-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60]/g;
/** A font this large makes its row taller than usual, points. */
const LARGE_FONT = 16;
/** The width a column is taken to have when it is fitted to its text, px. */
const FITTED_WIDTH = 320;

/** The room a row of the usual height has for turned text, px. */
const USUAL_ROOM = 20;

const isLarge = (style: CellStyle): boolean => (style.fontSize ?? 0) >= LARGE_FONT;

/** Whether text of this look can need more room than a line of the usual height. */
export const canGrow = (style: CellStyle): boolean =>
  style.wrap === true || style.rotation !== undefined || isLarge(style);

/** Whether `text` with a look that {@link canGrow} likely does, in a column `width` px wide. */
function isTall(text: string, style: CellStyle, width: number): boolean {
  if (text === '' || isLarge(style)) {
    return text !== '';
  }
  if (style.rotation !== undefined) {
    return text.length * LETTER > USUAL_ROOM;
  }
  return (
    text.includes('\n') ||
    (text.length * 2 * LETTER > width &&
      (text.length + (text.match(FULL_WIDTH)?.length ?? 0)) * LETTER > width)
  );
}

/** What was read of a worksheet's cells. */
interface ReadCells {
  readonly inputs: readonly (readonly string[])[];
  /** What the file has for the formulas among them. */
  readonly stored: CellMemo<FormulaValue>;
  readonly styles: ReadonlyMap<number, ReadonlyMap<number, CellStyle | null>>;
  /** The widths of the columns, px; without one, a column is fitted to its text. */
  readonly widths: readonly number[];
}

/**
 * Text goes at the bottom of its cell unless the file says otherwise. Has
 * `place` say so for the cells of those of `rows` that likely grow taller
 * than usual; the styles read so far say so of every other place.
 */
export function placeInGrownRows(
  rows: Iterable<number>,
  { inputs, stored, styles, widths }: ReadCells,
  place: (row: number, col: number, style: CellStyle) => void,
): void {
  const placed = new Map<CellStyle | null, CellStyle>();
  for (const row of rows) {
    const looks = styles.get(row);
    const isGrown = inputs[row].some((input, col) => {
      const style = looks?.get(col);
      if (!style || input === '' || !canGrow(style)) {
        return false;
      }
      const result = stored.get(row, col);
      return isTall(result?.type === 'string' ? result.value : input, style, widths[col] ?? FITTED_WIDTH);
    });
    for (let col = 0; isGrown && col < inputs[row].length; col++) {
      const style = looks?.get(col) ?? null;
      if (inputs[row][col] && style?.verticalAlign === undefined) {
        const low = placed.get(style) ?? { ...style, verticalAlign: 'bottom' };
        placed.set(style, low);
        place(row, col, low);
      }
    }
  }
}
