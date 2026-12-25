// SPDX-License-Identifier: MIT
/**
 * The categories and values a chart shows now, read from the cells it names
 * (`src/core/workbook/sheet/charts.ts`), and the same as rows of text.
 *
 * Which cells are names and which are values is read from one range itself
 * (see {@link headingsOf}): the first row holds the series names when any of
 * its cells is text or a date, and the first column the category names
 * likewise. Names are written as their cells show them.
 */
import type { FormulaValue } from '../../formula';
import { formatCellValue, showsDates } from '../cell/number-format';
import type { NumberFormat } from '../cell/style';
import type { DisplayLanguageId } from '../display-language';
import {
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  hasPlaces,
  isSource,
  MAX_CHART_CATEGORIES,
  MAX_CHART_SERIES,
  MAX_CHART_TEXT,
} from '../sheet/charts';
import type { ErrorNumbers } from './analysis';
import { type Places, placesIn, placesOf, pointRows, spread, withPlaces } from './points';

/** A worksheet, as far as a chart looks at it: how its cells are to be written. */
export interface ChartSheet {
  getStyle(row: number, col: number): { numberFormat?: NumberFormat } | null;
}

/** What a chart reads its cells through (a `Workbook`). */
export interface ChartCells<S extends ChartSheet> {
  readonly displayLanguage: DisplayLanguageId;
  sheetById(id: string): S | null;
  evaluateInSheet(sheet: S, row: number, col: number): FormulaValue;
  /** Whether a row or column is hidden, by hand or by the filter of its worksheet. */
  isLineHidden(sheet: S, axis: 'row' | 'col', line: number): boolean;
}

/** One cell of a chart: its value, and how it is written. */
export interface ChartCell {
  value: FormulaValue;
  format?: NumberFormat;
}

export const chartCell = <S extends ChartSheet>(
  book: ChartCells<S>,
  sheet: S | null,
  row: number,
  col: number,
): ChartCell =>
  sheet
    ? { value: book.evaluateInSheet(sheet, row, col), format: sheet.getStyle(row, col)?.numberFormat }
    : { value: { type: 'empty' } };

type Shown = Pick<ChartSpec, 'shownOnly'>;
type SheetAxis = 'row' | 'col';

/** The first rows or columns `from` to `to` that a chart shows, as many as it can. */
function linesShown<S extends ChartSheet>(
  book: ChartCells<S>,
  sheet: S,
  axis: SheetAxis,
  [from, to]: readonly [from: number, to: number],
  { shownOnly }: Shown,
): number[] {
  const lines: number[] = [];
  for (let line = from; line <= to && lines.length < MAX_CHART_CATEGORIES; line++) {
    if (!shownOnly || !book.isLineHidden(sheet, axis, line)) lines.push(line);
  }
  return lines;
}

/** A strip of cells in one row or column: the axis it runs along, its lines there, and the line it is in. */
const runOf = ({
  top,
  left,
  bottom,
  right,
}: ChartSource): { axis: SheetAxis; along: [number, number]; at: number } =>
  bottom > top
    ? { axis: 'row', along: [top, bottom], at: left }
    : { axis: 'col', along: [left, right], at: top };

/**
 * The cells of the strip `source` that a chart shows, as many as it can. The
 * names of a series and of the categories count also where they are in a
 * hidden line themselves ({@link isStripHidden}). Strips in the same lines
 * are looked at once when they are given the same `known`.
 */
export function cellsShown<S extends ChartSheet>(
  book: ChartCells<S>,
  source: ChartSource,
  spec: Shown,
  known = new Map<string, readonly number[]>(),
): Array<[row: number, col: number]> {
  const sheet = book.sheetById(source.sheetId);
  if (!sheet) {
    return [];
  }
  const { axis, along, at } = runOf(source);
  const key = JSON.stringify([source.sheetId, axis, along, spec.shownOnly]);
  const lines = known.get(key) ?? linesShown(book, sheet, axis, along, spec);
  known.set(key, lines);
  return lines.map((line) => (axis === 'row' ? [line, at] : [at, line]));
}

/** Whether the values in the strip `source` are in a column or row that a chart leaves out. */
export function isStripHidden<S extends ChartSheet>(
  book: ChartCells<S>,
  source: ChartSource,
  { shownOnly }: Shown,
): boolean {
  const sheet = book.sheetById(source.sheetId);
  const { axis, at } = runOf(source);
  return shownOnly === true && sheet !== null && book.isLineHidden(sheet, axis === 'row' ? 'col' : 'row', at);
}

const isText = ({ value }: ChartCell): boolean => value.type === 'string' && value.value.trim() !== '';
const isDate = ({ value, format }: ChartCell): boolean => value.type === 'number' && showsDates(format);

