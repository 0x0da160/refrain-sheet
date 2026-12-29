// SPDX-License-Identifier: MIT
/**
 * The axes of a chart and the labels at its values, as far as they are set
 * by hand (`ChartSpec`, `src/core/workbook/sheet/charts.ts`). What is left out goes by the
 * values and by the number formats of their cells.
 */
import { MAX_FORMAT_CODE_LENGTH } from '../../formula/format-code';
import {
  NUMBER_FORMAT_KINDS,
  normalizeNumberFormat,
  type NumberFormat,
  numberFormatsEqual,
} from '../cell/style';
import { isFlag, isObject, optional, within } from './analysis';
import { LABEL_PLACES, type LabelPlace } from './looks';

export interface ChartAxis {
  /** The lowest and the highest value of the axis, and the distance between two of its lines. */
  min?: number;
  max?: number;
  step?: number;
  /** How its numbers are written: left out, as in the cells; null: plainly. */
  format?: NumberFormat | null;
  /** Neither its numbers nor its names are shown. */
  hidden?: true;
  /** An axis of values that begins with the highest one. */
  reverse?: true;
  /** Its numbers or names are at the other side of the chart: at the right, or on top. */
  opposite?: true;
  /** Without the lines across the chart. */
  noLines?: true;
  /** Thinner lines between these. */
  minorLines?: true;
  /** Each of its lines is this many times the one before. */
  log?: number;
  /** Its numbers are written as so many of this one, and the axis says so. */
  unit?: number;
}

/** The axis of the categories, whose numbers and dates may have a format of their own. */
export interface ChartNames extends Pick<ChartAxis, 'format' | 'hidden' | 'opposite'> {
  /** The categories are days, each at its place in time. */
  dates?: true;
  /** Lines between the categories. */
  lines?: true;
}
/** Whichever the lower axis is: of categories or of numbers. */
export type LowerAxis = ChartAxis & ChartNames;

/** What a label can say, in the order it does. */
export const LABEL_PARTS = ['series', 'category', 'value', 'percent'] as const;
export type LabelPart = (typeof LABEL_PARTS)[number];

/** What the labels of a series say, and how. */
export interface LabelLook {
  /** What the labels say; left out: the value, or in round charts its share. */
  parts?: LabelPart[];
  /** How the numbers in them are written, like {@link ChartAxis.format}. */
  format?: NumberFormat | null;
  /** Where they are; left out: as each type of chart has them. */
  place?: LabelPlace;
}

export interface ChartLabels extends LabelLook {
  /** The numbers of the series that have labels, in order; left out: all. */
  series?: number[];
  /** Per series, what it has in place of all of the look of the others; null: nothing. */
  own?: Array<LabelLook | null>;
}

/** Where labels at the values of series of `type` can be, the usual place first; those of others have one place only. */
export function labelPlaces(type: string, isStacked: boolean): readonly LabelPlace[] {
  switch (type) {
    case 'bar':
    case 'horizontalBar':
      return isStacked
        ? ['center', 'insideEnd', 'insideBase']
        : ['outsideEnd', 'insideEnd', 'center', 'insideBase'];
    case 'line':
    case 'scatter':
      return ['above', 'below', 'left', 'right', 'center'];
    case 'bubble':
      return ['center', 'above', 'below', 'left', 'right'];
    case 'pie':
      return ['fit', 'outsideEnd', 'insideEnd', 'center'];
    default:
      return [];
  }
}

/** The format of shares: along an axis and beside values, and in labels that say nothing else. */
export const WHOLE_SHARES: NumberFormat = { kind: 'percent', decimals: 0, thousands: false };
/** What the app writes as `25%` or `12.5%`, as near as a format comes to that. */
const SHARES: NumberFormat = { kind: 'percent', decimals: 1, thousands: false };

const isPercent = ({ kind, code }: NumberFormat): boolean => code?.includes('%') ?? kind === 'percent';

/** How shares are written in labels that are to have `format`: in percent whatever it is. */
export function shareFormat(
  parts: readonly LabelPart[],
  format: NumberFormat | null | undefined,
): NumberFormat {
  if (parts.includes('value')) {
    return WHOLE_SHARES;
  }
  return format === undefined ? SHARES : format && isPercent(format) ? format : WHOLE_SHARES;
}

/** Most lines that a step may ask for; with more, the chart chooses the step. */
export const MAX_AXIS_LINES = 200;

export const MAX_LOG_BASE = 1000;

function formatValid(format: NumberFormat | null | undefined): boolean {
  if (format === undefined || format === null) {
    return true;
  }
  return (
    isObject(format) &&
    NUMBER_FORMAT_KINDS.includes(format.kind) &&
    (format.code === undefined || format.code.length <= MAX_FORMAT_CODE_LENGTH) &&
    numberFormatsEqual(format, normalizeNumberFormat(format))
  );
}

const isNumber = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value));

export const axisValid = (axis: LowerAxis): boolean =>
  isObject(axis) &&
  [axis.min, axis.max, axis.step].every(isNumber) &&
  (axis.min === undefined || axis.max === undefined || axis.min < axis.max) &&
  (axis.step === undefined || axis.step > 0) &&
  formatValid(axis.format) &&
  [axis.hidden, axis.reverse, axis.opposite].every(isFlag) &&
  [axis.noLines, axis.minorLines, axis.dates, axis.lines].every(isFlag) &&
  optional(axis.log, within(2, MAX_LOG_BASE)) &&
  optional(axis.unit, (unit) => isNumber(unit) && unit > 1);

/** Whether `list` has at least one of the numbers from 0 to below `end`, each once and in order. */
export const isRising = (list: readonly number[], end: number): boolean =>
  Array.isArray(list) &&
  list.every((n, i) => Number.isInteger(n) && n < end && n > (i === 0 ? -1 : list[i - 1]));

const lookValid = ({ parts, format, place }: LabelLook): boolean =>
  optional(place, (own) => LABEL_PLACES.includes(own)) &&
  (parts === undefined ||
    (Array.isArray(parts) &&
      parts.length > 0 &&
      JSON.stringify(parts) === JSON.stringify(LABEL_PARTS.filter((part) => parts.includes(part))))) &&
  formatValid(format);

export const labelsValid = (labels: ChartLabels, count: number): boolean =>
  isObject(labels) &&
  lookValid(labels) &&
  optional(labels.series, (series) => isRising(series, count) && series.length > 0) &&
  optional(
    labels.own,
    (own) =>
      Array.isArray(own) &&
      own.length <= count &&
      own.every((look) => look === null || (isObject(look) && lookValid(look))),
  );
