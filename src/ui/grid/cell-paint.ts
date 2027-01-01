// SPDX-License-Identifier: MIT
/**
 * Stateless per-cell helpers for the `Grid` class (`./index.ts`): painting a
 * cell's visual style, explaining a malformed field, and caret hit-testing
 * inside a rendered cell's text.
 */
import { t } from '../../app/i18n';
import type { Tab } from '../../app/state';
import { savedCellAge } from '../../app/state/saved-edits';
import { autoAlign } from '../../core/auto-align';
import {
  BORDER_SIDES,
  BORDER_WIDTH_PX,
  borderSideValue,
  resolveSharedBorder,
  type BorderSideValue,
  type CellStyle,
  type HorizontalAlign,
  type VerticalAlign,
} from '../../core/workbook/cell/style';
import { gridlineOver } from '../../core/workbook/cell/fill';
import type { CellLines } from '../../core/workbook/cell/line-joint';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { DrawnValue } from '../../core/formula/format-draw';
import { drawnByCode, shownTextColor } from '../../core/workbook/cell/number-format';
import { isLightFill } from '../../core/markdown/theme';
import { type CellEdges, edgesPast } from '../../core/workbook/hidden-lines';
import type { RsfDocument } from '../../core/rsf/document';
import { type ShownLook, shownStyle } from '../../core/workbook/conditional/shown';
import { dashLayer, drawings, fillLayers, type Layer, paintLayers } from '../cell/layers';
import { el } from '../dom';
import { paintFont } from '../font-choices';
import { setTooltip } from '../tooltip';

/** Render a resolved border side as a CSS `border-*` shorthand value (`''` when unset). */
export function cssBorder(border: BorderSideValue | null): string {
  return border ? `${BORDER_WIDTH_PX[border.width]}px ${border.lineStyle} ${border.color}` : '';
}

/** The classes of the lines under and through a cell's text, and of its weight and slant. */
export function paintTextLook(cell: HTMLElement, style: CellStyle | null): void {
  cell.classList.toggle('cell-bold', !!style?.bold);
  cell.classList.toggle('cell-italic', !!style?.italic);
  cell.classList.toggle('cell-underline', !!style?.underline);
  cell.classList.toggle('cell-double', !!style?.underline && !!style.doubleUnderline);
  cell.classList.toggle('cell-strike', !!style?.strike);
}

/** Human-readable explanation of a malformed field's structural problem(s). */
function malformedFieldTooltip(doc: LosslessDocument, row: number, col: number): string {
  const diags = doc.getFieldDiagnostics(row, col);
  if (diags.length === 0) {
    return '';
  }
  return diags
    .map(
      (d) =>
        `${t(`diag.${d.type}`)}: ${t(`diagDesc.${d.type}`, { expected: d.expected ?? 0, actual: d.actual ?? 0, reference: d.reference ?? 1 })}`,
    )
    .join('\n');
}

/**
 * Apply (or clear) one cell's visual style — bold, italic and the lines of its text as CSS
 * classes, its font, colors and borders as inline styles so any `#rrggbb` value works
 * without a matching stylesheet rule. Assigning `''` restores the normal
 * grid appearance (the default border/background from `.vcell` in
 * `src/styles/index.css`), so this is safe to call on a reused, previously
 * styled cell element.
 *
 * A border shared with a neighbor is painted exactly once, as a single
 * line, instead of each cell drawing its own side: this cell paints its
 * bottom/right edges as the merge of its own borderBottom/Right with the
 * neighbor below/right's borderTop/Left ({@link resolveSharedBorder}), and
 * never paints its top/left edges except at the grid's own top/left
 * boundary (row/col 0) — the cell above/to the left already painted that
 * shared edge as its own (merged) bottom/right.
 *
 * A cell with no alignment of its own sits where {@link autoAlign} puts its
 * value: a number or a date on the right, anything else on the left.
 *
 * `edges` ends the block a merged cell covers: its bottom and right edges are
 * those of the block's last row and column. Next to hidden rows or columns the
 * neighbor is the first one shown past them.
 *
 * `look` is how each cell of the sheet looks, with its tables and its
 * conditional formats (`app/state/shown-look.ts`).
 *
 * Returns the lines it drew, which are joined with those of the cells around
 * it once they are all there (`./line-joints.ts`).
 */
