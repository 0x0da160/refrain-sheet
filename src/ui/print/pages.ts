// SPDX-License-Identifier: MIT
/**
 * The printed pages of one grid (`./view.ts`): each an element as large as the
 * paper with its part of the cells and the objects over them. All its cells are
 * laid out once off screen, to measure the rows; `sheetPages`
 * (`../../core/print-layout.ts`) then says which rows and columns go on which
 * page and at what scale.
 *
 * A page is one piece the browser does not split, and its cells are drawn
 * smaller or larger rather than laid out so: what was measured is what prints.
 */
import { columnLabel } from '../../core/formula';
import type { BandLevel } from '../../core/grid-look';
import {
  MAX_PRINT_CELLS,
  MAX_PRINT_PAGES,
  type PageBox,
  pageBox,
  pageOrder,
  type PageRun,
  type PrintedLines,
  rowsStartingPages,
  type SheetPages,
  sheetPages,
} from '../../core/print-layout';
import { wrapsText } from '../../core/workbook/cell/tall-text';
import type { HiddenSpan } from '../../core/workbook/hidden-lines';
import { type JoinedCell, joinedCells } from '../../core/workbook/merged-layout';
import type { PageSetup } from '../../core/workbook/page-setup';
import type { SheetObject } from '../../core/workbook/sheet/objects';
import { el } from '../dom';
import { ROW_HEAD_WIDTH } from '../grid/geometry';
import { CellPrinter, type PrintedCells } from './cell';

/** An object and the cell it prints in: past hidden rows and columns, where the sheet draws it too. */
export interface PlacedObject {
  o: SheetObject;
  row: number;
  col: number;
}

/** One grid to print: its document rows and columns in the order they print, those only repeated first. */
export interface GridPart extends PrintedCells {
  kind: 'grid';
  title: string;
  setup: PageSetup;
  rows: number[];
  /** The place of each of `rows` in the sheet as it is shown. */
  places: number[];
  /** How many of `rows` and `cols` print only because they are repeated. */
  repeated: { rows: number; cols: number };
  /** How many of the last of `cols` print only because a text goes on over them. */
  overhang: number;
  /** Whether nothing is seen of a cell, so that a page of such cells is left out. */
  isBlank: (row: number, col: number) => boolean;
  /** The shown objects, bottom to top. */
  objects: readonly PlacedObject[];
  /** Draw an object with its corner at `x` and `y`. */
  draw: (o: SheetObject, x: number, y: number) => HTMLElement;
  /** The least height of a row that has none of its own, px. */
  usualHeight: number;
  /** A grid-paper sheet's square (px): every row and column prints one square wide. */
  paper?: number;
  /** The band strength when the sheet shows banded rows. */
  bands: BandLevel | null;
}

/** Some of the rows or columns of a part: `from` up to but not including `to`. */
interface Stretch {
  readonly from: number;
  readonly to: number;
}
const NONE: Stretch = { from: 0, to: 0 };

/** How much shorter than its paper a page is (px), so that a browser that rounds the paper down adds no blank page. */
const SPARE = 1;

/** The pages of a sheet, or for a text the browser splits, all of it. */
export interface LaidOut {
  elements: HTMLElement[];
  /** How many pages they take. */
  count: number;
  /** The scale the cells are drawn at. */
  scale: number;
}

