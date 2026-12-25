// SPDX-License-Identifier: MIT
/**
 * The series of a chart part: the cells each names, what these say, and what
 * the file has stored of them where the app cannot follow; and the one block
 * of cells that holds them all, where there is one.
 */
import { formatCellNumber } from '../../../workbook/cell/number-format';
import type { NumberFormat } from '../../../workbook/cell/style';
import {
  categoryOf,
  cellsShown,
  type ChartCell,
  chartCell,
  chartData,
  isStripHidden,
} from '../../../workbook/chart/data';
import { type Places, placesIn, placesOf, spread } from '../../../workbook/chart/points';
import {
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  hasPlaces,
  MAX_CHART_CATEGORIES,
  MAX_CHART_TEXT,
} from '../../../workbook/sheet/charts';
import { readOperand, type SheetArea, type StoredCells } from '../cell-reader';
import type { Palette } from '../color';
import { readNumberFormat } from '../number-format';
import type { FormulaScope } from '../read/formula';
import { child, childrenOf, numAttr, type XmlNode } from '../xml';
import { innermost, isTable, POINT_PARTS, SIZES } from './layout';
import type { ChartNumbers, ReadingChart } from './numbers';

export interface ChartContext {
  cells: StoredCells;
  scope: FormulaScope;
  palette: Palette;
  isLater: ReadingChart['isLater'];
  /** Whether the chart leaves out the cells in hidden rows and columns. */
  shownOnly?: true;
}

export interface Series {
  node: XmlNode;
  name: string | null;
  nameArea: SheetArea | null;
  categories: string[] | null;
  categoryArea: SheetArea | null;
  values: Array<number | null>;
  valueArea: SheetArea | null;
  /** The number format stored with the values, for those the app has no cells for. */
  format: NumberFormat | null;
  /** In a scatter or bubble chart, where the values are. */
  places: Places;
  /** In a bubble chart, how large the bubbles are, and the cells that say so. */
  sizes: Array<number | null> | null;
  sizeArea: SheetArea | null;
  /** Its cells, or what the file has stored where the app cannot follow them. */
  cells: ChartSeries;
  /** Whether that is so for none of the cells the file names. */
  isFollowed: boolean;
}

/** The categories of the series `node`, or its values, which a series of points has under other names. */
const partIn = (node: XmlNode, name: 'cat' | 'val', type: ChartType): XmlNode | undefined =>
  child(node, hasPlaces(type) ? POINT_PARTS[name] : name);

/** What the series `node` of a plot of `type` has stored of its categories, when these are numbers. */
export function numbersFor(node: XmlNode, type: ChartType): XmlNode | undefined {
  const cat = partIn(node, 'cat', type);
  return child(child(cat, 'numRef'), 'numCache') ?? child(cat, 'numLit');
}