export function paintCellStyle(
  cell: HTMLElement,
  doc: RsfDocument,
  row: number,
  col: number,
  edges: CellEdges = edgesPast({ top: row, left: col, bottom: row, right: col }),
  look: ShownLook = (r, c) => shownStyle(doc, doc.activeSheet, r, c),
): CellLines {
  const style = look(row, col);
  const value = doc.evaluateCell(row, col);
  paintTextLook(cell, style);
  paintFont(cell, style);
  paintAlign(cell, style?.horizontalAlign ?? autoAlign(value));
  cell.style.alignItems = style?.verticalAlign ? ALIGN_ITEMS[style.verticalAlign] : '';
  const fill = style?.backgroundColor ?? '';
  cell.style.color = shownTextColor(drawnByCode(value, style?.numberFormat), style);
  cell.style.backgroundColor = fill;
  cell.classList.toggle('light-fill', fill !== '' && isLightFill(fill));
  const lastRow = edges.bottom === row ? style : look(edges.bottom, col);
  const lastCol = edges.right === col ? style : look(row, edges.right);
  const below = edges.below < doc.rowCount ? look(edges.below, col) : null;
  const right = edges.after < doc.columnCount ? look(row, edges.after) : null;
  const top = edges.onTop ? borderSideValue(style, 'borderTop') : null;
  const left = edges.onLeft ? borderSideValue(style, 'borderLeft') : null;
  const bottom = resolveSharedBorder(
    borderSideValue(lastRow, 'borderBottom'),
    borderSideValue(below, 'borderTop'),
  );
  const rightSide = resolveSharedBorder(
    borderSideValue(lastCol, 'borderRight'),
    borderSideValue(right, 'borderLeft'),
  );
  const sides = { borderTop: top, borderLeft: left, borderBottom: bottom, borderRight: rightSide };
  const layers: Layer[] = [];
  for (const side of BORDER_SIDES) {
    const line = sides[side];
    // CSS has no such dashes: the border keeps their place, and a layer under it has them.
    cell.style[side] = line?.dash ? `${BORDER_WIDTH_PX[line.width]}px solid transparent` : cssBorder(line);
    if (line?.dash) layers.push(dashLayer(side, line));
  }
  // A fill covers the gridlines around it.
  cell.style.setProperty('--line-right', gridlineOver(fill, right?.backgroundColor));
  cell.style.setProperty('--line-bottom', gridlineOver(fill, below?.backgroundColor));
  paintLayers(cell, [...layers, ...fillLayers(style)]);
  cell.append(...drawings(style));
  // A bar or an icon in place of the value says nothing to a screen reader.
  if (style?.hidesValue) cell.setAttribute('aria-label', doc.getDisplayValue(row, col));
  else cell.removeAttribute('aria-label');
  return sides;
}

/** Enough of a filler for the widest column; what does not fit is cut. */
const FILLER_LENGTH = 400;

/**
 * Text whose number format fills the cell at one place (`*x`): the text
 * before it on the left, the text after it on the right, and the character
 * repeated between them. The repeated characters are drawn by the
 * stylesheet, so they are no part of the cell's text.
 */
export function fillerNode({ text }: DrawnValue, fill: NonNullable<DrawnValue['fill']>): HTMLElement {
  const filler = el('span', { className: 'cell-filler', attrs: { 'aria-hidden': 'true' } });
  if (fill.text.trim() !== '') {
    filler.dataset.fill = fill.text.repeat(FILLER_LENGTH);
  }
  return el('span', { className: 'cell-filled' }, [
    el('span', { text: text.slice(0, fill.at) }),
    filler,
    el('span', { text: text.slice(fill.at) }),
  ]);
}

/** Where the text sits up and down a wrapped or sized row's flex cell (the middle is the CSS default). */
const ALIGN_ITEMS: Record<VerticalAlign, string> = {
  top: 'flex-start',
  middle: 'center',
  bottom: 'flex-end',
};

/** Where the text sits: `text-align`, plus `justify-content` for a wrapped row's flex cell. */
const JUSTIFY: Record<HorizontalAlign, string> = { left: 'flex-start', center: 'center', right: 'flex-end' };

/** Place a cell's text. The left is the cell's own default, so it clears the inline style. */
export function paintAlign(cell: HTMLElement, align: HorizontalAlign): void {
  cell.style.textAlign = align === 'left' ? '' : align;
  cell.style.justifyContent = align === 'left' ? '' : JUSTIFY[align];
}

