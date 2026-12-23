// SPDX-License-Identifier: MIT
/**
 * DOM-independent layout for rendering a cell range as a screen-accurate
 * image (used by `ClipboardController.copyScreenshotAsPng`) that reflects
 * each cell's actual resolved
 * appearance on screen — bold/italic/underline, text and background color
 * (conditional formatting overriding a cell's own style, matching
 * `Grid.paintCell`'s precedence), and borders (matching
 * `resolveSharedBorder`'s shared-edge resolution). Column widths and row
 * height are supplied by the caller (the on-screen, zoom-scaled values)
 * rather than computed here.
 */
import { autoAlign } from './auto-align';
import { copyRows, type CellRange } from './clipboard';
import type { FormulaValue } from './formula/value';
import {
  borderSideValue,
  resolveSharedBorder,
  type BorderSideValue,
  type CellStyle,
  type HorizontalAlign,
  type VerticalAlign,
} from './workbook/cell-style';
import type { ConditionalFormatStyle } from './workbook/conditional-format';
import { mergeIndex, type MergedRange } from './workbook/merged-cells';
import { type JoinedCell, joinedCells } from './workbook/merged-layout';

/** A cell's fully resolved visual appearance, ready to paint. */
export interface CellVisualStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** `null` means "use the sheet's default text color". */
  textColor: string | null;
  /** `null` means "use the sheet's default cell background". */
  backgroundColor: string | null;
  borderTop: BorderSideValue | null;
  borderRight: BorderSideValue | null;
  borderBottom: BorderSideValue | null;
  borderLeft: BorderSideValue | null;
  /** Where the text sits across the cell. */
  align: HorizontalAlign;
  /** Where it sits up and down, when the cell says so. */
  verticalAlign?: VerticalAlign;
}

/** The minimal read-only surface `layoutStyledRangeForImage` needs from a document. */
export interface VisualDisplaySource {
  getDisplayValue(row: number, col: number): string;
  getStyle(row: number, col: number): CellStyle | null;
  getConditionalFormatStyle(row: number, col: number): ConditionalFormatStyle | null;
  /** The cell's value, for the automatic alignment of a cell that sets none (`auto-align.ts`). */
  evaluateCell(row: number, col: number): FormulaValue;
  readonly rowCount: number;
  readonly columnCount: number;
  /** Cells shown as one. */
  readonly merges?: readonly MergedRange[];
}

export interface StyledImageLayout {
  /** Display values of the visible rows in the range, row-major. */
  matrix: string[][];
  /** Resolved per-cell appearance, same shape as `matrix`. */
  styles: CellVisualStyle[][];
  /** The places that are not a cell of their own; see {@link joinedCells}. */
  joined: ReadonlyMap<number, JoinedCell | null>;
  /** Per-column pixel width, indexed from 0 (== `range.left`). */
  colWidths: number[];
  rowHeight: number;
}

/**
 * Resolve one cell's appearance exactly as `Grid.paintCell` does: a border
 * side is only painted directly on the sheet's first row/column, since every
 * other shared edge is already resolved (and painted once) from the
 * neighboring cell's opposite side. A cell with no alignment of its own
 * sits where `autoAlign` puts its value, as on screen. A merged cell ends at
 * `to`, and has the bottom and right edges of its last row and column.
 */
function resolveCellVisualStyle(
  source: VisualDisplaySource,
  row: number,
  col: number,
  to: { bottom: number; right: number } = { bottom: row, right: col },
): CellVisualStyle {
  const style = source.getStyle(row, col);
  const conditional = source.getConditionalFormatStyle(row, col);
  const lastRow = to.bottom === row ? style : source.getStyle(to.bottom, col);
  const lastCol = to.right === col ? style : source.getStyle(row, to.right);
  const below = to.bottom + 1 < source.rowCount ? source.getStyle(to.bottom + 1, col) : null;
  const right = to.right + 1 < source.columnCount ? source.getStyle(row, to.right + 1) : null;
  return {
    bold: !!style?.bold,
    italic: !!style?.italic,
    underline: !!style?.underline,
    align: style?.horizontalAlign ?? autoAlign(source.evaluateCell(row, col)),
    verticalAlign: style?.verticalAlign,
    textColor: conditional?.textColor ?? style?.textColor ?? null,
    backgroundColor: conditional?.backgroundColor ?? style?.backgroundColor ?? null,
    borderTop: row === 0 ? borderSideValue(style, 'borderTop') : null,
    borderLeft: col === 0 ? borderSideValue(style, 'borderLeft') : null,
    borderBottom: resolveSharedBorder(
      borderSideValue(lastRow, 'borderBottom'),
      borderSideValue(below, 'borderTop'),
    ),
    borderRight: resolveSharedBorder(
      borderSideValue(lastCol, 'borderRight'),
      borderSideValue(right, 'borderLeft'),
    ),
  };
}

export function layoutStyledRangeForImage(
  source: VisualDisplaySource,
  range: CellRange,
  hidden: ReadonlySet<number> | null,
  colWidths: number[],
  rowHeight: number,
): StyledImageLayout {
  const matrix: string[][] = [];
  const styles: CellVisualStyle[][] = [];
  const rows = copyRows(range, hidden);
  const cols = Array.from({ length: range.right - range.left + 1 }, (_, i) => range.left + i);
  const joined = joinedCells(mergeIndex(source.merges ?? []), rows, cols);
  rows.forEach((r, i) => {
    const row: string[] = [];
    const styleRow: CellVisualStyle[] = [];
    cols.forEach((c, j) => {
      const block = joined.get(i * cols.length + j)?.block;
      const [top, left] = block ? [block.top, block.left] : [r, c];
      row.push(source.getDisplayValue(top, left));
      styleRow.push(resolveCellVisualStyle(source, top, left, block));
    });
    matrix.push(row);
    styles.push(styleRow);
  });
  return { matrix, styles, joined, colWidths, rowHeight };
}