/** Lay `part` out on pages, with `title` above the first one when there is one. Past the most pages, only count them. */
export function gridPages(part: GridPart, title: string | null): LaidOut {
  const { setup, repeated } = part;
  const box = pageBox(setup);
  const heading = title === null ? null : el('h2', { className: 'print-sheet-title', text: title });
  const tables = new PageTables(part);
  const measured = measure(tables.whole, heading, box);
  tables.heights = measured.rows;
  const rowBreaks = rowsStartingPages(part.places.slice(repeated.rows), setup);
  const rows = printedLines(part.places, measured.rows, repeated.rows, setup.titleRows, rowBreaks);
  const widths = part.cols.map(part.width);
  const cols = printedLines(part.cols, widths, repeated.cols, setup.titleCols, setup.colBreaks);
  // Cells are not made smaller for the sake of a text that goes on past them.
  const ownCols = setup.fit?.across ? part.cols.length - part.overhang : part.cols.length;
  const heads = { width: setup.headings ? ROW_HEAD_WIDTH : 0, height: measured.head };
  const fitted = { ...cols, lines: cols.lines.slice(0, ownCols) };
  const pages = sheetPages({ rows, cols: fitted, heads, title: measured.title }, setup, box.inner);
  if (ownCols < part.cols.length) {
    pages.cols = withOverhang(pages, cols, box.inner.width / pages.scale - heads.width);
  }
  if (
    pages.rows.length * pages.cols.length > MAX_PRINT_PAGES ||
    repeatedCells(pages, rows, cols) > MAX_PRINT_CELLS
  ) {
    return { elements: [], count: Infinity, scale: 1 };
  }
  const objects = new PageObjects(part, rows, cols, ownCols);
  const isSeen = ([r, c]: [number, number]): boolean =>
    showsSomething(part, pages.rows[r], pages.cols[c]) ||
    objects.areOn(pages.rows[r], pages.cols[c]) ||
    tables.textsInto(pages.rows[r], pages.cols[c]).length > 0;
  const seen = pageOrder(pages.rows.length, pages.cols.length, setup.acrossFirst).filter(isSeen);
  const elements = seen.map(([r, c], i) => {
    const [row, col] = [pages.rows[r], pages.cols[c]];
    const own: PagePart = {
      row,
      col,
      titleRows: row.titled ? rows.titles! : NONE,
      titleCols: col.titled ? cols.titles! : NONE,
      // The rest of a row or column larger than a page stands alone.
      heads: { width: col.skip > 0 ? 0 : heads.width, height: row.skip > 0 ? 0 : heads.height },
    };
    const page = el('section', { className: `print-page${setup.gridlines ? ' print-gridlines' : ''}` });
    page.style.width = `${box.width}px`;
    page.style.height = `${box.height - SPARE}px`;
    const down = r === 0 ? measured.title : 0;
    if (heading && i === 0) {
      page.append(windowOn(heading, { ...box.inner, height: down }));
    }
    page.append(cellsOn(own, { box, rows, cols, scale: pages.scale, down }, tables, objects, setup));
    return page;
  });
  return { elements, count: elements.length, scale: pages.scale };
}

/** The runs of columns with as many more on the last one as it has `room` (px at 100 %) for. */
function withOverhang({ cols: runs }: SheetPages, { sizes, titles }: PrintedLines, room: number): PageRun[] {
  const last = runs[runs.length - 1];
  let left = room + last.skip - sum(sizes, last) - (last.titled && titles ? sum(sizes, titles) : 0);
  let { to } = last;
  while (to < sizes.length && sizes[to] <= left) {
    left -= sizes[to];
    to += 1;
  }
  return [...runs.slice(0, -1), { ...last, to }];
}

/** Whether there is anything to see on a page besides objects. Gridlines and headings are. */
function showsSomething({ setup, rows, cols, isBlank }: GridPart, down: Stretch, across: Stretch): boolean {
  if (setup.gridlines || setup.headings) {
    return true;
  }
  for (let i = down.from; i < down.to; i++) {
    for (let j = across.from; j < across.to; j++) {
      if (!isBlank(rows[i], cols[j])) return true;
    }
  }
  return false;
}

/** How many cells stand on pages again: those of the repeated rows and columns. */
function repeatedCells(pages: SheetPages, rows: PrintedLines, cols: PrintedLines): number {
  const again = (runs: readonly PageRun[], { titles }: PrintedLines): number =>
    titles ? runs.filter(({ titled }) => titled).length * (titles.to - titles.from) : 0;
  const [down, across] = [again(pages.rows, rows), again(pages.cols, cols)];
  return down * (cols.lines.length + across) + across * rows.lines.length;
}

/** What is on one page. */
interface PagePart {
  row: PageRun;
  col: PageRun;
  titleRows: Stretch;
  titleCols: Stretch;
  heads: { width: number; height: number };
}

/** The lines at `places` of the sheet; `titles` and `breaks` are places too. */
function printedLines(
  places: readonly number[],
  sizes: readonly number[],
  start: number,
  titles: HiddenSpan | undefined,
  breaks: readonly number[] = [],
): PrintedLines {
  const own = places.flatMap((place, i) => (titles && place >= titles.from && place <= titles.to ? [i] : []));
  const span = own.length > 0 ? { from: own[0], to: own[own.length - 1] + 1 } : null;
  return { lines: places, sizes, start, titles: span, breaks };
}

/** The heights of the rows of `table`, of its head, and of the sheet's name with the space under it. */
function measure(
  table: HTMLTableElement,
  heading: HTMLElement | null,
  box: PageBox,
): { head: number; rows: number[]; title: number } {
  const rect = (node: Element): DOMRect => node.getBoundingClientRect();
  return onTrial([...(heading ? [heading] : []), table], box.inner.width, (root) => ({
    head: table.tHead ? rect(table.tHead).height : 0,
    rows: [...table.tBodies[0].rows].map((row) => rect(row).height),
    title: heading ? rect(table).top - rect(root).top : 0,
  }));
}

