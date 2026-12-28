// SPDX-License-Identifier: MIT
/**
 * Moving the cells that are drawn to the places other sizes of the columns
 * and rows give them, while the edge of one is dragged. Only sizes change
 * then, on every frame: building the same cells anew each time took the
 * browser several times as long. What it leaves must be what a rebuild of the
 * window (`GridRenderer.render`) would draw.
 *
 * A collaborator of the grid (see `./core.ts`): it reaches shared grid state
 * through `this.core`.
 */
import type { Tab } from '../../app/state';
import { mergesOf } from '../../app/state/merged-cells';
import { isWorkbook } from '../../core/editor-document';
import type { RowHeightIndex } from '../../core/row-height-index';
import type { GridCore, RenderWindow } from './core';
import { setCellWidth } from './narrow-columns';

/** A row that is drawn, and the display slot it is at. */
interface DrawnRow {
  element: HTMLElement;
  slot: number;
}

/** Where the columns go: in every row, after the row's number, the pinned ones, a gap, and the others. */
interface ColumnPlaces {
  /** The columns drawn, the pinned ones first. */
  cols: number[];
  pinned: number;
  widths: number[];
  zoom: number;
  /** How far from the row numbers each pinned column is. */
  lefts: string[];
  /** The width of the columns that are not drawn, before the first that is. */
  gap: string;
  /** The columns, by their place in `cols`, that have another width than they are drawn at. */
  resized: number[];
}

export class CellMover {
  constructor(private readonly core: GridCore) {}

  /** The rows of `win` as they are drawn, or null when they are not those of the window. */
  drawnRows(
    tab: Tab,
    win: RenderWindow,
    idx: RowHeightIndex,
  ): { pinned: DrawnRow[]; scrolled: DrawnRow[] } | null {
    const { metrics, stickyEl, rowsLayer } = this.core;
    const shown: number[] = [];
    for (let slot = win.rowStart; slot < win.rowEnd; slot++) {
      if (idx.heightOf(slot) > 0) {
        shown.push(slot);
      }
    }
    const pinned = pair(stickyEl, metrics.pinnedSlots(tab));
    const scrolled = pair(rowsLayer, shown);
    return pinned && scrolled && { pinned, scrolled };
  }

  /** Move the rows and cells of `win`; `totalW` and `originY` are those of the scrolled content. */
  move(
    tab: Tab,
    win: RenderWindow,
    idx: RowHeightIndex,
    rows: { pinned: DrawnRow[]; scrolled: DrawnRow[] },
    { totalW, originY, layerHeight }: { totalW: number; originY: number; layerHeight: number },
  ): void {
    const { metrics, headerEl, stickyEl, rowsLayer } = this.core;
    const places = this.columnPlaces(tab, win);
    const width = `${totalW}px`;
    headerEl.style.width = width;
    stickyEl.style.width = width;
    stickyEl.style.height = `${metrics.pinnedHeight(tab)}px`;
    rowsLayer.style.height = `${layerHeight}px`;
    this.core.joints.clear();
    placeColumns(headerEl, places);
    for (const { element, slot } of rows.scrolled) {
      element.style.top = `${idx.offsetOf(slot) - originY}px`;
    }
    const resized = new Set(places.resized.map((place) => places.cols[place]));
    for (const { element, slot } of [...rows.pinned, ...rows.scrolled]) {
      const height = idx.heightOf(slot);
      const isResized = element.style.height !== `${height}px`;
      element.style.width = width;
      element.style.height = `${height}px`;
      this.core.renderer.markRowHeight(tab, element, metrics.docRowOf(tab, slot), height);
      placeColumns(element, places);
      this.paintText(tab, element, isResized ? null : resized);
    }
    if (mergesOf(tab).ranges.length > 0) {
      this.core.canvas.querySelectorAll('.merge-row').forEach((row) => row.remove());
      this.core.merges.build(tab, win, idx);
    }
    this.core.joints.draw(tab);
  }

  private columnPlaces(tab: Tab, win: RenderWindow): ColumnPlaces {
    const { metrics, headerEl } = this.core;
    const frozen = metrics.frozenColCount(tab);
    const pinnedCols = metrics.shownCols(tab, 0, frozen);
    const cols = [...pinnedCols, ...metrics.shownCols(tab, win.colStart, win.colEnd)];
    const pinned = pinnedCols.length;
    const widths = cols.map((col) => metrics.colWidth(tab, col));
    return {
      cols,
      pinned,
      widths,
      zoom: metrics.zoomOf(tab),
      lefts: pinnedCols.map((col) => `${metrics.headW(tab) + metrics.colOffset(tab, col)}px`),
      gap: `${metrics.colOffset(tab, win.colStart) - metrics.colOffset(tab, frozen)}px`,
      resized: [...cols.keys()].filter(
        (place) => cellAt(headerEl, place, pinned).style.width !== `${widths[place]}px`,
      ),
    };
  }

  /**
   * Lay out again the texts of a row that the size of their cell, or of one
   * they go over, tells something: all with `cols` null, else those that have
   * to do with these columns.
   */
  private paintText(tab: Tab, rowEl: HTMLElement, cols: ReadonlySet<number> | null): void {
    if (!isWorkbook(tab.doc) || cols?.size === 0) {
      return; // the text of a CSV cell is cut off where the cell ends, whatever its size
    }
    const row = Number(rowEl.dataset.row);
    this.core.cells.paintRowCells(tab, rowEl, cols && this.core.text.meeting(tab, row, cols));
  }
}

/** The rows in `layer`, each with its slot of `slots`, or null when they are not as many. */
function pair(layer: HTMLElement, slots: readonly number[]): DrawnRow[] | null {
  const elements = [...layer.querySelectorAll<HTMLElement>(':scope > [role="row"]:not(.merge-row)')];
  return elements.length === slots.length
    ? elements.map((element, i) => ({ element, slot: slots[i] }))
    : null;
}

/** The cell at a place of {@link ColumnPlaces.cols} in a row or in the header: the row's number and the gap are not columns. */
function cellAt(rowEl: HTMLElement, place: number, pinned: number): HTMLElement {
  return rowEl.children[place + (place < pinned ? 1 : 2)] as HTMLElement;
}

function placeColumns(rowEl: HTMLElement, { pinned, widths, zoom, lefts, gap, resized }: ColumnPlaces): void {
  for (const place of resized) {
    setCellWidth(cellAt(rowEl, place, pinned), widths[place], zoom);
  }
  lefts.forEach((left, place) => (cellAt(rowEl, place, pinned).style.left = left));
  (rowEl.children[pinned + 1] as HTMLElement).style.width = gap;
}