/** Which of the cells of a block are names. */
export interface ChartHeadings {
  /** Whether the first row has the names of the series. */
  names: boolean;
  /** Whether the first column has those of the categories. */
  categories: boolean;
}

/**
 * The headings in a block of `rows` × `cols` cells whose series run down the
 * columns: the first row when any of its cells is text, or a date over what
 * is none, and the first column likewise, or when the corner above it is
 * empty. For points, the first column says where they are, whatever it has.
 */
export function headingsOf(
  at: (row: number, col: number) => ChartCell,
  rows: number,
  cols: number,
  type: ChartType,
): ChartHeadings {
  const rowCount = Math.min(rows, MAX_CHART_CATEGORIES + 1);
  const colCount = Math.min(cols, MAX_CHART_SERIES + 1);
  let names = false;
  for (let c = 0; c < colCount && rows > 1 && !names; c++) {
    names = (c > 0 || cols === 1) && (isText(at(0, c)) || (isDate(at(0, c)) && !isDate(at(1, c))));
  }
  let categories = hasPlaces(type) && cols > 1;
  for (let r = names ? 1 : 0; r < rowCount && cols > 1 && !categories; r++) {
    categories = isText(at(r, 0)) || (isDate(at(r, 0)) && !isDate(at(r, 1)));
  }
  // An empty corner above text names is a label too.
  return { names, categories: categories || (names && cols > 1 && at(0, 0).value.type === 'empty') };
}

/**
 * The categories and series a chart shows now: the values of its cells, or
 * its kept `data`. Null when its worksheet is gone.
 */
export function chartData<S extends ChartSheet>(book: ChartCells<S>, spec: ChartSpec): ChartData | null {
  const data = spec.series
    ? seriesData(book, spec, spec.series)
    : !spec.data
      ? blockData(book, spec)
      : hasPlaces(spec.type)
        ? withPlaces(spec.data)
        : spec.data;
  if (!data || !spec.errors?.some((all) => all?.some(({ kind }) => kind === 'own'))) {
    return data;
  }
  const series = data.series.map((own, i) => {
    const off = spec.errors?.[i]?.map(({ kind, plus, minus }): ErrorNumbers | undefined =>
      kind === 'own' ? { plus: numbersIn(book, spec, plus), minus: numbersIn(book, spec, minus) } : undefined,
    );
    return off ? { ...own, off } : own;
  });
  return { ...data, series };
}

/** The numbers in the strip `own`, or those there are in place of one. */
const numbersIn = <S extends ChartSheet>(
  book: ChartCells<S>,
  spec: ChartSpec,
  own: ChartSource | ReadonlyArray<number | null> = [],
): ReadonlyArray<number | null> =>
  isSource(own)
    ? cellsShown(book, own, spec).map(([row, col]) =>
        numberOf(chartCell(book, book.sheetById(own.sheetId), row, col)),
      )
    : own;

/** What a chart of one range shows. */
function blockData<S extends ChartSheet>(book: ChartCells<S>, spec: ChartSpec): ChartData | null {
  const source = spec.source;
  const sheet = source ? book.sheetById(source.sheetId) : null;
  if (!source || !sheet) {
    return null;
  }
  // Series run down the columns: read [series][point] either way.
  const inRows = spec.seriesInRows === true;
  const rows = inRows ? source.right - source.left + 1 : source.bottom - source.top + 1;
  const cols = inRows ? source.bottom - source.top + 1 : source.right - source.left + 1;
  const at = (r: number, c: number): ChartCell =>
    inRows
      ? chartCell(book, sheet, source.top + c, source.left + r)
      : chartCell(book, sheet, source.top + r, source.left + c);
  const headings = headingsOf(at, rows, cols, spec.type);
  const first = headings.names ? 1 : 0;
  const [start, from] = inRows ? [source.left, source.top] : [source.top, source.left];
  const lines = linesShown(book, sheet, inRows ? 'col' : 'row', [start + first, start + rows - 1], spec);
  const points = lines.map((line) => line - start);
  const down = (c: number): ChartCell[] => points.map((r) => at(r, c));
  const places = hasPlaces(spec.type) ? placesIn(headings.categories ? down(0) : points.map(noCell)) : {};
  const series: ChartData['series'] = [];
  // Beside the values of bubbles is how large they are.
  const each = spec.type === 'bubble' ? 2 : 1;
  for (let c = headings.categories ? 1 : 0; c < cols && series.length < MAX_CHART_SERIES; c += each) {
    const name = headings.names ? nameOf(at(0, c), book) : null;
    const isGone = spec.shownOnly === true && book.isLineHidden(sheet, inRows ? 'row' : 'col', from + c);
    const sizes = each > 1 && c + 1 < cols ? { sizes: down(c + 1).map(numberOf) } : {};
    series.push({
      name,
      ...(isGone ? hiddenValues(points.length) : valuesOf(down(c))),
      ...places,
      ...sizes,
    });
  }
  return {
    categories: headings.categories
      ? down(0).map((cell) => categoryOf(cell, book, spec))
      : points.map((_, i) => String(i + 1)),
    series,
    ...(headings.categories ? daysIn(down(0), spec) : {}),
  };
}

