// SPDX-License-Identifier: MIT
/**
 * What a chart draws from the values of a series beside them: the line they
 * follow, how far they may be off, and lines between the series
 * (`ChartSpec`, `src/core/workbook/sheet/charts.ts`).
 */
import { normalizeHexColor } from '../cell/style';
import type { ChartSource } from '../sheet/charts';
import { LINE_DASHES, type LineLook, MAX_LINE_WIDTH, MIN_LINE_WIDTH } from './lines';

export const TREND_KINDS = [
  ...(['linear', 'exponential', 'logarithmic', 'power', 'polynomial', 'average'] as const),
] as const;
export type TrendKind = (typeof TREND_KINDS)[number];

/** A line that the values of a series follow. */
export interface ChartTrend {
  kind: TrendKind;
  /** The highest power of a `polynomial`; left out: 2. */
  order?: number;
  /** How many values an `average` is of; left out: 2. */
  period?: number;
  /** How far the line goes on after the last value and before the first, in categories or units of the lower axis. */
  forward?: number;
  backward?: number;
  /** Where it is to cross the value axis: for `linear`, `exponential` and `polynomial`. */
  start?: number;
  name?: string;
  /** Its equation, and how well it fits, are written beside it. */
  equation?: true;
  fit?: true;
  /** Left out: the color of the series. */
  color?: string;
  dash?: LineLook['dash'];
  width?: number;
}

export const [MIN_TREND_ORDER, MAX_TREND_ORDER] = [2, 6];
export const MAX_TREND_PERIOD = 255;
/** Most trend lines of one series. */
export const MAX_TRENDS = 10;

