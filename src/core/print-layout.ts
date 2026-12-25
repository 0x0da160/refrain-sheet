// SPDX-License-Identifier: MIT
/**
 * File > Print…: what is printed, and the arithmetic that splits it into
 * pages. The cells are laid out by `src/ui/print/pages.ts`, which measures
 * the rows, and handed to the browser's own print (and "Save as PDF"); this
 * module knows only lengths, so it runs unchanged in tests.
 *
 * Work is bounded: a print never holds more than {@link MAX_PRINT_CELLS}
 * cells, and a grid prints only down to its last row and across to its last
 * column that hold anything.
 */
import {
  marginOf,
  MAX_PRINT_SCALE,
  MIN_PRINT_SCALE,
  type PageSetup,
  PAPER_MM,
  tidyPageSetup,
} from './workbook/page-setup';

/**
 * What to print: the active sheet, the selected cells, the sheet's print
 * area, or every sheet of the file.
 */
export type PrintScope = 'sheet' | 'selection' | 'area' | 'file';
export const PRINT_SCOPES: readonly PrintScope[] = ['sheet', 'selection', 'area', 'file'];

/** The most cells one print lays out; a larger print is refused (print a selection instead). */
export const MAX_PRINT_CELLS = 200_000;
/** The most pages one print has. */
export const MAX_PRINT_PAGES = 20_000;

export interface PrintSettings {
  scope: PrintScope;
  /** How the pages are made. */
  page: PageSetup;
}

/** The margin on every side of a page of a sheet that has no setup of its own, in millimetres. */
const APP_MARGIN = 12;

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  scope: 'sheet',
  page: tidyPageSetup({
    paper: 'A4',
    fit: { across: 1 },
    gridlines: true,
    margins: {
      top: APP_MARGIN,
      bottom: APP_MARGIN,
      left: APP_MARGIN,
      right: APP_MARGIN,
      header: 5,
      footer: 5,
    },
  }),
};

/** An inclusive block of cells. */
export interface PrintArea {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/**
 * What of a grid to print: the selection when given (clipped to the grid),
 * otherwise everything down to the last row and column holding anything.
 * Null when there is nothing to print.
 */
export function printArea(
  used: { rows: number; cols: number },
  selection: PrintArea | null,
): PrintArea | null {
  if (selection) {
    return selection.top <= selection.bottom && selection.left <= selection.right ? selection : null;
  }
  return used.rows > 0 && used.cols > 0
    ? { top: 0, left: 0, bottom: used.rows - 1, right: used.cols - 1 }
    : null;
}

/** A length on paper in CSS pixels (96 per inch). */
const px = (mm: number): number => (mm / 25.4) * 96;

/** The place of a page's parts on its paper, in CSS pixels. */
export interface PageBox {
  /** The paper in millimetres, for `@page { size }`. */
  mm: { width: number; height: number };
  width: number;
  height: number;
  /** What the margins leave for the cells. */
  inner: { left: number; top: number; width: number; height: number };
  /** How far the texts above and below the cells stand from the edges of the paper, and from its sides. */
  header: number;
  footer: number;
  sides: { left: number; right: number };
}

/** The usual paper, for a sheet whose setup names none. */
const USUAL_PAPER = 'A4';
/** The least that margins leave of a page. */
const LEAST_INNER = 48;

export function pageBox(setup: PageSetup): PageBox {
  const [short, long] = PAPER_MM[setup.paper ?? USUAL_PAPER];
  const mm = setup.landscape ? { width: long, height: short } : { width: short, height: long };
  const [width, height] = [px(mm.width), px(mm.height)];
  const [left, right, top, bottom] = (['left', 'right', 'top', 'bottom'] as const).map((side) =>
    px(marginOf(setup, side)),
  );
  const usual = px(marginOf({}, 'left'));
  return {
    mm,
    width,
    height,
    inner: {
      left,
      top,
      width: Math.max(LEAST_INNER, width - left - right),
      height: Math.max(LEAST_INNER, height - top - bottom),
    },
    header: px(marginOf(setup, 'header')),
    footer: px(marginOf(setup, 'footer')),
    sides: setup.textsKeepPlace ? { left: usual, right: usual } : { left, right },
  };
}

/**
 * The rows among `rows`, which print from top to bottom, that a page starts
 * with because of the breaks of `setup` and the most rows it has on a page.
 */
export function rowsStartingPages(rows: readonly number[], setup: PageSetup): number[] {
  const { rowBreaks = [], rowsPerPage = 0, titleRows } = setup;
  const out: number[] = [];
  let [next, count] = [0, 0];
  rows.forEach((row, i) => {
    const from = next;
    while (rowBreaks[next] <= row) next += 1;
    const isBroken = next > from && i > 0;
    if (isBroken || (rowsPerPage > 0 && count >= rowsPerPage)) {
      out.push(row);
      const repeated = titleRows && row > titleRows.to ? titleRows.to - titleRows.from + 1 : 0;
      count = Math.min(repeated, rowsPerPage - 1);
    }
    count += 1;
  });
  return out;
}

/** The rows or the columns that print, in order, with those that print only because they are repeated first. */
export interface PrintedLines {
  /** Their places in the sheet as it is shown. */
  readonly lines: readonly number[];
  /** Their sizes, px at 100 %. */
  readonly sizes: readonly number[];
  /** The first of them that does not print only because it is repeated. */
  readonly start: number;
  /** Those repeated on the pages after them, `from` up to but not including `to`. */
  readonly titles: { readonly from: number; readonly to: number } | null;
  /** The lines a page starts with. */
  readonly breaks: readonly number[];
}

/** The lines on one page: `from` up to but not including `to`. */
export interface PageRun {
  readonly from: number;
  readonly to: number;
  /** The repeated lines are on the page too. */
  readonly titled: boolean;
  /** How much of a line larger than a page the pages before have shown, px at 100 %. */
  readonly skip: number;
}

const total = (sizes: readonly number[], from: number, to: number): number => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += sizes[i];
  return sum;
};