/** The days in `cells`, for a chart whose lower axis is one of days. */
function daysIn(cells: readonly ChartCell[], { xAxis }: ChartSpec): Pick<ChartData, 'dates' | 'dateFormat'> {
  const dates = xAxis?.dates ? cells.map(numberOf) : [];
  const first = dates.findIndex((day) => day !== null);
  const own = xAxis?.format === undefined ? cells[first]?.format : (xAxis.format ?? undefined);
  return first < 0 ? {} : { dates, ...(own ? { dateFormat: own } : {}) };
}

const noCell = (): ChartCell => ({ value: { type: 'empty' } });

const hiddenValues = (count: number): Pick<ChartData['series'][number], 'values' | 'isHidden'> => ({
  values: new Array<number | null>(count).fill(null),
  isHidden: true,
});

/** What `cell` says, as it shows it. */
const nameOf = ({ value, format }: ChartCell, book: { displayLanguage: DisplayLanguageId }): string =>
  formatCellValue(value, format, book.displayLanguage).slice(0, MAX_CHART_TEXT);

/** The name of a category: a number or a date as the axis writes them, when that has a format of its own. */
export function categoryOf(
  cell: ChartCell,
  book: { displayLanguage: DisplayLanguageId },
  { xAxis }: Pick<ChartSpec, 'xAxis'>,
): string {
  const isOwn = xAxis?.format !== undefined && cell.value.type === 'number';
  return nameOf(isOwn ? { value: cell.value, format: xAxis.format ?? undefined } : cell, book);
}

const numberOf = ({ value }: ChartCell): number | null =>
  value.type === 'number' && Number.isFinite(value.value) ? value.value : null;

/** The values of a series in `cells`, and how the first of them is written. */
function valuesOf(cells: readonly ChartCell[]): Pick<ChartData['series'][number], 'values' | 'format'> {
  const format = cells.find((cell) => numberOf(cell) !== null)?.format;
  return { values: cells.map(numberOf), ...(format ? { format } : {}) };
}

/**
 * What the series `all`, with cells of their own, show: as many categories as
 * the longest has values, named by the first that has names. In a pie only
 * the first series counts. In a scatter or bubble chart each has places of
 * its own, or those of the first.
 */
function seriesData<S extends ChartSheet>(
  book: ChartCells<S>,
  spec: ChartSpec,
  all: readonly ChartSeries[],
): ChartData {
  const known = new Map<string, readonly number[]>();
  const cellsOf = (own: ChartSource, shown: Shown = spec): ChartCell[] => {
    const sheet = book.sheetById(own.sheetId);
    return cellsShown(book, own, shown, known).map(([row, col]) => chartCell(book, sheet, row, col));
  };
  const named = (own: ChartSource): string =>
    cellsOf(own, {})
      .map((cell) => nameOf(cell, book))
      .filter(Boolean)
      .join(' ')
      .slice(0, MAX_CHART_TEXT);
  type Values = Pick<ChartData['series'][number], 'values' | 'format' | 'isHidden'>;
  const valuesFrom = (own: ChartSource): Values =>
    isStripHidden(book, own, spec) ? hiddenValues(0) : valuesOf(cellsOf(own));
  const isPlaced = hasPlaces(spec.type);
  const placesFrom = (own: ChartSeries['categories']): Places =>
    isSource(own) ? placesIn(cellsOf(own)) : own ? { x: placesOf(own) } : {};
  const read = all.map(({ name, categories, values, sizes }) => ({
    places: isPlaced ? placesFrom(categories) : {},
    name: isSource(name) ? named(name) : name,
    categories: isSource(categories)
      ? cellsOf(categories).map((cell) => categoryOf(cell, book, spec))
      : categories,
    ...(isSource(values) ? valuesFrom(values) : ({ values } as Values)),
    sizes: isSource(sizes) ? cellsOf(sizes).map(numberOf) : sizes,
  }));
  const shown = read.slice(0, spec.type === 'pie' ? 1 : read.length);
  const count = Math.max(0, ...shown.map((s) => Math.max(s.values.length, s.categories?.length ?? 0)));
  const first = read.find((s) => s.categories !== undefined);
  const names = first?.categories;
  const nameCells = all.find(({ categories }) => categories !== undefined)?.categories;
  const { dates, dateFormat } =
    isSource(nameCells) && spec.xAxis?.dates ? daysIn(cellsOf(nameCells), spec) : {};
  const filled = (own: ReadonlyArray<number | null>): Array<number | null> =>
    Array.from({ length: count }, (_, i) => own[i] ?? null);
  const placed = ({ places }: (typeof read)[number]): Places =>
    isPlaced
      ? spread(places.x ? places : (first?.places ?? placesIn(Array.from({ length: count }, noCell))), count)
      : {};
  return {
    categories: Array.from({ length: count }, (_, i) => names?.[i] ?? String(i + 1)),
    series: read.map((own) => ({
      name: own.name || null,
      values: filled(own.values),
      ...(own.format ? { format: own.format } : {}),
      ...(own.isHidden ? { isHidden: true as const } : {}),
      ...placed(own),
      ...(own.sizes && spec.type === 'bubble' ? { sizes: filled(own.sizes) } : {}),
    })),
    ...(dates ? { dates: filled(dates) } : {}),
    ...(dateFormat ? { dateFormat } : {}),
  };
}

