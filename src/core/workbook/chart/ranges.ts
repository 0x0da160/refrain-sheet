// SPDX-License-Identifier: MIT
/**
 * The ranges a chart shows as one line of text, such as `A1:A9,C1:C9`: ranges
 * next to each other in thought, whose cells the chart reads as if they were
 * one block. One range is the chart's `source`; more of them are `series` with
 * cells of their own.
 */
import { quoteSheetName } from '../../formula';
import { chartCell, type ChartCells, type ChartSheet, headingsOf } from './data';
import {
  chartRangeLabel,
  type ChartSeries,
  type ChartSource,
  chartSourceFits,
  type ChartSpec,
  type ChartType,
  isSource,
  MAX_CHART_SERIES,
  parseChartRange,
  sourcesOf,
} from '../sheet/charts';

/** A worksheet whose cells a chart may show. */
interface RangeSheet {
  readonly id: string;
  readonly name: string;
  readonly rowCount: number;
  readonly columnCount: number;
}

/** `text` at each comma that is in no quoted name. */
function partsOf(text: string): string[] {
  const parts = [''];
  let isQuoted = false;
  for (const char of text) {
    if (char === "'") isQuoted = !isQuoted;
    if (!isQuoted && ',，、'.includes(char)) {
      parts.push('');
    } else {
      parts[parts.length - 1] += char;
    }
  }
  return parts.map((part) => part.trim());
}

/** The ranges in `text`, those without the name of a worksheet in the one with the id `here`; null when one is not there. */
export function readChartRanges(
  text: string,
  sheets: readonly RangeSheet[],
  here: string,
): ChartSource[] | null {
  const parts = partsOf(text);
  const ranges = parts.map((part): ChartSource | null => {
    const at = part.lastIndexOf('!');
    const own = part.slice(0, Math.max(0, at)).trim();
    const name = own.startsWith("'") && own.endsWith("'") ? own.slice(1, -1).replace(/''/g, "'") : own;
    const sheet = sheets.find((one) =>
      at < 0 ? one.id === here : one.name.toLowerCase() === name.toLowerCase(),
    );
    const cells = part.slice(at + 1);
    // One cell can be a name beside other ranges, but is no chart alone.
    const range = parseChartRange(parts.length > 1 && !cells.includes(':') ? `${cells}:${cells}` : cells);
    const source = sheet && range && { sheetId: sheet.id, ...range };
    return source && chartSourceFits(source, sheet.rowCount, sheet.columnCount) ? source : null;
  });
  return ranges.includes(null) ? null : (ranges as ChartSource[]);
}

const rowsIn = ({ top, bottom }: ChartSource): number => bottom - top + 1;
const columnsIn = ({ left, right }: ChartSource): number => right - left + 1;

/** `strip` without its first cell, or only that one. */
function split(strip: ChartSource, isDown: boolean): { first: ChartSource; rest: ChartSource } {
  return isDown
    ? { first: { ...strip, bottom: strip.top }, rest: { ...strip, top: strip.top + 1 } }
    : { first: { ...strip, right: strip.left }, rest: { ...strip, left: strip.left + 1 } };
}

/**
 * The cells of a chart of `type` that shows `ranges` side by side, or one below the
 * other where they are as wide as each other but not as high. Null when they
 * are neither.
 */
export function chartOfRanges<S extends ChartSheet>(
  book: ChartCells<S>,
  ranges: readonly ChartSource[],
  type: ChartType,
): Pick<ChartSpec, 'source'> | Pick<ChartSpec, 'series'> | null {
  if (ranges.length === 1) {
    return { source: ranges[0] };
  }
  const [rows, cols] = [rowsIn, columnsIn].map((size) => new Set(ranges.map(size)));
  // One row each is one series each.
  const isDown = rows.size === 1 && !(cols.size === 1 && rows.has(1));
  if (!isDown && cols.size !== 1) {
    return null;
  }
  // Each series is a strip, bubbles with their sizes in the next one, and the names of the categories may be the first.
  const each = type === 'bubble' ? 2 : 1;
  const most = MAX_CHART_SERIES * each + 1;
  const strips = ranges
    .flatMap((range) =>
      Array.from({ length: Math.min(most, (isDown ? columnsIn : rowsIn)(range)) }, (_, n) =>
        isDown
          ? { ...range, left: range.left + n, right: range.left + n }
          : { ...range, top: range.top + n, bottom: range.top + n },
      ),
    )
    .slice(0, most);
  const length = (isDown ? rowsIn : columnsIn)(ranges[0]);
  const { names, categories } = headingsOf(
    (i, n) => {
      const { sheetId, top, left } = strips[n];
      return chartCell(book, book.sheetById(sheetId), isDown ? top + i : top, isDown ? left : left + i);
    },
    length,
    strips.length,
    type,
  );
  const valuesOf = (strip: ChartSource): ChartSource => (names ? split(strip, isDown).rest : strip);
  const own = strips.slice(categories ? 1 : 0);
  const series = own.flatMap((strip, n): ChartSeries[] =>
    n % each > 0
      ? []
      : [
          {
            ...(names ? { name: split(strip, isDown).first } : {}),
            ...(categories ? { categories: valuesOf(strips[0]) } : {}),
            values: valuesOf(strip),
            ...(each > 1 && own[n + 1] ? { sizes: valuesOf(own[n + 1]) } : {}),
          },
        ],
  );
  return { series: series.slice(0, MAX_CHART_SERIES) };
}