/** What `read` finds out about `content` once it is laid out as it prints, `width` px wide, off screen. */
export function onTrial<T>(content: Node[], width: number, read: (root: HTMLElement) => T): T {
  const root = el('div', { className: 'print-root' }, content);
  root.style.width = `${width}px`;
  const host = el('div', { className: 'print-measure', attrs: { 'aria-hidden': 'true' } }, [root]);
  document.body.append(host);
  try {
    return read(root);
  } finally {
    host.remove();
  }
}

const sum = (sizes: readonly number[], { from, to }: Stretch): number => {
  let all = 0;
  for (let i = from; i < to; i++) all += sizes[i];
  return all;
};

function windowOn(
  content: HTMLElement,
  at: { left: number; top: number; width: number; height: number },
): HTMLElement {
  const window = el('div', { className: 'print-window' }, [content]);
  for (const side of ['left', 'top', 'width', 'height'] as const) {
    window.style[side] = `${at[side]}px`;
  }
  return window;
}

/** The cells of a page and the objects over them, at their place on the paper; `down` is what is above them. */
function cellsOn(
  page: PagePart,
  {
    box,
    rows,
    cols,
    scale,
    down,
  }: { box: PageBox; rows: PrintedLines; cols: PrintedLines; scale: number; down: number },
  tables: PageTables,
  objects: PageObjects,
  { centerAcross, centerDown }: PageSetup,
): HTMLElement {
  const { row, col, titleRows, titleCols, heads } = page;
  const x = heads.width + sum(cols.sizes, titleCols);
  const y = heads.height + sum(rows.sizes, titleRows);
  const over = objects.past(row, col);
  // The outermost lines stand half outside of the cells.
  const width = Math.min(box.inner.width, (x + sum(cols.sizes, col) - col.skip + over.right) * scale + 1);
  const room = box.inner.height - down;
  const height = Math.min(room, (y + sum(rows.sizes, row) - row.skip + over.down) * scale + 1);
  const drawn = el('div', { className: 'print-scaled' }, [
    tables.of(page),
    ...objects.panes(
      [
        { rows: titleRows, cols: titleCols, x: heads.width, y: heads.height },
        { rows: titleRows, cols: col, x, y: heads.height },
        { rows: row, cols: titleCols, x: heads.width, y },
        { rows: row, cols: col, x, y },
      ],
      tables,
    ),
  ]);
  drawn.style.transform = `scale(${scale}) translate(${-col.skip}px, ${-row.skip}px)`;
  return windowOn(drawn, {
    left: box.inner.left + (centerAcross ? (box.inner.width - width) / 2 : 0),
    top: box.inner.top + down + (centerDown ? (room - height) / 2 : 0),
    width,
    height,
  });
}

/** A part of a page's cells, `x` and `y` px from the corner of all of them. */
interface Pane {
  rows: Stretch;
  cols: Stretch;
  x: number;
  y: number;
}

/** The objects of a grid, drawn on every page they reach, each as far as the page's cells go. */
class PageObjects {
  private readonly placed: Array<{ o: SheetObject; x: number; y: number }>;
  private readonly down: number[];
  private readonly right: number[];

  constructor(
    private readonly part: GridPart,
    rows: PrintedLines,
    cols: PrintedLines,
    /** The columns before those that only a text goes on over. */
    private readonly ownCols: number,
  ) {
    this.down = edges(rows.sizes);
    this.right = edges(cols.sizes);
    const rowAt = new Map(part.rows.map((row, i) => [row, i]));
    const colAt = new Map(part.cols.map((col, i) => [col, i]));
    this.placed = part.objects.flatMap(({ o, row, col }) => {
      const [r, c] = [rowAt.get(row), colAt.get(col)];
      return r === undefined || c === undefined
        ? []
        : [{ o, x: this.right[c] + o.dx, y: this.down[r] + o.dy }];
    });
  }

  /** How far objects go past the last row and column, on the pages with those. */
  past(row: Stretch, col: Stretch): { right: number; down: number } {
    const [right, down] = [this.right[col.to], this.down[row.to]];
    const isLast = { right: col.to >= this.ownCols, down: row.to === this.down.length - 1 };
    return this.placed.reduce(
      (most, { o, x, y }) => ({
        right: isLast.right ? Math.max(most.right, x + o.width - right) : 0,
        down: isLast.down ? Math.max(most.down, y + o.height - down) : 0,
      }),
      { right: 0, down: 0 },
    );
  }

