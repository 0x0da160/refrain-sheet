// SPDX-License-Identifier: MIT
/**
 * How the pages of a worksheet are made when it is printed: the paper and its
 * margins, the scale, the rows and columns repeated on every page, the places
 * a page has to end, and the texts above and below the cells.
 *
 * A setting that is left out is the usual one of `.xlsx` files: no gridlines,
 * the cells at their own size, margins of 0.7 and 0.75 inches. A worksheet
 * without any `PageSetup` (`null`) is printed as the print panel was last set
 * in this browser instead. Saved in the worksheet's optional `.rsf` key
 * `pageSetup`, and its rows and columns move with inserted, deleted and moved
 * ones.
 */
import { movedAxisIndex } from '../formula';
import type { HiddenSpan } from './hidden-lines';
import { type PagePicture, tidyPagePictures } from './page-pictures';
import { clampRowHeight } from './row-heights';
import { movePrintArea, shiftPrintAreaForDelete, shiftPrintAreaForInsert } from './print-area';

/** Paper in millimetres, portrait. The B sizes are those of JIS, which Japanese printers call so. */
export const PAPER_MM = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  A6: [105, 148],
  B4: [257, 364],
  B5: [182, 257],
  B6: [128, 182],
  Postcard: [100, 148],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
  Tabloid: [279.4, 431.8],
  Executive: [184.15, 266.7],
  Statement: [139.7, 215.9],
} as const satisfies Record<string, readonly [width: number, height: number]>;

export type PaperSize = keyof typeof PAPER_MM;
export const PAPER_SIZES = Object.keys(PAPER_MM) as readonly PaperSize[];

export const MIN_PRINT_SCALE = 10;
export const MAX_PRINT_SCALE = 400;
export const MAX_ROWS_PER_PAGE = 10_000;
/** The most pages a worksheet may be fitted to in one direction. */
export const MAX_FIT_PAGES = 32_767;
/** The most characters of a text above or below the cells, its codes included, as in `.xlsx` files. */
export const MAX_PAGE_TEXT = 255;
export const MAX_FIRST_PAGE = 32_767;
/** The widest margin, in millimetres. */
export const MAX_MARGIN = 500;

/** The margins of a page, and how far from its edges the texts above and below the cells stand. */
export type PageSide = 'top' | 'bottom' | 'left' | 'right' | 'header' | 'footer';

/** The margins of `.xlsx` files that say none, in millimetres. */
export const USUAL_MARGINS: Readonly<Record<PageSide, number>> = {
  top: 19.05,
  bottom: 19.05,
  left: 17.78,
  right: 17.78,
  header: 7.62,
  footer: 7.62,
};
const SIDES = Object.keys(USUAL_MARGINS) as readonly PageSide[];

/** The texts above and below the cells, with the codes of `page-text.ts`. */
export interface PageTexts {
  readonly header: string;
  readonly footer: string;
}

export interface PageSetup {
  /** Left out: the paper the print panel was last set to. */
  readonly paper?: PaperSize;
  readonly landscape?: true;
  /** Percent; not with `fit`. */
  readonly scale?: number;
  /** The cells shrink to this many pages; a direction that is left out takes as many as it needs. */
  readonly fit?: { readonly across?: number; readonly down?: number };
  /** In millimetres; a side that is left out has its usual margin. */
  readonly margins?: Readonly<Partial<Record<PageSide, number>>>;
  readonly gridlines?: true;
  /** Row numbers and column letters. */
  readonly headings?: true;
  readonly centerAcross?: true;
  readonly centerDown?: true;
  /** Pages follow each other to the right first, then down. */
  readonly acrossFirst?: true;
  /** Rows and columns repeated on every page after the one they are on. */
  readonly titleRows?: HiddenSpan;
  readonly titleCols?: HiddenSpan;
  /** Rows and columns a page starts with, in order. */
  readonly rowBreaks?: readonly number[];
  readonly colBreaks?: readonly number[];
  /** The most rows on a page, those repeated on it included. */
  readonly rowsPerPage?: number;
  readonly header?: string;
  readonly footer?: string;
  /** What the first page and the even ones have instead. */
  readonly first?: PageTexts;
  readonly even?: PageTexts;
  /** The pictures the texts have, one at most in each of their parts. */
  readonly pictures?: readonly PagePicture[];
  /** The texts keep their size whatever the scale is, or their distance from the sides whatever the margins are. */
  readonly textsKeepSize?: true;
  readonly textsKeepPlace?: true;
  /** The number of the first page, when it does not go on counting. */
  readonly firstPage?: number;
  /**
   * Cells print as tight as they are in the `.xlsx` file the worksheet came
   * from, so that as many go on a page: this is the height (px) of the rows
   * that have none of their own, and columns have less room beside their text.
   */
  readonly rowHeight?: number;
}

const within = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const whole = (value: number, low: number, high: number): number => Math.round(within(value, low, high));

/** A length in millimetres as it is kept, to a hundredth of one. */
const millimetres = (value: number): number => Math.round(within(value, 0, MAX_MARGIN) * 100) / 100;

export const marginOf = ({ margins }: PageSetup, side: PageSide): number =>
  margins?.[side] ?? USUAL_MARGINS[side];

function tidyMargins(margins: PageSetup['margins']): PageSetup['margins'] {
  const own = SIDES.flatMap((side): Array<[PageSide, number]> => {
    const value = margins?.[side];
    const kept = value === undefined ? USUAL_MARGINS[side] : millimetres(value);
    return kept === USUAL_MARGINS[side] ? [] : [[side, kept]];
  });
  return own.length > 0 ? Object.fromEntries(own) : undefined;
}

