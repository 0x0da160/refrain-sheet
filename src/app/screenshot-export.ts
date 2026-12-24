// SPDX-License-Identifier: MIT
/**
 * Renders a cell range to a PNG blob reproducing each cell's actual
 * on-screen appearance: the active color theme's default cell
 * background/text color, the current sheet font and zoom level, whether
 * cells are wrapping (`view.wrap`), and any per-cell bold/italic/underline,
 * text/background color, and border a user has applied (including
 * conditional formatting). Used by the "Copy Image" menu command
 * (`ClipboardController.copyScreenshotAsPng`). Column widths and the base
 * (single-line) row height mirror the grid's own on-screen sizing
 * (`onScreenGeometry`) rather than auto-fitting to content, so the captured
 * image matches what was visible; when wrapping is off, overflowing text is
 * ellipsis-truncated the same way the live grid clips it; when it is on, a
 * row grows exactly like `Grid.computeRowHeight` does, and the wrapped text
 * itself is painted line by line (`core/text-wrap.ts`). Because this is a
 * synthetic re-render rather than a literal DOM/canvas capture, transient
 * state like the selection highlight is never reproduced.
 *
 * Border line style (solid/dashed/dotted/double) is not reproduced — every
 * border is painted solid at its configured color and width — since canvas
 * has no native equivalent and pixel-exact dash patterns are not the point
 * of this feature. `doc` is injected (never the global `document`), matching
 * `file-access.ts`.
 */
import { isWorkbook, type EditorDocument } from '../core/editor-document';
import type { CellRange } from '../core/clipboard';
import { isLightFill } from '../core/markdown-theme';
import { literalToValue } from '../core/formula/value';
import { BORDER_WIDTH_PX, type BorderSideValue, type VerticalAlign } from '../core/workbook/cell-style';
import {
  layoutStyledRangeForImage,
  type CellVisualStyle,
  type StyledImageLayout,
  type VisualDisplaySource,
} from '../core/screenshot-layout';
import { countVisualLines, rowHeightForLines, wrapVisualLines } from '../core/text-wrap';
import type { CellLook } from '../core/workbook/sheet-tables';
import type { Tab } from './state';
import { hiddenLinesOn } from './state/hidden-lines';

/**
 * Kept in sync with `COL_WIDTH`/`ROW_HEIGHT`/`WRAP_LINE_HEIGHT`/
 * `WRAP_VERTICAL_PAD`/`MAX_WRAP_LINES` in `src/ui/grid/geometry.ts` and the
 * `.vcell` horizontal padding in `src/styles/grid.css` (the default, unzoomed
 * metrics — this module scales them by the same zoom ratio the grid uses,
 * derived from the already-scaled `rowHeight` `onScreenGeometry` returns).
 */
const DEFAULT_COL_WIDTH = 104;
const DEFAULT_ROW_HEIGHT = 24;
const WRAP_LINE_HEIGHT = 18;
const WRAP_VERTICAL_PAD = 8;
const MAX_WRAP_LINES = 12;
const CELL_PADDING_X = 6;
const FALLBACK_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const FALLBACK_FONT_SIZE = '13px';
const FALLBACK_TEXT_COLOR = '#1a1a1a';
const FALLBACK_CELL_BG = '#ffffff';
const FALLBACK_GRID_LINE = '#c9c9c9';

/** The on-screen column widths and row height for `range`, at the tab's current zoom. */
export function onScreenGeometry(
  tab: Pick<Tab, 'colWidths' | 'zoom'>,
  range: CellRange,
): { colWidths: number[]; rowHeight: number } {
  const zoom = (tab.zoom || 100) / 100;
  const colWidths: number[] = [];
  for (let c = range.left; c <= range.right; c++) {
    const w = tab.colWidths[c];
    colWidths.push(Math.round((w && w > 0 ? w : DEFAULT_COL_WIDTH) * zoom));
  }
  return { colWidths, rowHeight: Math.round(DEFAULT_ROW_HEIGHT * zoom) };
}

/**
 * What the active sheet of `doc` shows, its cells looking as `look` says (`shownLook`);
 * a plain CSV document carries no per-cell styling.
 */