  areOn(rows: Stretch, cols: Stretch): boolean {
    return this.over(rows, cols).here.length > 0;
  }

  /** The room over some cells and what goes past the last ones, and the objects there. */
  private over(rows: Stretch, cols: Stretch) {
    const past = this.past(rows, cols);
    const [left, top] = [this.right[cols.from], this.down[rows.from]];
    const width = this.right[cols.to] - left + past.right;
    const height = this.down[rows.to] - top + past.down;
    const here = this.placed.filter(
      (at) =>
        at.x < left + width && at.x + at.o.width > left && at.y < top + height && at.y + at.o.height > top,
    );
    return { left, top, width, height, here };
  }

  panes(all: readonly Pane[], tables: PageTables): HTMLElement[] {
    return all.flatMap(({ rows, cols, x, y }) => {
      const { left, top, width, height, here } = this.over(rows, cols);
      const texts = tables.textsInto(rows, cols);
      if (cols.from === cols.to || rows.from === rows.to || here.length + texts.length === 0) {
        return [];
      }
      const drawn = here.map((at) => this.part.draw(at.o, at.x - left, at.y - top));
      const carried = texts.map(({ row, col }) => {
        const cell = el('div', { className: 'print-carried' }, [tables.alone(row, col)]);
        cell.style.left = `${this.right[col] - left}px`;
        cell.style.top = `${this.down[row] - top}px`;
        return cell;
      });
      const pane = el('div', { className: 'print-objects' }, [...carried, ...drawn]);
      Object.assign(pane.style, {
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      return [pane];
    });
  }
}

/** Where each line begins, and the last one ends. */
function edges(sizes: readonly number[]): number[] {
  const out = [0];
  sizes.forEach((size, i) => out.push(out[i] + size));
  return out;
}

const range = ({ from, to }: Stretch): number[] => Array.from({ length: to - from }, (_, i) => from + i);

/** Makes the tables of the pages of a grid. Its rows and columns are named by their places among those that print. */
class PageTables {
  /** Every row and column in one table; its rows go on the pages that have all columns. */
  readonly whole: HTMLTableElement;
  /** The heights the rows have in it, once they are measured. */
  heights: readonly number[] = [];
  private readonly cells: CellPrinter;
  /** The first cell of each block of merged cells, which shows its value, and those it takes in. */
  private readonly blocks: ReadonlyMap<number, JoinedCell | null>;
  /** The rows that go on with merged cells of the row before them. */
  private readonly joined = new Set<number>();
  private readonly rows: HTMLTableRowElement[];
  private readonly used = new Set<number>();

  constructor(private readonly part: GridPart) {
    this.cells = new CellPrinter(part);
    this.blocks = joinedCells(part.merges, part.rows, part.cols);
    for (const [place, block] of this.blocks) {
      const row = Math.floor(place / part.cols.length);
      for (let i = 1; i < (block?.rowSpan ?? 0); i++) this.joined.add(row + i);
    }
    const cols = range({ from: 0, to: part.cols.length });
    const headings = part.setup.headings === true;
    this.rows = this.rowsOf({ from: 0, to: part.rows.length }, cols, headings);
    this.whole = this.table(cols, { width: headings, height: headings }, [], this.rows);
  }

  of({ row, col, titleRows, titleCols }: PagePart): HTMLTableElement {
    const cols = [...range(titleCols), ...range(col)];
    const headings = this.part.setup.headings === true;
    const has = { width: headings && col.skip === 0, height: headings && row.skip === 0 };
    const isWhole = cols.length === this.part.cols.length && has.width === headings;
    const rowsOf = (rows: Stretch): HTMLTableRowElement[] =>
      isWhole && !this.joined.has(rows.from) && !this.joined.has(rows.to)
        ? range(rows).map((i) => this.take(i))
        : this.rowsOf(rows, cols, has.width);
    return this.table(cols, has, rowsOf(titleRows), rowsOf(row));
  }

  /** The cells of other pages whose text goes on over the blank ones of `rows` and `cols`. */
  textsInto(rows: Stretch, cols: Stretch): Array<{ row: number; col: number }> {
    if (cols.to - cols.from === this.part.cols.length) {
      return [];
    }
    return range(rows).flatMap((row) =>
      this.cells
        .textsOver(this.part.rows[row])
        .filter(
          ({ col, from, to }) => from < cols.to && to >= cols.from && (col < cols.from || col >= cols.to),
        )
        .map(({ col }) => ({ row, col })),
    );
  }

  /** A table with one cell. */
  alone(row: number, col: number): HTMLTableElement {
    const rows = this.rowsOf({ from: row, to: row + 1 }, [col], false);
    return this.table([col], { width: false, height: false }, [], rows);
  }

  /** The row `i` of the whole table, or another one like it where it is on a page already. */
  private take(i: number): HTMLTableRowElement {
    const isUsed = this.used.has(i);
    this.used.add(i);
    return isUsed ? (this.rows[i].cloneNode(true) as HTMLTableRowElement) : this.rows[i];
  }

  private table(
    cols: readonly number[],
    heads: { width: boolean; height: boolean },
    titles: HTMLTableRowElement[],
    rows: HTMLTableRowElement[],
  ): HTMLTableElement {
    const { part } = this;
    const table = el('table', { className: `print-table${part.paper ? ' print-paper' : ''}` });
    table.classList.toggle('print-nowrap', !part.wrap);
    table.classList.toggle('print-tight', part.isTight);
    if (part.bands) {
      table.classList.add('print-banded');
      table.dataset.bandLevel = String(part.bands);
    }
    const widths = [...(heads.width ? [ROW_HEAD_WIDTH] : []), ...cols.map((c) => part.width(part.cols[c]))];
    table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
    const colgroup = el(
      'colgroup',
      {},
      widths.map((width) => {
        const col = el('col');
        col.style.width = `${width}px`;
        return col;
      }),
    );
    const letters = cols.map((c) => el('th', { text: columnLabel(part.cols[c]) }));
    const head = heads.height
      ? [el('tr', { className: 'print-headings' }, [...(heads.width ? [el('th')] : []), ...letters])]
      : [];
    table.append(colgroup, el('thead', {}, [...head, ...titles]), el('tbody', {}, rows));
    return table;
  }

  /**
   * Rows with the cells in `cols`. Merged cells go no further than those:
   * where pages part them, each piece is a cell with their fill and edges.
   */
  private rowsOf(rows: Stretch, cols: readonly number[], headings: boolean): HTMLTableRowElement[] {
    const { part, heights } = this;
    const joined = joinedCells(
      part.merges,
      part.rows.slice(rows.from, rows.to),
      cols.map((c) => part.cols[c]),
    );
    return range(rows).map((i) => {
      const row = part.rows[i];
      const tr = el('tr');
      const height = heights[i] || (part.paper ?? part.rowHeights.get(row) ?? part.usualHeight);
      if (height) {
        tr.style.height = `${height}px`;
      }
      // Bands count the shown rows from the top, as on screen, so they carry on across pages.
      tr.classList.toggle('alt', (i - part.repeated.rows) % 2 === 1);
      if (headings) {
        tr.append(el('th', { className: 'print-row-heading', text: String(row + 1) }));
      }
      cols.forEach((c, j) => {
        const cell = joined.get((i - rows.from) * cols.length + j);
        if (cell !== null) tr.append(this.cellAt(i, c, cell));
      });
      return tr;
    });
  }

  /** The cell at a row and column, or the piece `cell` of merged ones that starts there. */
  private cellAt(i: number, c: number, cell: JoinedCell | undefined): HTMLElement {
    const { part } = this;
    const { block, rowSpan = 1, colSpan = 1 } = cell ?? {};
    const near = {
      above: part.rows[i - 1] ?? null,
      below: part.rows[i + rowSpan] ?? null,
      before: part.cols[c - 1] ?? null,
      after: part.cols[c + colSpan] ?? null,
    };
    const td = el('td');
    if (!block) {
      this.cells.paint(td, [part.rows[i], part.cols[c]], near, undefined, true);
      return td;
    }
    const shows = Boolean(this.blocks.get(i * part.cols.length + c));
    this.cells.paint(td, [block.top, block.left], near, block, shows);
    td.setAttribute('rowspan', String(rowSpan));
    td.setAttribute('colspan', String(colSpan));
    if (rowSpan > 1) {
      const wraps = wrapsText(part.style(block.top, block.left), part.wrap);
      if (!part.wrap && td.style.verticalAlign === '') {
        td.style.verticalAlign = 'middle'; // as on screen; a single line fills any other cell
      }
      if (wraps && shows) {
        keepInside(td);
      }
    }
    return td;
  }
}

/** Have the text of merged cells take the room they have, not make their rows taller. */
function keepInside(td: HTMLElement): void {
  const inside = el('div', { className: 'print-merged' }, [el('div', {}, [...td.childNodes])]);
  inside.dataset.place = td.style.verticalAlign || 'top';
  td.classList.add('print-drawn');
  td.append(inside);
}