const tidyBreaks = (breaks: readonly number[] | undefined, size: number): readonly number[] | undefined => {
  const own = [...new Set(breaks)].filter((line) => line > 0 && line < size).sort((a, b) => a - b);
  return own.length > 0 ? own : undefined;
};

const tidyTitles = (span: HiddenSpan | undefined, size: number): HiddenSpan | undefined =>
  span && span.from <= span.to && span.from < size
    ? { from: span.from, to: Math.min(span.to, size - 1) }
    : undefined;

const pageText = (text: string | undefined): string => (text ?? '').slice(0, MAX_PAGE_TEXT);

const texts = (own: PageTexts | undefined): PageTexts | undefined =>
  own && { header: pageText(own.header), footer: pageText(own.footer) };

/**
 * `setup` with every number in range, nothing said that goes without saying,
 * and its settings in one order, so that two alike are written alike. `rows`
 * and `cols` are the size of the worksheet.
 */
export function tidyPageSetup(setup: PageSetup, rows = Infinity, cols = Infinity): PageSetup {
  const { fit, scale, rowsPerPage, firstPage } = setup;
  const pages = (count: number | undefined): number | undefined =>
    count === undefined || count < 1 ? undefined : whole(count, 1, MAX_FIT_PAGES);
  const across = pages(fit?.across);
  const down = pages(fit?.down);
  const percent = fit || scale === undefined ? 100 : whole(scale, MIN_PRINT_SCALE, MAX_PRINT_SCALE);
  const all: PageSetup = {
    paper: setup.paper,
    landscape: setup.landscape || undefined,
    scale: percent === 100 ? undefined : percent,
    fit: fit && { ...(across && { across }), ...(down && { down }) },
    margins: tidyMargins(setup.margins),
    gridlines: setup.gridlines || undefined,
    headings: setup.headings || undefined,
    centerAcross: setup.centerAcross || undefined,
    centerDown: setup.centerDown || undefined,
    acrossFirst: setup.acrossFirst || undefined,
    titleRows: tidyTitles(setup.titleRows, rows),
    titleCols: tidyTitles(setup.titleCols, cols),
    rowBreaks: tidyBreaks(setup.rowBreaks, rows),
    colBreaks: tidyBreaks(setup.colBreaks, cols),
    rowsPerPage: rowsPerPage ? whole(rowsPerPage, 1, MAX_ROWS_PER_PAGE) : undefined,
    header: pageText(setup.header) || undefined,
    footer: pageText(setup.footer) || undefined,
    first: texts(setup.first),
    even: texts(setup.even),
    textsKeepSize: setup.textsKeepSize || undefined,
    textsKeepPlace: setup.textsKeepPlace || undefined,
    firstPage: firstPage === undefined ? undefined : whole(firstPage, 0, MAX_FIRST_PAGE),
    rowHeight: setup.rowHeight === undefined ? undefined : clampRowHeight(setup.rowHeight),
  };
  const said = { ...all, pictures: tidyPagePictures({ ...all, pictures: setup.pictures }) };
  return Object.fromEntries(Object.entries(said).filter(([, value]) => value !== undefined));
}

export const pageSetupsEqual = (a: PageSetup | null, b: PageSetup | null): boolean =>
  a === b ||
  (a !== null && b !== null && JSON.stringify(tidyPageSetup(a)) === JSON.stringify(tidyPageSetup(b)));

/** `setup` with its rows or columns put where `span` and `line` say; `null` for what is gone. */
function moved(
  setup: PageSetup | null,
  axis: 'row' | 'col',
  span: (own: HiddenSpan) => HiddenSpan | null,
  line: (own: number) => number,
): PageSetup | null {
  const [titles, breaks] =
    axis === 'row' ? (['titleRows', 'rowBreaks'] as const) : (['titleCols', 'colBreaks'] as const);
  const own = setup?.[titles];
  const ends = setup?.[breaks];
  if (!setup || (!own && !ends)) {
    return setup;
  }
  const now = { ...setup, [titles]: (own && span(own)) ?? undefined, [breaks]: ends?.map(line) };
  const next = tidyPageSetup(now);
  return pageSetupsEqual(setup, next) ? setup : next;
}

/** A span as an area of rows, which the print area's own arithmetic moves. */
const asRows = ({ from, to }: HiddenSpan) => ({ top: from, bottom: to, left: 0, right: 0 });
const spanOf = (area: ReturnType<typeof asRows> | null): HiddenSpan | null =>
  area && { from: area.top, to: area.bottom };

/** After `count` rows or columns were inserted at `index`; a break goes with the row or column after it. */
export const shiftPageSetupForInsert = (
  setup: PageSetup | null,
  axis: 'row' | 'col',
  index: number,
  count: number,
): PageSetup | null =>
  moved(
    setup,
    axis,
    (span) => spanOf(shiftPrintAreaForInsert(asRows(span), 'row', index, count)),
    (line) => (line >= index ? line + count : line),
  );

/** After `count` rows or columns from `index` were deleted; a break among them stays where they were. */
export const shiftPageSetupForDelete = (
  setup: PageSetup | null,
  axis: 'row' | 'col',
  index: number,
  count: number,
): PageSetup | null =>
  moved(
    setup,
    axis,
    (span) => spanOf(shiftPrintAreaForDelete(asRows(span), 'row', index, count)),
    (line) => (line < index ? line : Math.max(index, line - count)),
  );

/** After moving `count` rows or columns from `from` to the boundary `to`. */
export const movePageSetup = (
  setup: PageSetup | null,
  axis: 'row' | 'col',
  from: number,
  count: number,
  to: number,
): PageSetup | null =>
  moved(
    setup,
    axis,
    (span) => spanOf(movePrintArea(asRows(span), 'row', from, count, to)),
    (line) => movedAxisIndex(line, from, count, to),
  );
