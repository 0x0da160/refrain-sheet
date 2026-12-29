// SPDX-License-Identifier: MIT
/**
 * Series inference for AutoFill (fill handle / Fill command).
 *
 * Given the seed values of one fill lane (one column of a downward fill or
 * one row of a rightward fill), {@link inferFillSeries} finds the series they
 * start, from **at least two** seeds that show its step:
 *
 * - numbers: `1, 2, 3` continues `4, 5, 6`; `2, 4` infers step `+2`;
 *   `10, 7` infers `-3`;
 * - dates written as text, in the forms of `date-text.ts`: `2026-12-08,
 *   2026-12-09` continues by days, `2026/1/31, 2026/2/28` by months;
 * - text ending in a number: `item-01, item-02` continues `item-03`.
 *
 * Documented fallback rules (implemented by the caller):
 * - One seed: the value is copied (no implicit series).
 * - Formulas: never series-inferred; they keep reference translation.
 * - Anything else, mixed kinds, or steps that differ: the existing copy/tile
 *   behavior. So does text whose last digits may not be a count of their own,
 *   such as a time or a price ({@link NOT_A_COUNT}).
 *
 * Precision: values are computed with decimal fixed-point arithmetic scaled
 * to the seeds' maximum number of decimal places, so `0.1, 0.2` continues
 * `0.3` (never `0.30000000000000004`). Integer seeds with uniform
 * zero-padding (`01, 02`) keep their padding width.
 */
import { type DateParts, parseDateOnlyText, parseDateText } from './date-text';

/**
 * The k-th value after the seeds (k = 1 is the first cell after them), or
 * null past the end of the series: a count goes no lower than 0, and a date
 * has a year of four digits.
 */
export type FillSeries = (k: number) => string | null;

export interface SeriesSpec {
  /** Value of the last seed (the series continues from here). */
  last: number;
  /** Constant difference between consecutive seeds. */
  step: number;
  /** Decimal places used to format continuation values. */
  decimals: number;
  /** Zero-padded minimum digit width (0 = no padding). */
  padWidth: number;
}

/** Longest decimal fraction the fixed-point math handles exactly. */
const MAX_SERIES_DECIMALS = 10;

/** A number as people write one; `Number()` alone also reads `0x10`, which is a code. */
const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;

/** Strict numeric parse of a raw cell input for series inference. */
function seriesNumber(input: string): number | null {
  const trimmed = input.trim();
  return NUMBER.test(trimmed) ? Number(trimmed) : null;
}

/** Decimal places of a plain decimal literal (0 for integers/exponents). */
function decimalsOf(input: string): number {
  const m = /^-?\d*\.(\d+)$/.exec(input.trim());
  return m ? Math.min(m[1].length, MAX_SERIES_DECIMALS) : 0;
}

/**
 * Detect an arithmetic progression in the seed inputs. Returns null unless
 * there are at least two seeds, every seed is numeric (formulas and text are
 * not), and the pairwise differences are constant — ambiguity is never
 * guessed at; the caller then falls back to plain copy/tile fill.
 */
export function inferLinearSeries(seeds: string[]): SeriesSpec | null {
  if (seeds.length < 2) {
    return null;
  }
  const values: number[] = [];
  let decimals = 0;
  for (const seed of seeds) {
    const n = seriesNumber(seed);
    if (n === null) {
      return null;
    }
    values.push(n);
    decimals = Math.max(decimals, decimalsOf(seed));
  }
  // Fixed-point comparison of steps at the seeds' own precision, so decimal
  // seeds like 0.1/0.2/0.3 (whose float diffs differ in the last bit) still
  // count as a constant step.
  const scale = 10 ** decimals;
  const scaled = values.map((v) => Math.round(v * scale));
  if (!scaled.every(Number.isSafeInteger)) {
    return null; // more digits than a number keeps exactly: an ID, not an amount to count on
  }
  const step = scaled[1] - scaled[0];
  for (let i = 2; i < scaled.length; i++) {
    if (scaled[i] - scaled[i - 1] !== step) {
      return null;
    }
  }
  // Zero-padding is preserved only when every seed is an integer literal of
  // the same width beginning with '0' (e.g. 001, 002).
  let padWidth = 0;
  if (seeds.every((s) => /^-?0\d+$/.test(s.trim()))) {
    const widths = new Set(seeds.map((s) => s.trim().replace('-', '').length));
    if (widths.size === 1) {
      padWidth = [...widths][0];
    }
  }
  return { last: scaled[scaled.length - 1] / scale, step: step / scale, decimals, padWidth };
}

/**
 * The k-th continuation value (k = 1 is the first cell after the seeds),
 * formatted at the seeds' precision.
 */
export function seriesValueAt(spec: SeriesSpec, k: number): string {
  const scale = 10 ** spec.decimals;
  const value = (Math.round(spec.last * scale) + Math.round(spec.step * scale) * k) / scale;
  let text = spec.decimals > 0 ? value.toFixed(spec.decimals) : String(value);
  if (spec.padWidth > 0) {
    const negative = text.startsWith('-');
    const digits = negative ? text.slice(1) : text;
    text = (negative ? '-' : '') + digits.padStart(spec.padWidth, '0');
  }
  return text;
}

