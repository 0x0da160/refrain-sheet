// SPDX-License-Identifier: MIT
/**
 * Merged cells over the rows. A row draws the cells of a merged block as
 * empty, invisible boxes that only keep their place; the block itself is one
 * cell element over them, as large as all its cells and carrying the row and
 * column of the first one, so selecting, painting and editing it work as for
 * any cell. A block may be taller than the rendered window, or reach across
 * the edge of the pinned rows or columns. There it is drawn once on each side,
 * each time cut to that side's part.
 *
 * A collaborator of the grid (see `./core.ts`): it reaches shared grid state
 * through `this.core`.
 */
import type { Tab } from '../../app/state';
import { mergesOf } from '../../app/state/merged-cells';
import type { RowHeightIndex } from '../../core/row-height-index';
import type { MergedRange } from '../../core/workbook/merged-cells';
import { fitRow } from '../cell/layout';
import { el } from '../dom';
import { setCellWidth } from './narrow-columns';
import type { GridCore, RenderWindow } from './core';

/** A stretch of a block's rows or columns: where it starts in the block, and its size, in px. */
interface Part {
  offset: number;
  size: number;
}

/** A stretch of a block's rows, and whether they are the pinned ones. */
interface RowPart extends Part {
  pinned: boolean;
}

export class MergeLayer {
  constructor(private readonly core: GridCore) {}

  /** The merged cells of a rebuilt window, over the rows that were just built. */
  build(tab: Tab, win: RenderWindow, idx: RowHeightIndex): void {
    const { metrics } = this.core;
    const base = metrics.scrollRowBase(tab);
    const pinned = metrics.pinnedSlots(tab);
    const originY = idx.offsetOf(base);
    for (const block of mergesOf(tab).ranges) {
      const first = this.core.state.sortSlot(tab, block.top);
      const last = first + block.bottom - block.top;
      if (first >= win.rowEnd || (last < win.rowStart && first >= base)) {
        continue;
      }
      const above = pinned.filter((slot) => slot >= first && slot <= last);
      const inPinned = above.reduce((sum, slot) => sum + idx.heightOf(slot), 0);
      const scrolledFrom = Math.max(first, base);
      const scrolled = last >= scrolledFrom ? idx.rangeHeight(scrolledFrom, last + 1) : 0;
      const height = inPinned + scrolled;
      if (inPinned > 0) {
        const top = pinned.filter((slot) => slot < first).reduce((sum, slot) => sum + idx.heightOf(slot), 0);
        // The line under the last pinned row stays in sight.
        const line =
          above[above.length - 1] === pinned[pinned.length - 1] && !metrics.autoPinnedRow(tab) ? 1 : 0;
        const row = this.buildRow(tab, win, block, first, height, {
          offset: 0,
          size: inPinned - line,
          pinned: true,
        });
        if (row) {
          row.style.top = `${top}px`;
          this.core.stickyEl.prepend(row);
        }
      }
      if (scrolled > 0 && last >= win.rowStart) {
        const row = this.buildRow(tab, win, block, first, height, {
          offset: inPinned,
          size: scrolled,
          pinned: false,
        });
        if (row) {
          row.style.top = `${idx.offsetOf(scrolledFrom) - originY}px`;
          this.core.rowsLayer.append(row);
        }
      }
    }
  }

  /** The part of a block in the pinned rows, or in the scrolled ones, as a row over them; null when its columns are out of sight. */
  private buildRow(
    tab: Tab,
    win: RenderWindow,
    block: MergedRange,
    slot: number,
    height: number,
    rows: RowPart,
  ): HTMLElement | null {
    const { metrics } = this.core;
    const frozen = metrics.frozenColCount(tab);
    const x = metrics.colOffset(tab, block.left);
    const width = metrics.colOffset(tab, block.right + 1) - x;
    const cells: HTMLElement[] = [];
    const pinnedSize = metrics.colOffset(tab, Math.min(block.right + 1, frozen)) - x;
    if (block.left < frozen && pinnedSize > 0) {
      const size = pinnedSize;
      const cell = this.buildCell(tab, block, { width, height }, rows, { offset: 0, size });
      cell.classList.add('colpin');
      cell.classList.toggle('colpin-edge', x + size >= metrics.frozenColsWidth(tab));
      cells.push(cell);
    }
    const from = Math.max(block.left, frozen);
    if (block.right >= from && from < win.colEnd && block.right >= win.colStart) {
      const offset = metrics.colOffset(tab, from) - x;
      if (width > offset) {
        cells.push(this.buildCell(tab, block, { width, height }, rows, { offset, size: width - offset }));
      }
    }
    if (cells.length === 0) {
      return null;
    }
    const row = el('div', {
      className: `${rows.pinned ? 'vgrid-stickyrow' : 'vgrid-row'} merge-row${slot % 2 === 1 ? ' alt' : ''}`,
      attrs: { role: 'row', 'data-row': String(block.top), 'aria-rowindex': String(slot + 2) },
    });
    row.style.width = `${metrics.totalWidth(tab)}px`;
    row.style.height = `${rows.size}px`;
    if (block.bottom > block.top) {
      row.classList.add(this.core.state.wrapCells ? 'wrapped' : 'sized');
      fitRow(row, height, metrics.wrapLineH(tab), metrics.zoomOf(tab));
    } else {
      this.core.renderer.markRowHeight(tab, row, block.top, height);
    }
    row.append(...cells);
    return row;
  }

  /** One drawing of a block: its cell, inside a box that cuts it when only a part belongs here. */
  private buildCell(
    tab: Tab,
    block: MergedRange,
    { width, height }: { width: number; height: number },
    rows: Part,
    cols: Part,
  ): HTMLElement {
    const cell = this.core.cells.buildMergedCell(tab, block);
    setCellWidth(cell, width, this.core.metrics.zoomOf(tab));
    const left = `${this.core.metrics.headW(tab) + this.core.metrics.colOffset(tab, block.left) + cols.offset}px`;
    if (cols.size === width && rows.offset === 0 && rows.size >= height - 1) {
      cell.style.left = left;
      return cell;
    }
    const cut = el('div', { className: 'merge-cut' }, [cell]);
    cut.style.left = left;
    cut.style.width = `${cols.size}px`;
    cell.style.left = `${-cols.offset}px`;
    cell.style.top = `${-rows.offset}px`;
    cell.style.height = `${height}px`;
    return cut;
  }
}
