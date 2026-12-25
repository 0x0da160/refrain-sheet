// SPDX-License-Identifier: MIT
/**
 * Sparklines: a small chart in each cell of some ranges of a worksheet, drawn
 * behind what the cell holds. They are kept like the rules for ranges
 * (`../rules/area.ts`): one entry says where the values of its first cell
 * are, and those of the others are as far from them as the cells are, as
 * with a formula that is filled in.
 */
import { isFormula } from '../../formula';
import type { PrintArea } from '../../print-layout';
import { areasOf, covers, hasValidAreas, type RangedRule } from '../rules/area';
import { RulePlaces } from '../rules/places';

export const SPARKLINE_KINDS = ['line', 'bars', 'winLoss'] as const;
/** `winLoss`: a block up for a number above 0 and one down for a number below it, all of one size. */
export type SparklineKind = (typeof SPARKLINE_KINDS)[number];

/** The values that can have a color of their own, and `all` for a mark on every point of a line. The first one that a value is counts. */
export const SPARKLINE_MARKS = ['first', 'last', 'high', 'low', 'negative', 'all'] as const;
export type SparklineMark = (typeof SPARKLINE_MARKS)[number];

/** What takes the place of a blank cell; a gap when nothing is said. */
export const SPARKLINE_BLANKS = ['zero', 'span'] as const;

/** Where the axis of the values ends: at a number, or at the same one in all cells; at the cell's own when it says nothing. */
export type SparklineLimit = number | 'same';

export interface SparklineLook {
  kind: SparklineKind;
  /** `#rrggbb`, as all colors here. */
  color: string;
  /** How thick a line is, in points; {@link DEFAULT_SPARKLINE_WIDTH} when it is left out. */
  width?: number;
  /** The color of each kind of value that has one of its own. */
  marks?: Partial<Record<SparklineMark, string>>;
  /** The color of the line at 0, which is there when values are on both sides of it. */
  axis?: string;
  blanks?: (typeof SPARKLINE_BLANKS)[number];
  min?: SparklineLimit;
  max?: SparklineLimit;
  /** Values in hidden rows and columns count too. */
  withHidden?: true;
  /** The first value is on the right. */
  reverse?: true;
}

export interface Sparklines extends RangedRule, SparklineLook {
  /** Where the values of the first cell are: a formula that names a range. */
  source: string;
  /** Where the dates are that say how far apart the values stand, likewise. */
  dates?: string;
}

export type SheetSparklines = readonly Sparklines[];

export const DEFAULT_SPARKLINE_WIDTH = 0.75;
export const MAX_SPARKLINE_WIDTH = 20;
/** Most entries one worksheet may have. */
export const MAX_SPARKLINES = 10_000;
/** Longest reference (UTF-16 code units) one may have. */
const MAX_SPARKLINE_SOURCE = 1000;

/** Has sparklines follow the rows, columns and names of the workbook, with the ranges their values are in. */
export const sparklinePlaces = new RulePlaces<Sparklines>((own, change) => {
  const source = change(own.source);
  const dates = own.dates && change(own.dates);
  return source === own.source && dates === own.dates ? own : { ...own, source, ...(dates ? { dates } : {}) };
});

/** The entry with the sparkline of a cell, or null. */
export function findSparkline(list: SheetSparklines, row: number, col: number): Sparklines | null {
  for (let i = list.length - 1; i >= 0; i--) {
    if (covers(list[i], row, col)) return list[i];
  }
  return null;
}

/** The entries with none for the cells of `range` left. */
export const sparklinesOutside = (list: SheetSparklines, range: PrintArea): SheetSparklines =>
  list.flatMap((own) => sparklinePlaces.without(own, range) ?? []);

/** `list` with `own` in it, which takes its cells from the others. */
export const withSparklines = (list: SheetSparklines, own: Sparklines): SheetSparklines => [
  ...areasOf(own).reduce(sparklinesOutside, list),
  own,
];

const COLOR = /^#[0-9a-f]{6}$/;
const isSource = (text: string): boolean => isFormula(text) && text.length <= MAX_SPARKLINE_SOURCE;
const isLimit = (limit: SparklineLimit | undefined): boolean =>
  limit === undefined || limit === 'same' || Number.isFinite(limit);

/** Whether an entry, which can come from an untrusted file, is one a worksheet of this size can have. */
export const isValidSparklines = (own: Sparklines, rowCount: number, columnCount: number): boolean =>
  hasValidAreas(own, rowCount, columnCount) &&
  isSource(own.source) &&
  (own.dates === undefined || isSource(own.dates)) &&
  [own.color, own.axis, ...Object.values(own.marks ?? {})].every((c) => c === undefined || COLOR.test(c)) &&
  (own.width === undefined || (own.width > 0 && own.width <= MAX_SPARKLINE_WIDTH)) &&
  isLimit(own.min) &&
  isLimit(own.max);
