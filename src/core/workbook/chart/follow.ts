// SPDX-License-Identifier: MIT
/** Charts and the worksheets they show: ranges that go along with their cells, and data kept when these are gone. */
import { chartData, type ChartCells, type ChartSheet } from './data';
import {
  type ChartSource,
  chartSourceFits,
  type ChartSpec,
  mapSources,
  sourcesOf,
  withKeptData,
} from '../sheet/charts';

type Spanned = { chart?: ChartSpec };

/** A range after `count` rows (or columns) were inserted at `index`, or deleted from it, in its worksheet. */
function shiftSpan(
  from: number,
  to: number,
  action: 'insert' | 'delete',
  index: number,
  count: number,
  limit: number,
): [number, number] {
  if (action === 'insert') {
    return [from >= index ? from + count : from, to >= index ? to + count : to];
  }
  const end = index + count;
  let a = from < index ? from : from >= end ? from - count : index;
  let b = to < index ? to : to >= end ? to - count : index - 1;
  if (b < a) {
    // Every cell was deleted: it keeps one row (column) where they were.
    b = a;
  }
  a = Math.max(0, Math.min(a, limit - 1));
  b = Math.max(a, Math.min(b, limit - 1));
  return [a, b];
}

/**
 * The objects with every chart that shows worksheet `sheetId` following
 * a row or column insert or delete there (`limit`: that axis's length after
 * it). Objects that do not change are kept as they are.
 */
function shiftChartSources<T extends Spanned>(
  objects: readonly T[],
  sheetId: string,
  axis: 'row' | 'col',
  action: 'insert' | 'delete',
  index: number,
  count: number,
  limit: number,
): T[] {
  const [from, to] = axis === 'row' ? (['top', 'bottom'] as const) : (['left', 'right'] as const);
  const shifted = (source: ChartSource): ChartSource => {
    if (source.sheetId !== sheetId) {
      return source;
    }
    const [start, end] = shiftSpan(source[from], source[to], action, index, count, limit);
    return start === source[from] && end === source[to] ? source : { ...source, [from]: start, [to]: end };
  };
  return objects.map((o) => {
    const chart = o.chart && mapSources(o.chart, shifted);
    return chart === o.chart ? o : { ...o, chart };
  });
}

/**
 * After rows or columns of worksheet `changed` were inserted or deleted,
 * move the ranges of every chart (on any of `sheets`) that shows it along
 * with its cells.
 */
export function followCharts(
  sheets: ReadonlyArray<{ objects: readonly Spanned[] }>,
  changed: { id: string; rowCount: number; columnCount: number },
  axis: 'row' | 'col',
  action: 'insert' | 'delete',
  index: number,
  count: number,
): void {
  const limit = axis === 'row' ? changed.rowCount : changed.columnCount;
  for (const sheet of sheets) {
    const next = shiftChartSources(sheet.objects, changed.id, axis, action, index, count, limit);
    if (next.some((o, i) => o !== sheet.objects[i])) {
      sheet.objects = next;
    }
  }
}

/** Whether any of `objects` is a chart showing one of the worksheets `sheetIds`. */
export function showsSheet(objects: readonly Spanned[], sheetIds: readonly string[]): boolean {
  return objects.some((o) => o.chart && sourcesOf(o.chart).some(({ sheetId }) => sheetIds.includes(sheetId)));
}

/**
 * For each other worksheet with a chart that shows one of `sheetIds` (those
 * worksheets are about to be deleted), its objects before and after every
 * such chart keeps the data it shows now instead.
 */
export function embedChartData<T extends Spanned, S extends ChartSheet>(
  sheets: ReadonlyArray<{ id: string; objects: readonly T[] }>,
  sheetIds: readonly string[],
  book: ChartCells<S>,
): Array<{ sheetId: string; before: readonly T[]; after: T[] }> {
  return sheets
    .filter((sheet) => !sheetIds.includes(sheet.id) && showsSheet(sheet.objects, sheetIds))
    .map((sheet) => ({
      sheetId: sheet.id,
      before: sheet.objects,
      after: keepChartData(sheet.objects, sheetIds, book),
    }));
}

function keepChartData<T extends Spanned, S extends ChartSheet>(
  objects: readonly T[],
  sheetIds: readonly string[],
  book: ChartCells<S>,
): T[] {
  return objects.map((o) =>
    o.chart && showsSheet([o], sheetIds)
      ? { ...o, chart: withKeptData(o.chart, chartData(book, o.chart)) }
      : o,
  );
}

/**
 * Worksheet records about to be saved, made ready for their charts: those
 * with cells for each series get the data of these, for releases that do not
 * know such series. A chart whose range is not in one of the worksheets
 * (never expected: deleting a worksheet keeps its charts' data) keeps no data
 * instead, so the file never names a range the reader would reject.
 */
export function settleCharts<S extends ChartSheet>(
  sheets: ReadonlyArray<{
    id: string;
    kind?: string;
    rowCount: number;
    columnCount: number;
    objects?: Spanned[];
  }>,
  book: ChartCells<S>,
): void {
  const byId = new Map(sheets.map((sheet) => [sheet.id, sheet]));
  const isLost = (source: ChartSource): boolean => {
    const target = byId.get(source.sheetId);
    const isGrid = target !== undefined && (target.kind ?? 'grid') === 'grid';
    return !isGrid || !chartSourceFits(source, target.rowCount, target.columnCount);
  };
  for (const sheet of sheets) {
    sheet.objects = sheet.objects?.map((o) => {
      if (o.chart && sourcesOf(o.chart).some(isLost)) {
        return { ...o, chart: withKeptData(o.chart, null) };
      }
      return o.chart?.series ? { ...o, chart: { ...o.chart, data: chartData(book, o.chart)! } } : o;
    });
    if (sheet.objects === undefined) delete sheet.objects;
  }
}