/**
 * The colour a save has just made out of date fades away (`just-saved` in
 * `styles/grid.css`). `age` is the time since that save, or null for a cell it
 * did not rewrite; a cell drawn again meanwhile goes on from where it was.
 */
function paintJustSaved(cell: HTMLElement, age: number | null): void {
  if (cell.classList.toggle('just-saved', age !== null)) {
    cell.style.animationDelay ||= `${-Math.round(age ?? 0)}ms`;
  } else if (cell.style.animationDelay !== '') {
    cell.style.animationDelay = '';
  }
}

/**
 * Character offset within a rendered cell's text nearest a viewport point,
 * for seeding the editor's caret at the double-clicked position. Uses
 * whichever caret-hit-testing API the document exposes (the standards-track
 * `caretPositionFromPoint`, or the older `caretRangeFromPoint`); returns
 * null where neither is available (e.g. jsdom in tests) or the point misses
 * the cell's own text, so callers fall back to a sane default. The cell's
 * value is the text of its text nodes in document order (a plain cell's text
 * is split around find marks; a rich-text cell has one node per formatted
 * part), so the returned offset is already the offset within the raw cell
 * value.
 */
export function caretOffsetFromPoint(cell: HTMLElement, clientX: number, clientY: number): number | null {
  // Text beyond its cell or turned lets presses through, but is what is looked for here.
  cell.classList.add('finding-caret');
  try {
    return caretOffsetAt(cell, clientX, clientY);
  } finally {
    cell.classList.remove('finding-caret');
  }
}

function caretOffsetAt(cell: HTMLElement, clientX: number, clientY: number): number | null {
  const doc = cell.ownerDocument;
  let node: Node | null;
  let offset: number;
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(clientX, clientY);
    if (!pos) {
      return null;
    }
    node = pos.offsetNode;
    offset = pos.offset;
  } else if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(clientX, clientY);
    if (!range) {
      return null;
    }
    node = range.startContainer;
    offset = range.startOffset;
  } else {
    return null;
  }
  if (node?.nodeType === Node.TEXT_NODE) {
    if (!cell.contains(node)) {
      return null;
    }
    // Add the length of the value's text before this node.
    let before = 0;
    for (const part of valueTextNodes(cell)) {
      if (part === node) {
        return before + offset;
      }
      before += part.data.length;
    }
    return null;
  }
  if (node === cell) {
    // The hit landed on the cell element itself (e.g. past the end of a
    // short value, or an empty cell), not inside its text. `offset` here
    // is a child index rather than a character count: 0 means "before the
    // text", any other value means "after it".
    return offset > 0 ? cellTextLength(cell) : 0;
  }
  return null;
}

/** Length of a rendered cell's own text (a header filter button adds none). */
function cellTextLength(cell: HTMLElement): number {
  return valueTextNodes(cell).reduce((length, part) => length + part.data.length, 0);
}

/**
 * The text nodes that carry a cell's value, in document order. A header
 * filter button's glyph is not part of the value.
 */
function valueTextNodes(cell: HTMLElement): Text[] {
  const walker = cell.ownerDocument.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!node.parentElement?.closest('button')) {
      nodes.push(node as Text);
    }
  }
  return nodes;
}

/** What became of a CSV cell: that it was changed or has just been saved, and what is wrong with it in the file. */
export function paintCsvCell(
  cell: HTMLElement,
  tab: Tab,
  doc: LosslessDocument,
  row: number,
  col: number,
): void {
  const field = doc.getField(row, col);
  // A brand-new CSV has no original file to differ from, so its edits
  // are not highlighted until the first save sets a baseline.
  const edited = !tab.neverSaved && doc.isEdited(row, col);
  cell.classList.toggle('edited', edited);
  paintJustSaved(cell, edited ? null : savedCellAge(tab.savedEdits, row, col));
  cell.classList.toggle('malformed', field?.malformed ?? false);
  // Text-only tooltips: the original value, or the structural parsing problem.
  const original = edited ? t('grid.originalTitle', { value: doc.getOriginalValue(row, col) }) : '';
  setTooltip(cell, original || (field?.malformed ? malformedFieldTooltip(doc, row, col) : ''));
}
