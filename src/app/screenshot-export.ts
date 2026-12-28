// SPDX-License-Identifier: MIT
/**
 * Renders a cell range to a PNG blob as the grid shows it, for the "Copy
 * Image" menu command (`ClipboardController.copyScreenshotAsPng`): in the
 * active theme's colors, at the sheet's font, zoom, column widths and row
 * heights, wrapped when the sheet wraps, and each cell with the look it has,
 * that of a table and of conditional formatting included. `./cell-canvas.ts`
 * and `./cell-canvas-text.ts` draw one cell.
 *
 * Because this is drawn anew rather than captured from the page, what is not
 * the sheet's own, such as the selection, is never in it. Text that starts
 * outside the range is not either. `doc` is injected (never the global
 * `document`), matching `file-access.ts`.
 */
import { isWorkbook, type EditorDocument } from '../core/editor-document';
import type { CellRange } from '../core/clipboard';
import { isLightFill } from '../core/markdown/theme';
import { literalToValue } from '../core/formula/value';
import { type CellLines, lineJoints } from '../core/workbook/cell/line-joint';
import { BORDER_SIDES, type BorderSide, type CellStyle } from '../core/workbook/cell/style';
import { mayNeedHeight } from '../core/workbook/cell/tall-text';
import {
  besideText,
  CELL_SIDE,
  heightForText,
  ICON_SIZE,
  INDENT_WIDTH,
  lineHeightOf,
  sideInColumn,
} from '../core/workbook/cell/text-fit';
import { type Spill, spillsIn } from '../core/workbook/cell/text-spill';
import type { JoinedCell } from '../core/workbook/merged-layout';
import type { SheetImage } from '../core/workbook/sheet/images';
import {
  layoutStyledRangeForImage,
  type CellVisualStyle,
  type StyledImageLayout,
  type VisualDisplaySource,
} from '../core/screenshot-layout';
import { type ShownLook, shownStyle } from '../core/workbook/conditional/shown';
import {
  type Box,
  paintFill,
  paintIcon,
  paintJoint,
  paintLines,
  paintPicture,
  paintSparkline,
} from './cell-canvas';
import { paintText, type TextPen } from './cell-canvas-text';
import { CellMeasurer, type SheetFont, sheetFontOf, widthOfText } from './cell-measure';
import { imageDataUrl, loadedImage } from './picture-image';
import type { Tab } from './state';
import { hiddenLinesOn } from './state/hidden-lines';
import { shownValue } from './state/shown-look';

/**
 * Kept in sync with `COL_WIDTH`/`ROW_HEIGHT`/`WRAP_LINE_HEIGHT`/
 * `WRAP_VERTICAL_PAD`/`MAX_WRAP_LINES` in `src/ui/grid/geometry.ts` and the
 * `.vcell` padding in `src/styles/grid.css` (the default, unzoomed
 * metrics — this module scales them by the same zoom ratio the grid uses,
 * derived from the already-scaled `rowHeight` `onScreenGeometry` returns).
 */
const DEFAULT_COL_WIDTH = 104;
const DEFAULT_ROW_HEIGHT = 24;
const WRAP_LINE_HEIGHT = 18;
const WRAP_VERTICAL_PAD = 8;
const MAX_WRAP_LINES = 12;
const CELL_PADDING_Y = 3;
const FALLBACK_FONT: SheetFont = {
  family: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  size: 13,
  weight: '400',
  style: 'normal',
  spacing: 0,
};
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
export function asVisualDisplaySource(doc: EditorDocument, look?: ShownLook): VisualDisplaySource {
  if (isWorkbook(doc)) {
    return {
      getDisplayValue: (row, col) => shownValue(doc, row, col),
      getStyle: look ?? ((row, col) => shownStyle(doc, doc.activeSheet, row, col)),
      evaluateCell: (row, col) => doc.evaluateCell(row, col),
      getInput: (row, col) => doc.getValue(row, col),
      rowHeights: doc.activeSheet.paper === undefined ? doc.activeSheet.rowHeights : undefined,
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
    evaluateCell: (row, col) => literalToValue(doc.getValue(row, col)),
    rowCount: doc.rowCount,
    columnCount: doc.columnCount,
  };
}

interface GridAppearance {
  font: SheetFont;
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
    font: FALLBACK_FONT,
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
    font: computed.fontFamily ? sheetFontOf(computed) : fallback.font,
    textColor: computed.color || fallback.textColor,
    textOnLight,
    cellBg: computed.backgroundColor || fallback.cellBg,
    gridLine: computed.borderRightColor || fallback.gridLine,
  };
  probe.remove();
  return appearance;
}

