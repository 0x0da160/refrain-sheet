// SPDX-License-Identifier: MIT
/**
 * How the text of a painted cell stands in it (`../cell/layout.ts`), on a
 * worksheet of an `.rsf` file, and over which blank cells beside it a longer
 * one goes.
 *
 * A collaborator of the grid (see `./core.ts`).
 */
import { widthOfText } from '../../app/cell-measure';
import type { Tab } from '../../app/state';
import { mergesOf } from '../../app/state/merged-cells';
import { shownLook, shownValue } from '../../app/state/shown-look';
import { autoAlign } from '../../core/auto-align';
import { isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import type { CellStyle } from '../../core/workbook/cell/style';
import { wrapsText } from '../../core/workbook/cell/tall-text';
import { besideText } from '../../core/workbook/cell/text-fit';
import { type Spill, type SpillRow, spillsIn } from '../../core/workbook/cell/text-spill';
import { type CellBox, fitLines, fitText, LAID_CLASSES, layAsLooked, layOver } from '../cell/layout';
import { textRoom } from './narrow-columns';
import type { GridCore } from './core';
import type { GridMeasurer } from './wrap-layout';

export class CellText {
  private measurer: GridMeasurer | null = null;
  /** The texts that go beyond their cell, by document row, since the last {@link begin}. */
  private spills = new Map<number, Spill[]>();
  /** Those of the window as it was painted before. */
  private before: ReadonlyMap<number, Spill[]> = new Map();

  constructor(private readonly core: GridCore) {}

  /** The window is about to be painted: read the font again, and what is where. */
  begin({ doc }: Tab): void {
    this.before = this.spills;
    this.spills = new Map();
    this.measurer =
      isWorkbook(doc) && doc.activeSheet.kind === 'grid' ? this.core.wrap.buildWrapMeasurer() : null;
  }

  /** Whether the text of a cell goes on in the next line. */
  wraps(tab: Tab, row: number, col: number): boolean {
    const style = isWorkbook(tab.doc) ? tab.doc.getStyle(row, col) : null;
    return wrapsText(style, this.core.state.wrapCells);
  }

  /**
   * Lay out the text of `cell`, painted in its look already. Returns the
   * whole of a number that the cell shows only a part of, or null.
   */
  lay(tab: Tab, cell: HTMLElement, row: number, col: number, shown: string): string | null {
    const { doc } = tab;
    cell.classList.remove(...LAID_CLASSES);
    cell.style.lineHeight = '';
    cell.style.paddingBlock = '';
    if (!isWorkbook(doc) || doc.activeSheet.kind !== 'grid') {
      return null;
    }
    const spills = this.spillsOf(tab, doc, row);
    cell.classList.toggle(
      'under-text',
      spills.some(({ from, to }) => col >= from && col < to),
    );
    if (shown === '') {
      return null;
    }
    const style = shownLook(this.core.state, tab)(row, col);
    const box = this.boxOf(tab, row, col, style);
    if (style) {
      layAsLooked(cell, style, shown, box);
    }
    if (
      style?.rotation !== undefined ||
      style?.spread === 'fill' ||
      cell.classList.contains('has-filter-button') // its text makes way for the button
    ) {
      return null;
    }
    fitLines(cell, style, shown, box);
    const spill = spills.find((s) => s.col === col);
    if (spill) {
      const { metrics } = this.core;
      const start = metrics.colOffset(tab, spill.from);
      // Past the last column a text goes on as over columns of the usual width.
      const past = Math.max(0, spill.to + 1 - doc.columnCount) * metrics.colWidth(tab, doc.columnCount);
      layOver(cell, {
        before: metrics.colOffset(tab, col) - start,
        width: metrics.colOffset(tab, spill.to + 1) + past - start - 1,
        align: spill.align,
      });
      return null;
    }
    return fitText(cell, style, shown, () => doc.evaluateCell(row, col), box);
  }

  private boxOf(tab: Tab, row: number, col: number, style: CellStyle | null): CellBox {
    const { metrics, wrap, state } = this.core;
    const { measurer } = this;
    const zoom = metrics.zoomOf(tab);
    const height = metrics.cellHeight(tab, row, col);
    const [usual, line] = [
      metrics.wrapLineH(tab),
      measurer && style ? wrap.lineHeight(tab, style, measurer) : metrics.wrapLineH(tab),
    ];
    // In a row of the usual height the stylesheet has a line of the usual font in the middle.
    const isUsual = line === usual && height === metrics.rowH(tab);
    return {
      room: measurer
        ? textRoom(measurer, metrics.cellWidth(tab, row, col), zoom) -
          besideText(style, measurer.size(style), zoom)
        : 0,
      height: height - metrics.wrapPad(tab),
      line,
      usual,
      row: isUsual ? null : height,
      wraps: state.wrapCells,
      zoom,
      measurer,
    };
  }

  /** The width of a cell that is not for its text, px. */
  private chrome(tab: Tab, style: CellStyle | null, measurer: GridMeasurer): number {
    return measurer.chrome + besideText(style, measurer.size(style), this.core.metrics.zoomOf(tab));
  }

  // ----- Text over the cells beside its own -----

  /** The texts of a row that go beyond their cell and reach the window. */
  private spillsOf(tab: Tab, doc: RsfDocument, row: number): Spill[] {
    let spills = this.spills.get(row);
    if (!spills) {
      spills = this.findSpills(tab, doc, row);
      this.spills.set(row, spills);
    }
    return spills;
  }

  /**
   * The columns whose text in `row` has to do with `cols`, which got another
   * width: their own, and those of a text that goes, or went, over one of
   * them. Null for all of them, when it is not known how the row was painted.
   */
  meeting(tab: Tab, row: number, cols: ReadonlySet<number>): ReadonlySet<number> | null {
    const before = this.before.get(row);
    if (!before || !isWorkbook(tab.doc)) {
      return null;
    }
    const all = new Set(cols);
    for (const { from, to } of [...before, ...this.spillsOf(tab, tab.doc, row)]) {
      const over = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      if (over.some((col) => cols.has(col))) {
        over.forEach((col) => all.add(col));
      }
    }
    return all;
  }

  private findSpills(tab: Tab, doc: RsfDocument, row: number): Spill[] {
    const { core, measurer } = this;
    const win = core.window;
    if (!measurer || !win) {
      return [];
    }
    const sheet = doc.activeSheet;
    const merges = mergesOf(tab);
    const look = shownLook(core.state, tab);
    const frozen = core.metrics.frozenColCount(tab);
    /** The row between two columns: text does not go across the edge of the frozen ones, but past the last one. */
    const part = (first: number, end: number): SpillRow => ({
      blank: (col) =>
        col >= doc.columnCount ||
        (col >= first && col < end && sheet.getValue(row, col) === '' && merges.at(row, col) === null),
      look: (col) => (merges.at(row, col) ? null : look(row, col)),
      text: (col) => {
        if (col < first || col >= end || merges.at(row, col)) return null;
        const value = doc.evaluateCell(row, col);
        const shown = value.type === 'string' ? shownValue(doc, row, col) : '';
        return shown === '' ? null : { shown, align: look(row, col)?.horizontalAlign ?? autoAlign(value) };
      },
      width: (col) => core.metrics.colWidth(tab, col),
      measure: (text, style) => widthOfText(measurer, text, style),
      size: (style) => measurer.size(style),
      chrome: (style) => this.chrome(tab, style, measurer),
      wraps: core.state.wrapCells,
    });
    return [
      ...(frozen > 0 ? spillsIn(part(0, frozen), 0, frozen) : []),
      ...spillsIn(part(frozen, doc.columnCount), win.colStart, win.colEnd),
    ];
  }

  /**
   * The cells out of sight whose text reaches the window, as cells of no
   * place of their own: they are only looked at. `build` makes a cell.
   */
  appendFromOutside(tab: Tab, rowEl: HTMLElement, row: number, build: (col: number) => HTMLElement): void {
    rowEl.querySelectorAll('.cell-ghost').forEach((ghost) => ghost.remove());
    const win = this.core.window;
    if (!isWorkbook(tab.doc) || !win) {
      return;
    }
    const { metrics } = this.core;
    const frozen = metrics.frozenColCount(tab);
    for (const { col } of this.spillsOf(tab, tab.doc, row)) {
      if (col < frozen || (col >= win.colStart && col < win.colEnd)) {
        continue;
      }
      const ghost = build(col);
      ghost.classList.add('cell-ghost');
      ghost.classList.remove('under-text');
      for (const name of ['role', 'data-row', 'aria-colindex', 'data-tooltip']) ghost.removeAttribute(name);
      ghost.dataset.col = ''; // not a cell to find, but laid out as one
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.left = `${metrics.headW(tab) + metrics.colOffset(tab, col)}px`;
      rowEl.append(ghost);
    }
  }
}