/** The ranges `spec` shows, as {@link readChartRanges} reads them; null when its series are not beside each other so. */
function rangesOf(spec: ChartSpec): ChartSource[] | null {
  if (spec.source) {
    return [spec.source];
  }
  const all = spec.series ?? [];
  const names = all.find(({ categories }) => categories !== undefined)?.categories;
  const isDown = all.some(({ values }) => isSource(values) && values.bottom > values.top);
  const hasNames = all.some(({ name }) => name !== undefined);
  const sizeOf = isDown ? rowsIn : columnsIn;
  const strips: ChartSource[] = [];
  /** Add the cells `rest`, after the one before them when the series have names. */
  const add = (rest: unknown, first?: unknown): boolean => {
    if (!isSource(rest) || (isDown ? rest.left !== rest.right : rest.top !== rest.bottom)) {
      return false;
    }
    const whole = !hasNames
      ? rest
      : isDown
        ? { ...rest, top: rest.top - 1 }
        : { ...rest, left: rest.left - 1 };
    const before = split(whole, isDown).first;
    const isBeside = !hasNames || first === undefined || (isSource(first) && isSame(first, before));
    strips.push(whole);
    return isBeside && whole.top >= 0 && whole.left >= 0 && sizeOf(whole) === sizeOf(strips[0]);
  };
  const isBlock =
    all.length > 0 &&
    (names === undefined || add(names)) &&
    all.every(
      ({ name, categories, values, sizes }) =>
        (hasNames ? name !== undefined : name === undefined) &&
        (categories === undefined || JSON.stringify(categories) === JSON.stringify(names)) &&
        add(values, name) &&
        (sizes === undefined || add(sizes)),
    );
  return isBlock ? strips.reduce<ChartSource[]>((known, strip) => joined(known, strip, isDown), []) : null;
}

const isSame = (a: ChartSource, b: ChartSource): boolean =>
  a.sheetId === b.sheetId &&
  a.top === b.top &&
  a.left === b.left &&
  a.bottom === b.bottom &&
  a.right === b.right;

/** `ranges` and `strip`, which is a part of the last one where it goes on from there. */
function joined(ranges: readonly ChartSource[], strip: ChartSource, isDown: boolean): ChartSource[] {
  const last = ranges[ranges.length - 1];
  const next = last && (isDown ? { ...strip, left: last.right + 1 } : { ...strip, top: last.bottom + 1 });
  const goesOn =
    next !== undefined &&
    isSame(next, strip) &&
    (isDown ? last.top === strip.top : last.left === strip.left) &&
    last.sheetId === strip.sheetId;
  return goesOn
    ? [...ranges.slice(0, -1), { ...last, bottom: strip.bottom, right: strip.right }]
    : [...ranges, strip];
}

/** The worksheet of the first cells `spec` shows, or null. */
export const firstSheet = (spec: ChartSpec): string | null => sourcesOf(spec)[0]?.sheetId ?? null;

/**
 * The ranges `spec` shows as text, with the names of other worksheets than
 * the first one; null when each series has cells in a place of its own.
 */
export function chartRangesText(spec: ChartSpec, sheets: readonly RangeSheet[]): string | null {
  const ranges = rangesOf(spec);
  const here = firstSheet(spec);
  return (
    ranges
      ?.map((range) => {
        const name = sheets.find(({ id }) => id === range.sheetId)?.name ?? '';
        return `${range.sheetId === here ? '' : `${quoteSheetName(name)}!`}${chartRangeLabel(range)}`;
      })
      .join(',') ?? null
  );
}
