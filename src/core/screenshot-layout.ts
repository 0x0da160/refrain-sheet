// SPDX-License-Identifier: MIT
/**
 * DOM-independent layout for rendering a cell range as a screen-accurate
 * image (used by `ClipboardController.copyScreenshotAsPng`) that reflects
 * each cell's actual resolved
 * appearance on screen — bold/italic/underline, text and background color
 * (with what conditional formats make of them), and borders (matching
 * `resolveSharedBorder`'s shared-edge resolution). Column widths and row
 * height are supplied by the caller (the on-screen, zoom-scaled values)
 * rather than computed here; which rows are taller for their text is for
 * whoever can measure text.
 */
import { autoAlign } from './auto-align';
import { copyRows, type CellRange } from './clipboard';
import type { DrawnValue } from './formula/format-draw';
import type { FormulaValue } from './formula/value';
import { gridlineOver } from './workbook/cell/fill';
import { drawnByCode, shownTextColor } from './workbook/cell/number-format';
import {
  borderSideValue,
  resolveSharedBorder,
  type BorderSideValue,
  type HorizontalAlign,
  type VerticalAlign,
} from './workbook/cell/style';
import type { ShownStyle } from './workbook/conditional/shown';
import { type CellEdges, edgesPast, type HiddenSpans, spanAt } from './workbook/hidden-lines';
import { mergeIndex, type MergedRange } from './workbook/merged-cells';
import { type JoinedCell, joinedCells } from './workbook/merged-layout';
import { runsForText, type TextRun } from './workbook/rich-text';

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
  /** The colors of the gridlines at its right and its bottom, where a fill covers them. */
  lineRight: string | null;
  lineBottom: string | null;
  /** Where the text sits across the cell. */
  align: HorizontalAlign;
  /** Where it sits up and down, when the cell says so. */
  verticalAlign?: VerticalAlign;
  /** A character its number format repeats until the cell is full, and where in the text. */
  filler: DrawnValue['fill'];
  /** The look as the cell has it, for what the fields above leave out: its fonts, lines, fills and layout. */
  look: ShownStyle | null;
  /** The parts of its text with a look of their own. */
  runs: readonly TextRun[] | null;
  /** What it holds: a number is never cut or wrapped, and only text goes on beside its cell. */
  value: FormulaValue;
  /** Whether it holds nothing, so that longer text beside it goes on over it. */
  blank: boolean;
}

/** The minimal read-only surface `layoutStyledRangeForImage` needs from a document. */
export interface VisualDisplaySource {
  getDisplayValue(row: number, col: number): string;
  /** How the cell looks, with what its table and the conditional formats make of it. */
  getStyle(row: number, col: number): ShownStyle | null;
  /** The cell's value, for the automatic alignment of a cell that sets none (`auto-align.ts`). */
  evaluateCell(row: number, col: number): FormulaValue;
  /** What was typed into a cell of a worksheet; a CSV table, whose cells take no text of others, has none. */
  getInput?(row: number, col: number): string;
  /** The heights a person gave rows (document row → px at 100%). */
  readonly rowHeights?: ReadonlyMap<number, number>;
  readonly rowCount: number;
  readonly columnCount: number;
  /** Cells shown as one. */
  readonly merges?: readonly MergedRange[];
  /** Rows and columns a person hid, which the image leaves out as the sheet does. */
  readonly hiddenRows?: HiddenSpans;
  readonly hiddenCols?: HiddenSpans;
}

export interface StyledImageLayout {
  /** Display values of the visible rows in the range, row-major. */
  matrix: string[][];
  /** Resolved per-cell appearance, same shape as `matrix`. */
  styles: CellVisualStyle[][];
  /** The places that are not a cell of their own; see {@link joinedCells}. */
  joined: ReadonlyMap<number, JoinedCell | null>;
  /** The pixel width of each column shown, from the left. */
  colWidths: number[];
  rowHeight: number;
  /** The height a person gave each row shown, px at 100%, or null. */
  setHeights: Array<number | null>;
}