/** What a picture is made with. */
interface Studio {
  layout: StyledImageLayout;
  measurer: CellMeasurer;
  zoom: number;
  /** The height of a line, and of a cell that is not for its lines, px. */
  line: number;
  pad: number;
  wraps: boolean;
}

/** The place of a cell among those of the picture, or null for a part of a merged one that is not its first. */
function spanOf({ joined, matrix }: StyledImageLayout, r: number, c: number): JoinedSize | null {
  const cell = joined.get(r * matrix[r].length + c);
  return cell === undefined ? { rowSpan: 1, colSpan: 1 } : cell;
}

type JoinedSize = Pick<JoinedCell, 'rowSpan' | 'colSpan'>;

/** The height of a line of text in a cell with this look, px. */
const lineOf = ({ measurer, line }: Studio, look: CellStyle | null): number =>
  look ? lineHeightOf(look, line, (format) => measurer.size(format)) : line;

/**
 * The height of each row of the picture, as the grid makes them
 * (`WrapLayout.computeRowHeight`): the one a person gave it, or else as much
 * as the tallest of its cells needs. Merged cells count by their whole width,
 * and not at all when they are several rows tall.
 */
function computeRowHeights(studio: Studio): number[] {
  const { layout, measurer, zoom, line, pad, wraps } = studio;
  const heightOf = (r: number, c: number): number => {
    const { look, value } = layout.styles[r][c];
    const span = spanOf(layout, r, c);
    if (!span || span.rowSpan > 1 || (!wraps && (!look || !mayNeedHeight(look)))) {
      return 0;
    }
    const indent = (look?.indent ?? 0) * INDENT_WIDTH * zoom;
    const width = sum(layout.colWidths.slice(c, c + span.colSpan));
    return heightForText(layout.matrix[r][c], look ?? {}, {
      width: width - 2 * sideInColumn(width / zoom) * zoom - 1 - indent,
      line: lineOf(studio, look),
      usualLine: line,
      pad,
      wraps,
      maxLines: MAX_WRAP_LINES,
      measure: measurer.for(look),
      size: measurer.size(look),
      zoom,
      isNumber: () => value.type === 'number',
    });
  };
  return layout.matrix.map((row, r) => {
    const set = layout.setHeights[r];
    return set === null
      ? row.reduce((height, _text, c) => Math.max(height, heightOf(r, c)), layout.rowHeight)
      : Math.round(set * zoom);
  });
}