export function readSeries(node: XmlNode, type: ChartType, ctx: ChartContext, numbers: ChartNumbers): Series {
  const tx = child(node, 'tx');
  const nameRef = child(tx, 'strRef');
  const nameArea = areaOf(nameRef, ctx);
  const cat = partIn(node, 'cat', type);
  const catRef = child(cat, 'strRef') ?? child(cat, 'numRef') ?? child(cat, 'multiLvlStrRef');
  const val = partIn(node, 'val', type);
  const valueArea = areaOf(child(val, 'numRef'), ctx);
  const allCategories = areaOf(catRef, ctx);
  const categoryArea = allCategories && innermost(allCategories, valueArea);
  const names = cachedPoints(child(nameRef, 'strCache'));
  const numbered = numbersFor(node, type);
  const labels = cachedPoints(child(catRef, 'strCache') ?? child(cat, 'strLit') ?? numbered);
  const store = child(child(val, 'numRef'), 'numCache') ?? child(val, 'numLit');
  const values = cachedPoints(store);
  const textOf = (cell: ChartCell): string => categoryOf(cell, ctx.cells, {});
  const categoryText = (cell: ChartCell): string => categoryOf(cell, ctx.cells, numbers);
  const categoryCells = categoryArea && cellsOf(categoryArea, 'categories', ctx);
  const shown = {
    name: nameArea
      ? nameFrom(cellsOf(nameArea, 'name', ctx).map(textOf))
      : (child(tx, 'v')?.text ?? (names ? nameFrom(names) : null)),
    categories: categoryCells
      ? categoryCells.map(categoryText)
      : (labels?.map((label) => writtenAs(label ?? '', numbered, numbers, ctx)) ?? null),
    values: valueArea
      ? cellsOf(valueArea, 'values', ctx).map(numberOf)
      : (values?.map((v) => numAttr(v)) ?? []),
  };
  // The app has the numbers themselves in place of cells it cannot follow, and not as they are written.
  const kept = hasPlaces(type) ? { ...shown, categories: labels?.map((n) => n ?? '') ?? null } : shown;
  const xFormat = formatIn(numbered, ctx);
  const size = type === 'bubble' ? child(node, SIZES) : undefined;
  const sizeArea = areaOf(child(size, 'numRef'), ctx);
  // Bubbles whose sizes are all the same number, in no cells, are as those without sizes.
  const listed = numbersAt(size, ctx);
  const sizes = !sizeArea && listed?.every((n) => n === 1) ? null : listed;
  const found = [nameArea, categoryArea, valueArea, sizeArea].map((area) => area && stripOf(area, ctx));
  const refs = [nameRef, catRef, child(val, 'numRef'), child(size, 'numRef')];
  return {
    node,
    nameArea,
    categoryArea,
    ...shown,
    valueArea,
    format: formatIn(store, ctx),
    places: categoryCells
      ? placesIn(categoryCells)
      : labels
        ? { x: placesOf(labels.map((n) => n ?? '')), ...(xFormat ? { xFormat } : {}) }
        : {},
    sizes,
    sizeArea,
    cells: seriesCells({ ...kept, sizes }, found),
    isFollowed:
      !(allCategories && isTable(allCategories)) &&
      refs.every((ref, i) => found[i] !== null || !hasReference(ref)),
  };
}

/** The numbers in the cells that `part` names, or those it has stored; null without any. */
function numbersAt(part: XmlNode | undefined, ctx: ChartContext): Array<number | null> | null {
  const area = areaOf(child(part, 'numRef'), ctx);
  const stored = child(child(part, 'numRef'), 'numCache') ?? child(part, 'numLit');
  return area
    ? cellsOf(area, 'sizes', ctx).map(numberOf)
    : (cachedPoints(stored)?.map((v) => numAttr(v)) ?? null);
}

/** The strip of cells that `part` names, or the numbers it has in place of one the app can follow. */
export function cellsAt(part: XmlNode | undefined, ctx: ChartContext): ChartSource | number[] {
  const area = areaOf(child(part, 'numRef'), ctx);
  return (area && stripOf(area, ctx)) ?? (numbersAt(part, ctx) ?? []).map((v) => v ?? 0);
}

/** The number format in a store of values. */
export const formatIn = (store: XmlNode | undefined, { cells }: ChartContext): NumberFormat | null =>
  readNumberFormat(child(store, 'formatCode')?.text ?? 'General', cells.displayLanguage).format;

/** The stored name `text` of a category: when it is one of the numbers in `store`, as the chart writes these. */
function writtenAs(
  text: string,
  store: XmlNode | undefined,
  { xAxis }: ChartNumbers,
  ctx: ChartContext,
): string {
  const value = store ? numAttr(text) : null;
  const format = xAxis?.format === undefined ? formatIn(store, ctx) : xAxis.format;
  return value === null || !format ? text : formatCellNumber(value, format, ctx.cells.displayLanguage);
}