/** How far the values of a series may be off, drawn as bars around them. */
export const ERROR_KINDS = ['fixed', 'percent', 'deviation', 'error', 'own'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

export interface ChartErrors {
  /** Along the lower axis, in a scatter or bubble chart; left out: along that of the values. */
  along?: 'x';
  /** Left out: both sides. */
  side?: 'plus' | 'minus';
  /**
   * `fixed`: `amount`. `percent`: `amount` percent of the value. `deviation`:
   * `amount` standard deviations of the values. `error`: their standard
   * error. `own`: `plus` and `minus` say it for each value.
   */
  kind: ErrorKind;
  amount?: number;
  /** One number for all values, or one for each. */
  plus?: ChartSource | number[];
  minus?: ChartSource | number[];
  /** Without the short lines at the ends. */
  noCaps?: true;
  color?: string;
}

/** Lines between the lines of a chart, for each category. */
export interface ChartLinks {
  /** From the highest value to the lowest. */
  highLow?: true;
  /** A bar from the first series to the last, in `up` or `down` as that rises or falls. */
  upDown?: true;
  up?: string;
  down?: string;
  /** From the highest value to the axis. */
  drop?: true;
}

/** The usual colors of the bars from the first series to the last. */
export const UP_COLOR = '#ffffff';
export const DOWN_COLOR = '#404040';

/** Whether `value` is left out or passes `test`. */
export const optional = <T>(value: T | undefined, test: (value: T) => boolean): boolean =>
  value === undefined || test(value);
export const isFlag = (value: unknown): boolean => value === undefined || value === true;
export const isColor = (value: unknown): boolean =>
  value === undefined || (typeof value === 'string' && normalizeHexColor(value) === value);
export const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const within =
  (min: number, max: number) =>
  (value: unknown): boolean =>
    typeof value === 'number' && value >= min && value <= max;

const isWhole = (value: unknown): boolean => Number.isInteger(value);

function trendValid(trend: ChartTrend, isText: (value: unknown) => boolean): boolean {
  return (
    isObject(trend) &&
    TREND_KINDS.includes(trend.kind) &&
    optional(trend.order, (n) => isWhole(n) && within(MIN_TREND_ORDER, MAX_TREND_ORDER)(n)) &&
    optional(trend.period, (n) => isWhole(n) && within(2, MAX_TREND_PERIOD)(n)) &&
    [trend.forward, trend.backward].every((n) => optional(n, within(0, Number.MAX_VALUE))) &&
    optional(trend.start, Number.isFinite) &&
    optional(trend.name, isText) &&
    isFlag(trend.equation) &&
    isFlag(trend.fit) &&
    isColor(trend.color) &&
    optional(trend.dash, (dash) => ['none', ...LINE_DASHES].includes(dash)) &&
    optional(trend.width, within(MIN_LINE_WIDTH, MAX_LINE_WIDTH))
  );
}

function errorsValid(own: ChartErrors, isCells: (value: unknown) => boolean): boolean {
  return (
    isObject(own) &&
    ERROR_KINDS.includes(own.kind) &&
    optional(own.along, (along) => along === 'x') &&
    optional(own.side, (side) => side === 'plus' || side === 'minus') &&
    optional(own.amount, within(0, Number.MAX_VALUE)) &&
    isCells(own.plus ?? []) &&
    isCells(own.minus ?? []) &&
    isFlag(own.noCaps) &&
    isColor(own.color)
  );
}

/** What is asked of a chart's texts and of the numbers or cells in it, and how many series it may have. */
export interface ChartLimits {
  series: number;
  isText(value: unknown): boolean;
  /** Whether `value` is a strip of cells, or a list of numbers in place of them. */
  isCells(value: unknown): boolean;
}

/** Whether `all` has a list, or null, for each of not too many series, of things that pass `test`. */
export const eachValid = <T>(
  all: ReadonlyArray<readonly T[] | null> | undefined,
  { series }: ChartLimits,
  most: number,
  test: (own: T) => boolean,
): boolean =>
  all === undefined ||
  (Array.isArray(all) &&
    all.length <= series &&
    all.every(
      (own) =>
        own === null || (Array.isArray(own) && own.length > 0 && own.length <= most && own.every(test)),
    ));

export const trendsValid = (
  all: ReadonlyArray<ChartTrend[] | null> | undefined,
  limits: ChartLimits,
): boolean => eachValid(all, limits, MAX_TRENDS, (own) => trendValid(own, limits.isText));

export const allErrorsValid = (
  all: ReadonlyArray<ChartErrors[] | null> | undefined,
  limits: ChartLimits,
): boolean => eachValid(all, limits, 2, (own) => errorsValid(own, limits.isCells));

export const linksValid = (links: ChartLinks | undefined): boolean =>
  links === undefined ||
  (isObject(links) &&
    [links.highLow, links.upDown, links.drop].every(isFlag) &&
    isColor(links.up) &&
    isColor(links.down));

// ----- How far values are off -----

/** The numbers of an error, once its cells are read. */
export type ErrorNumbers = Record<'plus' | 'minus', ReadonlyArray<number | null>>;

/** The mean of `values` and their standard deviation; 0 for less than two. */
function spreadOf(values: readonly number[]): { count: number; deviation: number } {
  const count = values.length;
  const mean = values.reduce((sum, v) => sum + v, 0) / (count || 1);
  const squares = values.reduce((sum, v) => sum + (v - mean) ** 2, 0);
  return { count, deviation: count > 1 ? Math.sqrt(squares / (count - 1)) : 0 };
}

/**
 * How far each of `values` may be off, downwards and upwards; null where
 * nothing is drawn. `numbers` has what the cells of `own` errors say.
 */
export function errorsAt(
  own: ChartErrors,
  values: ReadonlyArray<number | null>,
  numbers: ErrorNumbers | undefined,
): Array<readonly [down: number, up: number] | null> {
  const known = values.filter((v): v is number => v !== null);
  const { count, deviation } = spreadOf(known);
  const { amount = 1, kind, side } = own;
  const listed = (all: ReadonlyArray<number | null> = [], i: number): number =>
    Math.abs((all.length === 1 ? all[0] : all[i]) ?? 0);
  const sizes = (v: number, i: number): readonly [number, number] => {
    switch (kind) {
      case 'own':
        return [listed(numbers?.minus, i), listed(numbers?.plus, i)];
      case 'percent':
        return [(Math.abs(v) * amount) / 100, (Math.abs(v) * amount) / 100];
      case 'deviation':
        return [deviation * amount, deviation * amount];
      case 'error':
        return [deviation / Math.sqrt(count || 1), deviation / Math.sqrt(count || 1)];
      default:
        return [amount, amount];
    }
  };
  return values.map((v, i) => {
    if (v === null) {
      return null;
    }
    const [down, up] = sizes(v, i);
    return [side === 'plus' ? 0 : down, side === 'minus' ? 0 : up];
  });
}