export function asVisualDisplaySource(doc: EditorDocument, look?: CellLook): VisualDisplaySource {
  if (isWorkbook(doc)) {
    return {
      getDisplayValue: (row, col) => doc.getDisplayValue(row, col),
      getStyle: look ?? ((row, col) => doc.getStyle(row, col)),
      getConditionalFormatStyle: (row, col) => doc.getConditionalFormatStyle(row, col),
      evaluateCell: (row, col) => doc.evaluateCell(row, col),
      rowCount: doc.rowCount,
      columnCount: doc.columnCount,
      merges: doc.activeSheet.merges,
      hiddenRows: hiddenLinesOn(doc.activeSheet, 'row'),
      hiddenCols: hiddenLinesOn(doc.activeSheet, 'col'),
    };
  }
  return {
    getDisplayValue: (row, col) => doc.getDisplayValue(row, col),
    getStyle: () => null,
    getConditionalFormatStyle: () => null,
    evaluateCell: (row, col) => literalToValue(doc.getValue(row, col)),
    rowCount: doc.rowCount,
    columnCount: doc.columnCount,
  };
}

interface GridAppearance {
  fontFamily: string;
  fontSize: string;
  textColor: string;
  /** The same on a light fill, which the dark look's light text could not be read on. */
  textOnLight: string;
  cellBg: string;
  gridLine: string;
}

/**
 * Samples the live grid's resolved theme/font colors via a hidden probe cell
 * appended to the real `.vgrid-canvas`, so this file never duplicates the
 * theme color tokens or sheet-font stacks declared in `styles.css` — it
 * reads whatever the browser actually resolved for the current theme and
 * font choice. Falls back to fixed defaults when no grid is rendered (e.g. a
 * non-DOM test).
 */
function sampleGridAppearance(doc: Document): GridAppearance {
  const fallback: GridAppearance = {
    fontFamily: FALLBACK_FONT_FAMILY,
    fontSize: FALLBACK_FONT_SIZE,
    textColor: FALLBACK_TEXT_COLOR,
    textOnLight: FALLBACK_TEXT_COLOR,
    cellBg: FALLBACK_CELL_BG,
    gridLine: FALLBACK_GRID_LINE,
  };
  const canvasEl = doc.querySelector<HTMLElement>('.vgrid-canvas');
  const view = doc.defaultView;
  if (!canvasEl || !view) {
    return fallback;
  }
  const probe = doc.createElement('div');
  probe.className = 'vcell';
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.left = '-9999px';
  probe.style.top = '0';
  canvasEl.append(probe);
  const computed = view.getComputedStyle(probe);
  probe.classList.add('light-fill');
  const textOnLight = computed.color || fallback.textOnLight;
  probe.classList.remove('light-fill');
  const appearance: GridAppearance = {
    fontFamily: computed.fontFamily || fallback.fontFamily,
    fontSize: computed.fontSize || fallback.fontSize,
    textColor: computed.color || fallback.textColor,
    textOnLight,
    cellBg: computed.backgroundColor || fallback.cellBg,
    gridLine: computed.borderRightColor || fallback.gridLine,
  };
  probe.remove();
  return appearance;
}

function cellFont(appearance: GridAppearance, style: CellVisualStyle): string {
  return `${style.italic ? 'italic ' : ''}${style.bold ? 'bold ' : ''}${appearance.fontSize} ${appearance.fontFamily}`;
}

/** Truncates `text` with an ellipsis so it fits `maxWidth` under the context's current font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0 || ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo === 0 ? '' : text.slice(0, lo) + ellipsis;
}

/** Underlines one already-painted line of text at `textY`, matching its measured width. */
function underlineLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  color: string,
  textX: number,
  textY: number,
  maxWidth: number,
): void {
  const textWidth = Math.min(ctx.measureText(text).width, maxWidth);
  const underlineY = Math.round(textY + 6);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(textX, underlineY);
  ctx.lineTo(textX + textWidth, underlineY);
  ctx.stroke();
}

/** `text` with the character its number format repeats, as often as `width` has room for. */
function filled(
  ctx: CanvasRenderingContext2D,
  text: string,
  filler: CellVisualStyle['filler'],
  width: number,
): string {
  if (!filler) {
    return text;
  }
  const free = width - ctx.measureText(text).width;
  const times = Math.floor(free / Math.max(1, ctx.measureText(filler.text).width));
  return text.slice(0, filler.at) + filler.text.repeat(Math.max(0, times)) + text.slice(filler.at);
}