/** The cells `found` for the name, the categories, the values and the sizes of a series, or what it has in their place. */
function seriesCells(
  { name, categories, values, sizes }: Pick<Series, 'name' | 'categories' | 'values' | 'sizes'>,
  found: ReadonlyArray<ChartSource | null>,
): ChartSeries {
  const [ownName, ownCategories] = [found[0] ?? (name && cut(name)), found[1] ?? categories?.map(cut)];
  const ownSizes = found[3] ?? sizes;
  return {
    ...(ownName ? { name: ownName } : {}),
    ...(ownCategories ? { categories: ownCategories } : {}),
    values: found[2] ?? values,
    ...(ownSizes ? { sizes: ownSizes } : {}),
  };
}

export const cut = (text: string): string => text.slice(0, MAX_CHART_TEXT);

/** The name that the texts of the cells for it make up, or null. */
const nameFrom = (texts: ReadonlyArray<string | null>): string | null =>
  texts.filter(Boolean).join(' ') || null;

/** Whether `ref` names cells that are there: those that were deleted cannot be followed in any app. */
function hasReference(ref: XmlNode | undefined): boolean {
  const formula = child(ref, 'f')?.text ?? '';
  return formula !== '' && !formula.includes('#REF!');
}

/** The cells of `area` that its worksheet has, when they are a part of one row or column. */
function stripOf(area: SheetArea, ctx: ChartContext): ChartSource | null {
  const sheet = ctx.cells.sheetByName(area.sheet);
  if (!sheet || isTable(area) || area.top >= sheet.rowCount || area.left >= sheet.columnCount) {
    return null;
  }
  return {
    sheetId: sheet.id,
    top: area.top,
    left: area.left,
    bottom: Math.min(area.bottom, sheet.rowCount - 1),
    right: Math.min(area.right, sheet.columnCount - 1),
  };
}

type SeriesPart = keyof ChartSeries;

function areaOf(ref: XmlNode | undefined, ctx: ChartContext): SheetArea | null {
  const operand = readOperand(child(ref, 'f')?.text, ctx.scope);
  return operand && 'area' in operand ? operand.area : null;
}

/** Most points of one series that are looked at: those the app shows. */
const MAX_POINTS = MAX_CHART_CATEGORIES;

/** The cached points in order, a missing one null; null without a cache. */
export function cachedPoints(cache: XmlNode | undefined): Array<string | null> | null {
  if (!cache) {
    return null;
  }
  const count = Math.min(MAX_POINTS, numAttr(child(cache, 'ptCount')?.attrs.val) ?? 0);
  const points = new Array<string | null>(count).fill(null);
  for (const pt of childrenOf(cache, 'pt')) {
    const index = numAttr(pt.attrs.idx);
    if (index !== null && index >= 0 && index < count) {
      points[index] = child(pt, 'v')?.text ?? null;
    }
  }
  return points;
}

/** The cells of an area that a chart has as the names or values of a series, at most {@link MAX_POINTS}. */
function cellsOf(area: SheetArea, part: SeriesPart, ctx: ChartContext): ChartCell[] {
  const { cells, shownOnly } = ctx;
  const sheet = cells.sheetByName(area.sheet);
  const strip = shownOnly && part !== 'name' ? stripOf(area, ctx) : null;
  if (strip) {
    return part === 'values' && isStripHidden(cells, strip, ctx)
      ? []
      : cellsShown(cells, strip, ctx).map(([row, col]) => chartCell(cells, sheet, row, col));
  }
  const out: ChartCell[] = [];
  for (let r = area.top; sheet && r <= Math.min(area.bottom, sheet.rowCount - 1); r++) {
    for (let c = area.left; c <= Math.min(area.right, sheet.columnCount - 1); c++) {
      if (out.length >= MAX_POINTS) {
        return out;
      }
      out.push(chartCell(cells, sheet, r, c));
    }
  }
  return out;
}

