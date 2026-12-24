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

export interface ChartAxis {
  /** The lowest and the highest value of the axis, and the distance between two of its lines. */
  min?: number;
  max?: number;
  step?: number;
  /** How its numbers are written: left out, as in the cells; null: plainly. */
  format?: NumberFormat | null;
  /** Neither its numbers nor its names are shown. */
  hidden?: true;
  /** Without the lines across the chart. */
  noLines?: true;
}

/** The axis of the categories, whose numbers and dates may have a format of their own. */
export type ChartNames = Pick<ChartAxis, 'format' | 'hidden'>;

/** What a label can say, in the order it does. */
export const LABEL_PARTS = ['series', 'category', 'value', 'percent'] as const;
export type LabelPart = (typeof LABEL_PARTS)[number];

export interface ChartLabels {
  /** The numbers of the series that have labels, in order; left out: all. */
  series?: number[];
  /** What the labels say; left out: the value, or in round charts its share. */
  parts?: LabelPart[];
  /** How the numbers in them are written, like {@link ChartAxis.format}. */
  format?: NumberFormat | null;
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

const isObject = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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

const isFlag = (value: unknown): boolean => value === undefined || value === true;
const isNumber = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value));

export const axisValid = (axis: ChartAxis): boolean =>
  isObject(axis) &&
  [axis.min, axis.max, axis.step].every(isNumber) &&
  (axis.min === undefined || axis.max === undefined || axis.min < axis.max) &&
  (axis.step === undefined || axis.step > 0) &&
  formatValid(axis.format) &&
  isFlag(axis.hidden) &&
  isFlag(axis.noLines);

/** Whether `list` has at least one of the numbers from 0 to below `end`, each once and in order. */
export const isRising = (list: readonly number[], end: number): boolean =>
  Array.isArray(list) &&
  list.every((n, i) => Number.isInteger(n) && n < end && n > (i === 0 ? -1 : list[i - 1]));

export const labelsValid = ({ series, parts, format }: ChartLabels, count: number): boolean =>
  (series === undefined || (isRising(series, count) && series.length > 0)) &&
  (parts === undefined ||
    (Array.isArray(parts) &&
      parts.length > 0 &&
      JSON.stringify(parts) === JSON.stringify(LABEL_PARTS.filter((part) => parts.includes(part))))) &&
  formatValid(format);