function paintCellText(
  ctx: CanvasRenderingContext2D,
  value: string,
  style: CellVisualStyle,
  appearance: GridAppearance,
  x: number,
  y: number,
  w: number,
  h: number,
  rowHeight: number,
  wrapLineHeight: number | null,
): void {
  if (value === '' && !style.filler) {
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.font = cellFont(appearance, style);
  const { backgroundColor: fill } = style;
  const usual = fill && isLightFill(fill) ? appearance.textOnLight : appearance.textColor;
  const color = style.textColor ?? usual;
  ctx.fillStyle = color;
  const contentWidth = w - CELL_PADDING_X * 2;
  const text = filled(ctx, value, style.filler, contentWidth);
  // Where a line of `width` starts, for the cell's alignment.
  const startX = (width: number): number => {
    const free = Math.max(0, contentWidth - width);
    const offset = style.align === 'center' ? free / 2 : style.align === 'right' ? free : 0;
    return x + CELL_PADDING_X + offset;
  };
  // How far down a text `height` tall starts, for the cell's alignment.
  const startY = (height: number, usual: VerticalAlign): number => {
    const free = Math.max(0, h - height);
    const align = style.verticalAlign ?? usual;
    return y + (align === 'middle' ? free / 2 : align === 'bottom' ? free : 0);
  };
  if (wrapLineHeight === null) {
    // Wrapping is off: single line, ellipsis-truncated exactly like the live
    // grid clips an overflowing cell.
    const textY = startY(rowHeight, 'middle') + rowHeight / 2 + 1;
    const fitted = fitText(ctx, text, contentWidth);
    const textX = startX(ctx.measureText(fitted).width);
    ctx.fillText(fitted, textX, textY);
    if (style.underline) {
      underlineLine(ctx, fitted, color, textX, textY, contentWidth);
    }
    ctx.restore();
    return;
  }
  // Wrapping is on: paint every visual line the live grid's `white-space:
  // pre-wrap` would render, from the top of the (already grown) row unless the cell says otherwise.
  const measure = (t: string): number => ctx.measureText(t).width;
  const lines = wrapVisualLines(text, measure, contentWidth, MAX_WRAP_LINES);
  const top = startY(lines.length * wrapLineHeight + WRAP_VERTICAL_PAD, 'top');
  let lineY = top + WRAP_VERTICAL_PAD / 2 + wrapLineHeight / 2 + 1;
  for (const line of lines) {
    const textX = startX(ctx.measureText(line).width);
    ctx.fillText(line, textX, lineY);
    if (style.underline) {
      underlineLine(ctx, line, color, textX, lineY, contentWidth);
    }
    lineY += wrapLineHeight;
  }
  ctx.restore();
}

function drawBorderSide(
  ctx: CanvasRenderingContext2D,
  side: BorderSideValue | null,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  if (!side) {
    return;
  }
  ctx.strokeStyle = side.color;
  ctx.lineWidth = BORDER_WIDTH_PX[side.width];
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/**
 * Top/left borders only ever come from an explicit cell style (mirroring the
 * live grid, where every other top/left edge is really the neighboring
 * cell's already-painted bottom/right edge). Right/bottom fall back to the
 * theme's thin default gridline, exactly like the live grid's base `.vcell`
 * CSS rule, which a custom border replaces rather than layers on top of.
 */
function paintCellBorders(
  ctx: CanvasRenderingContext2D,
  style: CellVisualStyle,
  gridLineColor: string,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const defaultSide: BorderSideValue = { color: gridLineColor, lineStyle: 'solid', width: 'thin' };
  drawBorderSide(ctx, style.borderTop, x, y, x + w, y);
  drawBorderSide(ctx, style.borderLeft, x, y, x, y + h);
  drawBorderSide(ctx, style.borderRight ?? defaultSide, x + w, y, x + w, y + h);
  drawBorderSide(ctx, style.borderBottom ?? defaultSide, x, y + h, x + w, y + h);
}

/**
 * Per-row pixel heights for `layout`, growing exactly like
 * `Grid.computeRowHeight` when `wrapCells` is on: the tallest of a row's
 * cells' wrapped line counts (measured under each cell's own font, via
 * `ctx`), capped at `MAX_WRAP_LINES`. Merged cells count by their whole
 * width, and not at all when they are several rows tall. Returns the uniform
 * base height for every row when wrapping is off.
 */
function computeRowHeights(
  ctx: CanvasRenderingContext2D,
  layout: StyledImageLayout,
  appearance: GridAppearance,
  wrapCells: boolean,
): number[] {
  if (!wrapCells) {
    return layout.matrix.map(() => layout.rowHeight);
  }
  const zoom = layout.rowHeight / DEFAULT_ROW_HEIGHT;
  const lineHeight = Math.round(WRAP_LINE_HEIGHT * zoom);
  const verticalChrome = Math.round(WRAP_VERTICAL_PAD * zoom);
  return layout.matrix.map((row, r) => {
    let maxLines = 1;
    for (let c = 0; c < row.length; c++) {
      const cell = layout.joined.get(r * row.length + c);
      if (cell === null || (cell && cell.rowSpan > 1)) {
        continue; // shown elsewhere, or over rows that have the height of their other cells
      }
      ctx.font = cellFont(appearance, layout.styles[r][c]);
      const width = sum(layout.colWidths.slice(c, c + (cell?.colSpan ?? 1)));
      const contentWidth = width - CELL_PADDING_X * 2;
      const lines = countVisualLines(row[c], (t) => ctx.measureText(t).width, contentWidth, MAX_WRAP_LINES);
      if (lines > maxLines) {
        maxLines = lines;
      }
      if (maxLines >= MAX_WRAP_LINES) {
        break;
      }
    }
    return rowHeightForLines(maxLines, layout.rowHeight, lineHeight, verticalChrome);
  });
}

const sum = (sizes: readonly number[]): number => sizes.reduce((total, size) => total + size, 0);

/** Cumulative pixel offset of each entry in `sizes` (offsets[0] === 0). */
function offsetsOf(sizes: number[]): number[] {
  const offsets: number[] = [];
  let acc = 0;
  for (const size of sizes) {
    offsets.push(acc);
    acc += size;
  }
  return offsets;
}

/**
 * Returns null when the Canvas 2D context is unavailable, or the range has no
 * visible cells (every row or column of it hidden).
 */
export async function renderStyledRangeToPng(
  doc: Document,
  source: VisualDisplaySource,
  range: CellRange,
  hidden: ReadonlySet<number> | null,
  colWidths: number[],
  rowHeight: number,
  wrapCells: boolean,
): Promise<Blob | null> {
  const layout = layoutStyledRangeForImage(source, range, hidden, colWidths, rowHeight);
  if (layout.matrix.length === 0) {
    return null;
  }
  const appearance = sampleGridAppearance(doc);

  // A throwaway canvas measures wrapped line counts before the real row
  // heights (and therefore the painting canvas's final size) are known.
  const measureCtx = doc.createElement('canvas').getContext('2d');
  if (!measureCtx) {
    return null;
  }
  const rowHeights = computeRowHeights(measureCtx, layout, appearance, wrapCells);
  const wrapLineHeight = wrapCells
    ? Math.round(WRAP_LINE_HEIGHT * (layout.rowHeight / DEFAULT_ROW_HEIGHT))
    : null;

  const width = sum(layout.colWidths);
  const height = sum(rowHeights);
  const scale = doc.defaultView?.devicePixelRatio ?? 1;

  const canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  ctx.scale(scale, scale);
  ctx.fillStyle = appearance.cellBg;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';

  const xOffsets = offsetsOf(layout.colWidths);
  const yOffsets = offsetsOf(rowHeights);

  /** Every cell with its place and its size: merged cells once, over all of their places. */
  const cells = layout.matrix.flatMap((row, r) =>
    row.flatMap((text, c) => {
      const cell = layout.joined.get(r * row.length + c);
      const w = sum(layout.colWidths.slice(c, c + (cell?.colSpan ?? 1)));
      const h = sum(rowHeights.slice(r, r + (cell?.rowSpan ?? 1)));
      return cell === null
        ? []
        : [{ text, style: layout.styles[r][c], x: xOffsets[c], y: yOffsets[r], w, h }];
    }),
  );
  // Three passes (background, text, borders) so a later cell's background
  // fill never overwrites an earlier cell's shared-edge border stroke.
  for (const { style, x, y, w, h } of cells) {
    if (style.backgroundColor) {
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(x, y, w, h);
    }
  }
  for (const { text, style, x, y, w, h } of cells) {
    paintCellText(ctx, text, style, appearance, x, y, w, h, layout.rowHeight, wrapLineHeight);
  }
  for (const { style, x, y, w, h } of cells) {
    paintCellBorders(ctx, style, appearance.gridLine, x, y, w, h);
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