/** Sums of lengths that were rounded each for itself may be off by this much, px. */
const TOLERANCE = 0.5;

/**
 * Split lines into pages with `room` for them (px at 100 %), and `first` on
 * the first one. A line is never split unless it is larger than a page: it
 * then goes on over as many as it needs, which show nothing else.
 */
export function splitLines(
  { lines, sizes, start, titles, breaks }: PrintedLines,
  room: number,
  first = room,
  keepsBreaks = true,
): PageRun[] {
  const runs: PageRun[] = [];
  const titleSize = titles ? total(sizes, titles.from, titles.to) : 0;
  let nextBreak = 0;
  for (let at = start; at < lines.length && runs.length <= MAX_PRINT_PAGES;) {
    const here = runs.length === 0 ? first : room;
    const titled = titles !== null && at >= titles.to && titleSize < here;
    const left = here - (titled ? titleSize : 0) + TOLERANCE;
    if (sizes[at] > left) {
      runs.push({ from: at, to: at + 1, titled, skip: 0 });
      for (
        let skip = Math.max(1, left - TOLERANCE);
        skip < sizes[at] - TOLERANCE;
        skip += Math.max(1, room)
      ) {
        runs.push({ from: at, to: at + 1, titled: false, skip });
      }
      at += 1;
      continue;
    }
    while (breaks[nextBreak] <= lines[at]) nextBreak += 1;
    let [to, used] = [at, 0];
    while (
      to < lines.length &&
      used + sizes[to] <= left &&
      !(keepsBreaks && to > at && breaks[nextBreak] <= lines[to])
    ) {
      used += sizes[to];
      to += 1;
    }
    runs.push({ from: at, to, titled, skip: 0 });
    at = to;
  }
  return runs;
}

/** What is to be put on pages, px at 100 % but for `title`. */
export interface PrintedSheet {
  rows: PrintedLines;
  cols: PrintedLines;
  /** The row of column letters and the column of row numbers on every page. */
  heads: { width: number; height: number };
  /** The height of the sheet's name above its first page, which keeps its size. */
  title: number;
}

export interface SheetPages {
  /** The scale the cells are drawn at. */
  scale: number;
  rows: PageRun[];
  cols: PageRun[];
}

/**
 * The pages of a sheet by `setup`: its rows and columns split at one scale,
 * the largest whole percent, up to 100, at which they take no more pages than
 * it allows, when it does. A direction with such a limit has no page breaks
 * of its own.
 */
export function sheetPages(
  { rows, cols, heads, title }: PrintedSheet,
  setup: PageSetup,
  inner: { width: number; height: number },
): SheetPages {
  const { across, down } = setup.fit ?? {};
  const at = (percent: number): SheetPages => {
    const scale = percent / 100;
    const [width, height] = [inner.width / scale - heads.width, inner.height / scale - heads.height];
    return {
      scale,
      rows: splitLines(rows, height, height - title / scale, down === undefined),
      cols: splitLines(cols, width, width, across === undefined),
    };
  };
  if (!setup.fit) {
    return at(Math.min(MAX_PRINT_SCALE, Math.max(MIN_PRINT_SCALE, setup.scale ?? 100)));
  }
  const fits = (pages: SheetPages): boolean =>
    pages.cols.length <= (across ?? Infinity) && pages.rows.length <= (down ?? Infinity);
  let [low, high] = [MIN_PRINT_SCALE, 100];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(at(middle))) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return at(low);
}

/** The pages of a sheet in the order they are printed, each by its places among the runs of rows and of columns. */
export function pageOrder(
  rows: number,
  cols: number,
  acrossFirst = false,
): Array<[row: number, col: number]> {
  return Array.from({ length: rows * cols }, (_, i) =>
    acrossFirst ? [Math.floor(i / cols), i % cols] : [i % rows, Math.floor(i / rows)],
  );
}