/** The series the seeds of one lane start, or null when they show none. */
export function inferFillSeries(seeds: string[]): FillSeries | null {
  if (seeds.length < 2) {
    return null;
  }
  const linear = inferLinearSeries(seeds);
  return linear ? (k) => seriesValueAt(linear, k) : (inferDateSeries(seeds) ?? inferCountSeries(seeds));
}

/** The constant difference between consecutive numbers, or null when it varies. */
function constantStep(values: readonly number[]): number | null {
  const step = values[1] - values[0];
  return values.every((value, i) => i === 0 || value - values[i - 1] === step) ? step : null;
}

/** The pieces of a date that {@link parseDateOnlyText} accepts, as they are written. */
const WRITTEN_DATE = /^\d{4}([-/年])(\d{1,2})[-/月](\d{1,2})/;
const DAY_MS = 86_400_000;

const lastDayOf = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/**
 * Dates apart by the same number of months on the same day of the month, or
 * all on the last day of theirs, go on by months; other dates go on by days.
 * A month too short for the day gets its last day, as `EDATE` does.
 */
function inferDateSeries(seeds: readonly string[]): FillSeries | null {
  const dates: DateParts[] = [];
  for (const seed of seeds) {
    const date = parseDateOnlyText(seed);
    if (!date || date.year < 1000) {
      return null;
    }
    dates.push(date);
  }
  const write = dateWriter(seeds);
  if (!write) {
    return null;
  }
  const last = dates[dates.length - 1];
  const sameDay = dates.every(({ day }) => day === last.day);
  const monthEnds = dates.every(({ year, month, day }) => day === lastDayOf(year, month));
  const monthStep = constantStep(dates.map(({ year, month }) => year * 12 + month - 1));
  if ((sameDay || monthEnds) && monthStep) {
    return (k) => {
      const months = last.year * 12 + last.month - 1 + monthStep * k;
      const year = Math.floor(months / 12);
      const month = months - year * 12 + 1;
      const end = lastDayOf(year, month);
      return write({ year, month, day: sameDay ? Math.min(last.day, end) : end });
    };
  }
  const days = dates.map(({ year, month, day }) => Date.UTC(year, month - 1, day) / DAY_MS);
  const dayStep = constantStep(days);
  if (dayStep === null) {
    return null;
  }
  return (k) => {
    const date = new Date((days[days.length - 1] + dayStep * k) * DAY_MS);
    return write({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() });
  };
}

/** Writes a date the way every seed is written, or null when they are not written alike. */
function dateWriter(seeds: readonly string[]): ((date: DateParts) => string | null) | null {
  const written = seeds.map((seed) => WRITTEN_DATE.exec(seed.trim()));
  const separator = written[0]?.[1];
  if (!separator || written.some((match) => match?.[1] !== separator)) {
    return null;
  }
  const numbers = written.flatMap((match) => (match ? [match[2], match[3]] : []));
  const padded = numbers.some((number) => number.startsWith('0'));
  const bare = numbers.some((number) => number.length === 1);
  if (padded && bare) {
    return null;
  }
  // October to December from the 10th on show neither: 年月日 is usually written without zeros.
  const width = padded || (!bare && separator !== '年') ? 2 : 1;
  const two = (value: number): string => String(value).padStart(width, '0');
  return ({ year, month, day }) => {
    if (year < 1000 || year > 9999) {
      return null;
    }
    return separator === '年'
      ? `${year}年${two(month)}月${two(day)}日`
      : [year, two(month), two(day)].join(separator);
  };
}

/** Text and the number at its end, of no more digits than a number keeps exactly. */
const NUMBERED = /^(.*\D)(\d{1,15})$/s;
/**
 * What comes before digits that may not be a count of their own: the hours of
 * a time, a slash as in `12/24`, the thousands of `$1,200`, the whole part of
 * `v1.9` (which `v1.10` and `v2.0` could both follow), the year of `2026-01`
 * or the month of a day that does not exist.
 */
const NOT_A_COUNT = /\d[:/,]$|(?:^|[^\d.])\d+\.$|^\d{4}-(?:\d{1,2}-)?$/;

/** The same text with a number at its end that goes up or down by the same step. */
function inferCountSeries(seeds: readonly string[]): FillSeries | null {
  const found = seeds.map((seed) => NUMBERED.exec(seed));
  const text = found[0]?.[1];
  if (text === undefined || NOT_A_COUNT.test(text) || seeds.some((seed) => parseDateText(seed) !== null)) {
    return null;
  }
  const digits: string[] = [];
  for (const match of found) {
    if (match?.[1] !== text) {
      return null;
    }
    digits.push(match[2]);
  }
  const padded = digits.some((number) => /^0\d/.test(number));
  if (padded && digits.some((number) => number.length !== digits[0].length)) {
    return null;
  }
  const step = constantStep(digits.map(Number));
  if (step === null) {
    return null;
  }
  const last = Number(digits[digits.length - 1]);
  const width = padded ? digits[0].length : 1;
  return (k) => {
    const value = last + step * k;
    return value < 0 ? null : text + String(value).padStart(width, '0');
  };
}
