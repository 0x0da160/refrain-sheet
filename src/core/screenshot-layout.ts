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
} from './workbook/cell-style';
import type { ConditionalFormatStyle } from './workbook/conditional-format';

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
}

export interface StyledImageLayout {
  /** Display values of the visible rows in the range, row-major. */
  matrix: string[][];
  /** Resolved per-cell appearance, same shape as `matrix`. */
  styles: CellVisualStyle[][];
  /** Per-column pixel width, indexed from 0 (== `range.left`). */
  colWidths: number[];
  rowHeight: number;
}

/**
 * Resolve one cell's appearance exactly as `Grid.paintCell` does: a border
 * side is only painted directly on the sheet's first row/column, since every
 * other shared edge is already resolved (and painted once) from the
 * neighboring cell's opposite side. A cell with no alignment of its own
 * sits where `autoAlign` puts its value, as on screen.
 */
function resolveCellVisualStyle(source: VisualDisplaySource, row: number, col: number): CellVisualStyle {
  const style = source.getStyle(row, col);
  const conditional = source.getConditionalFormatStyle(row, col);
  const below = row + 1 < source.rowCount ? source.getStyle(row + 1, col) : null;
  const right = col + 1 < source.columnCount ? source.getStyle(row, col + 1) : null;
  return {
    bold: !!style?.bold,
    italic: !!style?.italic,
    underline: !!style?.underline,
    align: style?.horizontalAlign ?? autoAlign(source.evaluateCell(row, col)),
    textColor: conditional?.textColor ?? style?.textColor ?? null,
    backgroundColor: conditional?.backgroundColor ?? style?.backgroundColor ?? null,
    borderTop: row === 0 ? borderSideValue(style, 'borderTop') : null,
    borderLeft: col === 0 ? borderSideValue(style, 'borderLeft') : null,
    borderBottom: resolveSharedBorder(
      borderSideValue(style, 'borderBottom'),
      borderSideValue(below, 'borderTop'),
    ),
    borderRight: resolveSharedBorder(
      borderSideValue(style, 'borderRight'),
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
  for (const r of copyRows(range, hidden)) {
    const row: string[] = [];
    const styleRow: CellVisualStyle[] = [];
    for (let c = range.left; c <= range.right; c++) {
      row.push(source.getDisplayValue(r, c));
      styleRow.push(resolveCellVisualStyle(source, r, c));
    }
    matrix.push(row);
    styles.push(styleRow);
  }
  return { matrix, styles, colWidths, rowHeight };
}