/**
 * Resolve one cell's appearance exactly as `Grid.paintCell` does: a border
 * side is only painted directly in the first row/column, since every
 * other shared edge is already resolved (and painted once) from the
 * neighboring cell's opposite side. That neighbor is not in the picture for
 * its `first` row and column, which have the line for it. A cell with no alignment of its own
 * sits where `autoAlign` puts its value, as on screen. A merged cell ends at
 * the `edges` of its block, and has those of its last row and column.
 */
function resolveCellVisualStyle(
  source: VisualDisplaySource,
  row: number,
  col: number,
  edges: CellEdges,
  first: { row: boolean; col: boolean },
): CellVisualStyle {
  const style = source.getStyle(row, col);
  const isShown = (spans: HiddenSpans | undefined, at: number): boolean =>
    at >= 0 && !spanAt(spans ?? [], at);
  const above = first.row && isShown(source.hiddenRows, row - 1) ? source.getStyle(row - 1, col) : null;
  const before = first.col && isShown(source.hiddenCols, col - 1) ? source.getStyle(row, col - 1) : null;
  const lastRow = edges.bottom === row ? style : source.getStyle(edges.bottom, col);
  const lastCol = edges.right === col ? style : source.getStyle(row, edges.right);
  const below = edges.below < source.rowCount ? source.getStyle(edges.below, col) : null;
  const right = edges.after < source.columnCount ? source.getStyle(row, edges.after) : null;
  const value = source.evaluateCell(row, col);
  const drawn = drawnByCode(value, style?.numberFormat);
  const backgroundColor = style?.backgroundColor ?? null;
  return {
    look: style,
    runs: style?.runs ? runsForText(style.runs, source.getDisplayValue(row, col)) : null,
    value,
    blank: source.getInput?.(row, col) === '',
    bold: !!style?.bold,
    italic: !!style?.italic,
    underline: !!style?.underline,
    align: style?.horizontalAlign ?? autoAlign(value),
    verticalAlign: style?.verticalAlign,
    filler: drawn?.fill ?? null,
    textColor: shownTextColor(drawn, style) || null,
    backgroundColor,
    lineRight: gridlineOver(backgroundColor, right?.backgroundColor),
    lineBottom: gridlineOver(backgroundColor, below?.backgroundColor),
    borderTop:
      edges.onTop || first.row
        ? resolveSharedBorder(borderSideValue(above, 'borderBottom'), borderSideValue(style, 'borderTop'))
        : null,
    borderLeft:
      edges.onLeft || first.col
        ? resolveSharedBorder(borderSideValue(before, 'borderRight'), borderSideValue(style, 'borderLeft'))
        : null,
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
  const { hiddenRows = [], hiddenCols = [] } = source;
  const rows = copyRows(range, hidden).filter((row) => !spanAt(hiddenRows, row));
  const cols = Array.from({ length: range.right - range.left + 1 }, (_, i) => range.left + i).filter(
    (col) => !spanAt(hiddenCols, col),
  );
  if (cols.length === 0) {
    return { matrix, styles, joined: new Map(), colWidths: [], rowHeight, setHeights: [] };
  }
  const joined = joinedCells(mergeIndex(source.merges ?? []), rows, cols);
  rows.forEach((r, i) => {
    const row: string[] = [];
    const styleRow: CellVisualStyle[] = [];
    cols.forEach((c, j) => {
      const block = joined.get(i * cols.length + j)?.block;
      const span = block ?? { top: r, left: c, bottom: r, right: c };
      const { top, left } = span;
      row.push(source.getDisplayValue(top, left));
      const edges = edgesPast(span, hiddenRows, hiddenCols);
      styleRow.push(resolveCellVisualStyle(source, top, left, edges, { row: i === 0, col: j === 0 }));
    });
    matrix.push(row);
    styles.push(styleRow);
  });
  const widths = cols.map((col) => colWidths[col - range.left]);
  const setHeights = rows.map((row) => source.rowHeights?.get(row) ?? null);
  return { matrix, styles, joined, colWidths: widths, rowHeight, setHeights };
}
