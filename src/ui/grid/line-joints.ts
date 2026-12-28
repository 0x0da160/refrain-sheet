// SPDX-License-Identifier: MIT
/**
 * The places where the lines around the cells meet, drawn over the cells of
 * each row (`core/workbook/cell/line-joint.ts` says what there). A cell can
 * draw neither: the corner of a box is often in a cell without a line, and CSS
 * cuts a line at the corner it shares with a gridline.
 *
 * A collaborator of the grid (see `./core.ts`).
 */
import type { Tab } from '../../app/state';
import { mergesOf } from '../../app/state/merged-cells';
import {
  type CellLines,
  type LineJoint,
  lineJoints,
  type RowLines,
} from '../../core/workbook/cell/line-joint';
import { BORDER_WIDTH_PX } from '../../core/workbook/cell/style';
import type { MergedRange } from '../../core/workbook/merged-cells';
import { el } from '../dom';
import type { GridCore, RenderWindow } from './core';

/** The columns drawn beside each other, and the one after them. */
interface RowPart {
  cols: readonly number[];
  after: number | null;
}

/** The lines of a row, those of the pinned columns and of the scrolled ones, which move over each other. */
type PartLines = Record<'pinned' | 'scrolled', RowLines>;

export class LineJoints {
  /** The lines each painted cell drew, by row and column; a merged cell under its first ones. Those without are left out. */
  private readonly drawn = new Map<number, Map<number, CellLines>>();
  private nodes: HTMLElement[] = [];

  constructor(private readonly core: GridCore) {}

  /** All cells are about to be made again. */
  begin(): void {
    this.drawn.clear();
  }

  /** The cell at `row`, `col` was painted with these lines. */
  note(row: number, col: number, lines: CellLines): void {
    const inRow = this.drawn.get(row);
    if (lines.borderRight || lines.borderBottom || lines.borderTop || lines.borderLeft) {
      if (inRow) inRow.set(col, lines);
      else this.drawn.set(row, new Map([[col, lines]]));
    } else {
      inRow?.delete(col);
    }
  }

  /** Leave nothing but the cells in the rows. */
  clear(): void {
    this.nodes.forEach((node) => node.remove());
    this.nodes = [];
  }

  /** Join the lines of the rows in the window, all painted by now. */
  draw(tab: Tab): void {
    this.clear();
    const { core } = this;
    const win = core.window;
    if (!win || ![...this.drawn.values()].some((row) => row.size > 0)) {
      return;
    }
    const rowsOf = (layer: HTMLElement): HTMLElement[] =>
      [...layer.children].filter(
        (row): row is HTMLElement =>
          (row as HTMLElement).dataset.row !== undefined && !row.classList.contains('merge-row'),
      );
    const isNext = win.rowStart === core.metrics.scrollRowBase(tab);
    const rows = [...rowsOf(core.stickyEl), ...(isNext ? [] : [null]), ...rowsOf(core.rowsLayer)];
    const parts = this.partsOf(tab, win);
    const linesOf = (rowEl: HTMLElement | null | undefined): PartLines =>
      rowEl
        ? {
            pinned: this.linesOf(tab, Number(rowEl.dataset.row), parts.pinned),
            scrolled: this.linesOf(tab, Number(rowEl.dataset.row), parts.scrolled),
          }
        : { pinned: [], scrolled: [] };
    let next = linesOf(rows[0]);
    rows.forEach((rowEl, i) => {
      const lines = next;
      next = linesOf(rows[i + 1]);
      if (rowEl) this.drawRow(tab, rowEl, parts, lines, next);
    });
  }

  private partsOf(tab: Tab, win: RenderWindow): Record<'pinned' | 'scrolled', RowPart> {
    const { metrics } = this.core;
    const scrolled = metrics.shownCols(tab, win.colStart, win.colEnd);
    const isNext = win.colStart === metrics.scrollColBase(tab);
    return {
      pinned: {
        cols: metrics.shownCols(tab, 0, metrics.frozenColCount(tab)),
        after: isNext ? (scrolled[0] ?? null) : null,
      },
      scrolled: { cols: scrolled, after: null },
    };
  }