/** The texts of a row of the picture that go on over blank cells beside theirs. */
function spillsOf({ layout, measurer, zoom, wraps }: Studio, r: number): Spill[] {
  const styles = layout.styles[r];
  const taking = (col: number): CellVisualStyle | null =>
    col < styles.length && !layout.joined.has(r * styles.length + col) ? styles[col] : null;
  return spillsIn(
    {
      blank: (col) => col >= 0 && taking(col)?.blank === true,
      look: (col) => taking(col)?.look ?? null,
      text: (col) => {
        const cell = taking(col);
        const shown = cell?.value.type === 'string' ? layout.matrix[r][col] : '';
        return cell && shown !== '' ? { shown, align: cell.align } : null;
      },
      width: (col) => layout.colWidths[col],
      measure: (text, look) => widthOfText(measurer, text, look),
      size: (look) => measurer.size(look),
      chrome: (look) => 2 * CELL_SIDE * zoom + besideText(look, measurer.size(look), zoom) + 1,
      wraps,
    },
    0,
    styles.length,
  );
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
  const zoom = layout.rowHeight / DEFAULT_ROW_HEIGHT;
  const measurer = CellMeasurer.of(appearance.font, zoom);
  if (!measurer) {
    return null;
  }
  const studio: Studio = {
    layout,
    measurer,
    zoom,
    line: Math.round(WRAP_LINE_HEIGHT * zoom),
    pad: Math.round(WRAP_VERTICAL_PAD * zoom),
    wraps: wrapCells,
  };
  const rowHeights = computeRowHeights(studio);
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
  paintCells(ctx, studio, rowHeights, appearance, await loadPictures(layout));

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

/** The pictures in the cells, ready to be drawn; one the browser cannot show is left out. */
async function loadPictures({
  styles,
}: StyledImageLayout): Promise<ReadonlyMap<SheetImage, HTMLImageElement>> {
  const loaded = new Map<SheetImage, HTMLImageElement>();
  const images = new Set(styles.flat().flatMap(({ look }) => (look?.picture ? [look.picture.image] : [])));
  for (const image of images) {
    const element = await loadedImage(imageDataUrl(image));
    if (element) loaded.set(image, element);
  }
  return loaded;
}

/** Paint the cells in three passes, so that no fill is over a line or a text of the cell beside it. */
function paintCells(
  ctx: CanvasRenderingContext2D,
  studio: Studio,
  rowHeights: number[],
  appearance: GridAppearance,
  pictures: ReadonlyMap<SheetImage, HTMLImageElement>,
): void {
  const { layout, measurer, zoom, wraps } = studio;
  const { colWidths, matrix, styles } = layout;
  const xs = offsetsOf(colWidths);
  const ys = offsetsOf(rowHeights);
  /** Every cell with its place: merged cells once, over all of their places. */
  const cells = matrix.flatMap((row, r) => {
    const spills = spillsOf(studio, r);
    return row.flatMap((text, c) => {
      const span = spanOf(layout, r, c);
      const box: Box = {
        x: xs[c],
        y: ys[r],
        w: sum(colWidths.slice(c, c + (span?.colSpan ?? 1))),
        h: sum(rowHeights.slice(r, r + (span?.rowSpan ?? 1))),
      };
      const spill = spills.find(({ col }) => col === c);
      const under = spills.some(({ from, to }) => c >= from && c < to);
      return span ? [{ text, style: styles[r][c], box, spill, under }] : [];
    });
  });
  const colorOf = ({ textColor, backgroundColor: fill }: CellVisualStyle): string =>
    textColor ?? (fill && isLightFill(fill) ? appearance.textOnLight : appearance.textColor);
  for (const { style, box } of cells) {
    paintFill(ctx, style, box, colorOf(style));
    paintSparkline(ctx, style, box, zoom);
    const picture = style.look?.picture && pictures.get(style.look.picture.image);
    if (picture) paintPicture(ctx, style, box, picture);
    paintIcon(ctx, style, box, measurer.size(style.look) * ICON_SIZE, 4 * zoom);
  }
  const pen: TextPen = {
    ctx,
    measurer,
    zoom,
    side: CELL_SIDE * zoom,
    above: CELL_PADDING_Y * zoom,
    wraps,
    maxLines: MAX_WRAP_LINES,
  };
  for (const { text, style, box, spill } of cells) {
    const { align, look } = style;
    const side = sideInColumn(box.w / zoom) * zoom;
    paintText(side < pen.side ? { ...pen, side } : pen, {
      text,
      style,
      color: colorOf(style),
      box: spill ? { ...box, x: xs[spill.from], w: sum(colWidths.slice(spill.from, spill.to + 1)) } : box,
      align: spill?.align ?? align,
      line: lineOf(studio, look),
      // As the grid does it: text over other cells, and in a row of the usual height.
      cuts: spill !== undefined || box.h === layout.rowHeight,
    });
  }
  for (const { style, box, under } of cells) {
    paintLines(ctx, style, appearance.gridLine, box, under);
  }
  joinLines(ctx, layout, { xs, ys, rowHeights });
}

/** Join the lines where they meet, as `ui/grid/line-joints.ts` does on the sheet. */
function joinLines(
  ctx: CanvasRenderingContext2D,
  { joined, styles, colWidths }: StyledImageLayout,
  { xs, ys, rowHeights }: { xs: number[]; ys: number[]; rowHeights: number[] },
): void {
  const count = colWidths.length;
  /** The lines the edges of each place of a merged cell do not have. */
  const inside = new Map<number, BorderSide[]>();
  for (const [place, cell] of joined) {
    if (!cell) continue;
    for (let r = 0; r < cell.rowSpan; r++) {
      for (let c = 0; c < cell.colSpan; c++) {
        inside.set(place + r * count + c, [
          ...(r > 0 ? (['borderTop'] as const) : []),
          ...(c > 0 ? (['borderLeft'] as const) : []),
          ...(r < cell.rowSpan - 1 ? (['borderBottom'] as const) : []),
          ...(c < cell.colSpan - 1 ? (['borderRight'] as const) : []),
        ]);
      }
    }
  }
  const rows = styles.map((row, r) =>
    row.map((style, c) => {
      const lines: CellLines = {};
      for (const side of BORDER_SIDES) {
        if (!inside.get(r * count + c)?.includes(side)) lines[side] = style[side];
      }
      return lines;
    }),
  );
  rows.forEach((row, r) => {
    for (const joint of lineJoints(count, row, rows[r + 1] ?? [])) {
      const rightOf = (c: number): number => xs[c] + colWidths[c];
      paintJoint(ctx, joint, {
        right: joint.at === 'left' ? xs[0] + joint.width : rightOf(joint.to),
        length: rightOf(joint.to) - rightOf(joint.from),
        y: joint.at === 'top' ? ys[r] : ys[r] + rowHeights[r] - joint.height,
      });
    }
  });
}