/**
 * The data that a chart of `type` keeps, as rows of text: series names across
 * the first row (an unnamed series as `seriesName(n)`), category names, or
 * the places of points, down the first column, and each value (empty: none),
 * in a bubble chart with its size in the next column. The shape {@link chartData} reads back as the same data, and
 * {@link chartDataFromRows} too.
 */
export function chartDataToRows(
  data: ChartData,
  type: ChartType,
  seriesName: (n: number) => string,
): string[][] {
  const written = (value: number | null): string => (value === null ? '' : String(value));
  const isBubble = type === 'bubble';
  return [
    ['', ...data.series.flatMap((s, i) => [s.name ?? seriesName(i + 1), ...(isBubble ? [''] : [])])],
    ...(hasPlaces(type)
      ? pointRows(data, isBubble).map((row) => row.map(written))
      : data.categories.map((category, r) => [category, ...data.series.map((s) => written(s.values[r]))])),
  ];
}

/** Rows as {@link chartDataToRows} writes them for a chart of `type` (typed or pasted) as its data, within the limits. */
export function chartDataFromRows(rows: readonly (readonly string[])[], type: ChartType = 'bar'): ChartData {
  const header = rows[0] ?? [];
  const body = rows.slice(1, MAX_CHART_CATEGORIES + 1);
  const each = type === 'bubble' ? 2 : 1;
  const columns = Math.max(header.length, ...body.map((row) => row.length)) - 1;
  const width = Math.min(Math.ceil(columns / each), MAX_CHART_SERIES);
  const cut = (text: string | undefined): string => (text ?? '').slice(0, MAX_CHART_TEXT);
  const numbers = (col: number): Array<number | null> =>
    body.map((row) => {
      const text = (row[col] ?? '').trim();
      const value = Number(text);
      return text !== '' && Number.isFinite(value) ? value : null;
    });
  return {
    categories: body.map((row) => cut(row[0])),
    series: Array.from({ length: Math.max(0, width) }, (_, i) => ({
      name: cut(header[i * each + 1]) || null,
      values: numbers(i * each + 1),
      ...(each > 1 ? { sizes: numbers(i * each + 2) } : {}),
    })),
  };
}

/**
 * The block of filled cells around (`row`, `col`), for a chart inserted
 * from a single selected cell: grown one row or column at a time while
 * the next one holds anything, up to the chart limits.
 */
export function dataRegionAround(
  filled: (row: number, col: number) => boolean,
  row: number,
  col: number,
  rows: number,
  cols: number,
): { top: number; left: number; bottom: number; right: number } {
  let top = row;
  let left = col;
  let bottom = row;
  let right = col;
  const rowHas = (r: number): boolean => {
    for (let c = left; c <= right; c++) if (filled(r, c)) return true;
    return false;
  };
  const colHas = (c: number): boolean => {
    for (let r = top; r <= bottom; r++) if (filled(r, c)) return true;
    return false;
  };
  for (let grew = true; grew;) {
    const tall = bottom - top < MAX_CHART_CATEGORIES;
    const wide = right - left < MAX_CHART_SERIES;
    const up = top > 0 && tall && rowHas(top - 1);
    const down = bottom < rows - 1 && tall && rowHas(bottom + 1);
    const back = left > 0 && wide && colHas(left - 1);
    const on = right < cols - 1 && wide && colHas(right + 1);
    top -= up ? 1 : 0;
    bottom += down ? 1 : 0;
    left -= back ? 1 : 0;
    right += on ? 1 : 0;
    grew = up || down || back || on;
  }
  return { top, left, bottom, right };
}
