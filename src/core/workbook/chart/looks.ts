// SPDX-License-Identifier: MIT
/**
 * How the parts of a chart look and are laid out, as far as that is set by
 * hand (`ChartSpec`, `src/core/workbook/sheet/charts.ts`). What is left out is
 * as usual.
 */
import { type DrawnFill, drawnFillValid } from '../shape/fills';
import { normalizeFontFamily } from '../text-font';
import { isColor, isFlag, isObject, optional, within } from './analysis';

/** What is behind and around a chart. */
export interface ChartCard {
  /** The color of the whole chart, or none. */
  fill?: string;
  /** The line around it. */
  line?: string;
  /** The color behind the marks only. */
  plot?: string;
  /** The color of its texts. */
  ink?: string;
  /** How large its texts are, in points; left out: {@link TEXT_SIZE}. */
  text?: number;
  /** The same for its title; left out: {@link HEADING_SIZE}. */
  heading?: number;
  /** The font of its texts; left out: the one of the sheet. */
  font?: string;
}

export const [TEXT_SIZE, HEADING_SIZE] = [9, 14];
export const [MIN_TEXT_SIZE, MAX_TEXT_SIZE] = [4, 96];

/** How bars share the width of a category, in percent of the width of a bar. */
export interface ChartBars {
  /** What is free between the bars of two categories. */
  gap?: number;
  /** How much the bars of two series lie on each other; less than 0: how far they are apart. */
  overlap?: number;
}

/** What only round charts have. */
export interface ChartSlices {
  /** Where the first slice begins, in degrees clockwise from the top. */
  start?: number;
  /** How wide the hole of a doughnut is, in percent of its width. */
  hole?: number;
  /** Per slice, how far it is moved out, in percent of the radius. */
  apart?: number[];
}

export interface ChartBubbles {
  /** The size of all bubbles, in percent of the usual one. */
  scale?: number;
  /** The numbers say how wide the bubbles are; left out: their area. */
  byWidth?: true;
}

/** What one value of a series has of its own. */
export interface ChartPoint {
  /** The number of the value, from 0. */
  at: number;
  /** In round charts the slices have their colors in `ChartSpec.colors`. */
  color?: string;
  /** What it is filled with in place of the one color, which it has too. */
  fill?: DrawnFill;
  /** What its label says; true: what those of the series say; false: it has none. */
  label?: string | boolean;
}

/** The values as a table below the plot, in place of the names of the categories, with the lines that are set. */
export interface ChartTable {
  /** What the legend has before the names of the series. */
  keys?: true;
  /** Lines between the series, between the categories, and around it all. */
  rows?: true;
  columns?: true;
  outline?: true;
}

/** Where labels are: at the middle of a mark, its end, or beside it. */
export const LABEL_PLACES = [
  ...(['center', 'insideEnd', 'insideBase', 'outsideEnd', 'above', 'below', 'left', 'right', 'fit'] as const),
] as const;
export type LabelPlace = (typeof LABEL_PLACES)[number];

/** What a chart does where a value is missing: a line has a gap, goes to zero, or goes on to the next value. */
export const CHART_BLANKS = ['gap', 'zero', 'span'] as const;

export const [MAX_BAR_GAP, MAX_HOLE, MAX_APART, MAX_BUBBLE_SCALE] = [500, 90, 400, 300];

/** `color` darker by the share `by` when that is less than 0, or lighter. */
export const shaded = (color: string, by: number): string =>
  `#${[1, 3, 5]
    .map((at) => {
      const own = parseInt(color.slice(at, at + 2), 16);
      const now = by < 0 ? own * (1 + by) : own + (255 - own) * by;
      return Math.round(now).toString(16).padStart(2, '0');
    })
    .join('')}`;

const isFontFamily = (value: unknown): boolean =>
  typeof value === 'string' && normalizeFontFamily(value) === value;

const isPaint = (value: unknown): boolean => value === 'none' || isColor(value);

export const cardValid = (card: ChartCard | undefined): boolean =>
  card === undefined ||
  (isObject(card) &&
    [card.fill, card.line, card.plot].every(isPaint) &&
    isColor(card.ink) &&
    optional(card.font, isFontFamily) &&
    [card.text, card.heading].every((size) => optional(size, within(MIN_TEXT_SIZE, MAX_TEXT_SIZE))));

export const barsValid = (bars: ChartBars | undefined): boolean =>
  bars === undefined ||
  (isObject(bars) && optional(bars.gap, within(0, MAX_BAR_GAP)) && optional(bars.overlap, within(-100, 100)));

export const slicesValid = (slices: ChartSlices | undefined, limit: number): boolean =>
  slices === undefined ||
  (isObject(slices) &&
    optional(slices.start, within(0, 360)) &&
    optional(slices.hole, within(1, MAX_HOLE)) &&
    optional(
      slices.apart,
      (apart) => Array.isArray(apart) && apart.length <= limit && apart.every(within(0, MAX_APART)),
    ));

export const bubblesValid = (bubbles: ChartBubbles | undefined): boolean =>
  bubbles === undefined ||
  (isObject(bubbles) && optional(bubbles.scale, within(1, MAX_BUBBLE_SCALE)) && isFlag(bubbles.byWidth));

export const tableValid = (table: ChartTable | undefined): boolean =>
  table === undefined ||
  (isObject(table) && [table.keys, table.rows, table.columns, table.outline].every(isFlag));

export const pointValid = (point: ChartPoint, limit: number, isText: (value: unknown) => boolean): boolean =>
  isObject(point) &&
  Number.isInteger(point.at) &&
  point.at >= 0 &&
  point.at < limit &&
  isColor(point.color) &&
  optional(point.fill, (fill) => point.color !== undefined && drawnFillValid(fill)) &&
  (point.label === undefined || typeof point.label === 'boolean' || isText(point.label));