  private drawRow(
    tab: Tab,
    rowEl: HTMLElement,
    { pinned, scrolled }: Record<'pinned' | 'scrolled', RowPart>,
    lines: PartLines,
    below: PartLines,
  ): void {
    const { metrics } = this.core;
    const over = lineJoints(pinned.cols.length, lines.pinned, below.pinned);
    if (over.length > 0) {
      // They stay with the pinned cells, over them. It takes no width, after the row number.
      const head = metrics.headW(tab);
      const layer = el('div', { className: 'line-joints', attrs: { 'aria-hidden': 'true' } });
      layer.style.left = `${head}px`;
      layer.append(...over.map((joint) => this.jointNode(tab, pinned, joint, { start: head, end: head })));
      this.add(layer, (node) => rowEl.firstElementChild!.after(node));
    }
    const all = { start: 0, end: metrics.totalWidth(tab) };
    for (const joint of lineJoints(scrolled.cols.length, lines.scrolled, below.scrolled)) {
      this.add(this.jointNode(tab, scrolled, joint, all), (node) => rowEl.append(node));
      if (joint.at === 'bottom') this.drawOverMerged(tab, scrolled, joint, Number(rowEl.dataset.row));
    }
  }

  /** A merged cell lies over the rows, so what is at its corner is drawn there once more, over it. */
  private drawOverMerged(tab: Tab, part: RowPart, joint: LineJoint, row: number): void {
    const merges = mergesOf(tab);
    if (merges.ranges.length === 0) {
      return;
    }
    for (let i = joint.from; i <= joint.to; i++) {
      const block = merges.at(row, part.cols[i]);
      if (!block || block.bottom !== row || block.right !== part.cols[i]) continue;
      const cell = this.core.canvas.querySelector(
        `.merge-row [data-row="${block.top}"][data-col="${block.left}"]:not(.colpin, .colpin *)`,
      );
      const mergeRow = cell?.closest<HTMLElement>('.merge-row');
      if (!mergeRow) continue;
      const one = { ...joint, from: i, to: i, on: false };
      const node = this.jointNode(tab, part, one, { start: 0, end: this.core.metrics.totalWidth(tab) });
      this.add(node, () => mergeRow.append(node));
    }
  }

  private add(node: HTMLElement, place: (node: HTMLElement) => void): void {
    place(node);
    this.nodes.push(node);
  }

  /** What is drawn at a place, in a box whose left and right edges are at `start` and `end` in the row. */
  private jointNode(
    tab: Tab,
    { cols }: RowPart,
    joint: LineJoint,
    { start, end }: { start: number; end: number },
  ): HTMLElement {
    const { metrics } = this.core;
    const head = metrics.headW(tab);
    const rightOf = (i: number): number => head + metrics.colOffset(tab, cols[i] + 1);
    // A line that runs on is met by a pixel, or a gap would show where a screen has parts of pixels.
    const right = rightOf(joint.to) + (joint.on ? 1 : 0);
    const node = nodeOf(joint, right - rightOf(joint.from));
    if (joint.at === 'left') node.style.left = `${head - start}px`;
    else node.style.right = `${end - right}px`;
    return node;
  }

  /** The lines of the cells of a row, and of the one after them. */
  private linesOf(tab: Tab, row: number, { cols, after }: RowPart): RowLines {
    const merges = mergesOf(tab);
    const inRow = this.drawn.get(row);
    const all = after === null ? cols : [...cols, after];
    if (merges.ranges.length === 0) {
      return inRow ? all.map((col) => inRow.get(col)) : [];
    }
    return all.map((col) => {
      const block = merges.at(row, col);
      return block ? edgesAt(this.drawn.get(block.top)?.get(block.left), block, row, col) : inRow?.get(col);
    });
  }
}

/** The lines of a merged cell that are at the edges of one of its cells. */
const edgesAt = (
  lines: CellLines | undefined,
  { top, left, bottom, right }: MergedRange,
  row: number,
  col: number,
): CellLines | undefined =>
  lines && {
    borderTop: row === top ? lines.borderTop : null,
    borderLeft: col === left ? lines.borderLeft : null,
    borderBottom: row === bottom ? lines.borderBottom : null,
    borderRight: col === right ? lines.borderRight : null,
  };

/** `length` is how far the last of the places it covers is from the first. */
function nodeOf({ at, width, height, color, double }: LineJoint, length: number): HTMLElement {
  const node = el('div', { className: 'line-joint', attrs: { 'aria-hidden': 'true' } });
  const { style } = node;
  style[at === 'top' ? 'top' : 'bottom'] = '0';
  if (double.length === 0) {
    // Made of borders, which every browser rounds as it does those of the cells.
    style.borderLeft = `${width}px solid ${color}`;
    style.borderBottom = `${height}px solid ${color}`;
    style.width = `${length}px`;
    return node;
  }
  for (const side of double) {
    style[side] = `${BORDER_WIDTH_PX.thick}px double ${color}`;
  }
  if (double.length === 1) {
    if (double[0] === 'borderBottom') style.width = `${length + width}px`;
    else style.height = `${height}px`;
  }
  return node;
}