const numberOf = ({ value }: ChartCell): number | null => (value.type === 'number' ? value.value : null);

export function dataOf(series: readonly Series[], type: ChartType): ChartData {
  const count = Math.max(0, ...series.map((s) => Math.max(s.values.length, s.categories?.length ?? 0)));
  const first = series.find((s) => s.categories !== null);
  const names = first?.categories;
  const placed = ({ places }: Series): Places =>
    spread(places.x ? places : (first?.places ?? { x: placesOf(new Array<string>(count).fill('')) }), count);
  return {
    categories: Array.from({ length: count }, (_, i) => cut(names?.[i] ?? String(i + 1))),
    series: series.map((s) => ({
      name: s.name === null ? null : cut(s.name),
      values: Array.from({ length: count }, (_, i) => s.values[i] ?? null),
      ...(s.format ? { format: s.format } : {}),
      ...(hasPlaces(type) ? placed(s) : {}),
      ...(s.sizes ? { sizes: Array.from({ length: count }, (_, i) => s.sizes![i] ?? null) } : {}),
    })),
  };
}

/** The one block of cells holding every series, when the app reads the same data from it. */
export function blockOf(
  series: readonly Series[],
  type: ChartType,
  ctx: ChartContext,
  { xAxis }: ChartNumbers,
): Pick<ChartSpec, 'source' | 'seriesInRows'> | null {
  const data = dataOf(series, type);
  const areas = series
    .flatMap((s) => [s.nameArea, s.categoryArea, s.valueArea, s.sizeArea])
    .filter((a) => a !== null);
  const values = series.map((s) => s.valueArea);
  const sheet = areas.length > 0 ? ctx.cells.sheetByName(areas[0].sheet) : null;
  if (!sheet || values.includes(null) || areas.some((a) => a.sheet !== areas[0].sheet)) {
    return null;
  }
  const source: ChartSource = {
    sheetId: sheet.id,
    top: Math.min(...areas.map((a) => a.top)),
    left: Math.min(...areas.map((a) => a.left)),
    bottom: Math.min(Math.max(...areas.map((a) => a.bottom)), sheet.rowCount - 1),
    right: Math.min(Math.max(...areas.map((a) => a.right)), sheet.columnCount - 1),
  };
  if (source.bottom < source.top || source.right < source.left) {
    return null;
  }
  const inRows = values.every((a) => a!.top === a!.bottom) && values.some((a) => a!.left !== a!.right);
  for (const seriesInRows of inRows ? [true, false] : [false, true]) {
    const candidate = { source, ...(seriesInRows ? { seriesInRows: true as const } : {}) };
    const { shownOnly } = ctx;
    const as = hasPlaces(type) ? type : 'bar';
    const read = chartData(ctx.cells, { type: as, ...candidate, xAxis, shownOnly });
    if (read && sameData(read, data, series)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Whether the app reads the file's data from a block. Category names count
 * only when the file has them, and the name of a series that is in no cell
 * not when it is the only one: it shows as the title. A file whose cells are
 * all hidden has no points, where the app has empty ones.
 */
function sameData(read: ChartData, data: ChartData, series: readonly Series[]): boolean {
  const named = series.some((s) => s.categories !== null);
  const isTitle = series.length === 1 && series[0].nameArea === null;
  return (
    (read.categories.length === data.categories.length || data.categories.length === 0) &&
    read.series.length === data.series.length &&
    (!named || read.categories.every((c, i) => c === data.categories[i])) &&
    read.series.every(
      (s, i) =>
        (isTitle || (s.name ?? '') === (data.series[i].name ?? '')) &&
        s.values.every((v, j) => v === (data.series[i].values[j] ?? null)) &&
        (s.x ?? []).every((v, j) => v === data.series[i].x?.[j]) &&
        (s.sizes ?? []).every((v, j) => v === (data.series[i].sizes?.[j] ?? null)),
    )
  );
}
