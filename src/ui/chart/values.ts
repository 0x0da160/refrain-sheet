// SPDX-License-Identifier: MIT
/** Where the values of a chart with axes are drawn (`plot.ts`): from which one to which, and beside which others. */
import { dateUnitOf, unitAt, type DateUnit } from '../../core/workbook/chart/dates';
import {
  type ChartData,
  type ChartSpec,
  hasDates,
  hasPlaces,
  hasShares,
  isBar,
  labelAt,
  pointColor,
  pointFill,
  reachesEdges,
  seriesOn,
  seriesType,
  stackOf,
  trendsOf,
} from '../../core/workbook/sheet/charts';
import {
  type ChartWords,
  formatNumber,
  formatShare,
  type Frame,
  labelTexts,
  placeName,
  seriesName,
} from './parts';

/** A value where it is drawn: between two places of the value axis. */
export interface Mark {
  /** Null where there is no number, but a stack, an area or a line goes on. */
  value: number | null;
  from: number;
  to: number;
  /** Its part of the category, when the chart shows these. */
  share: number | null;
}

/** The parts of equal width that the lower axis has: one for each category, or for each day, month or year. */
export interface Bands {
  count: number;
  /** How many of them are before the first category: a trend line may begin there. */
  lead: number;
  /** The unit of an axis of days, and the first one it has. */
  days?: { unit: DateUnit; first: number };
}

export interface Drawing {
  spec: ChartSpec;
  data: ChartData;
  /** For each series, a mark for each category. */
  marks: ReadonlyArray<ReadonlyArray<Mark | null>>;
  bands: Bands;
  f: Frame;
  /** Where the labels at the values go: over every mark, each of which is still under the pointer. */
  labels: SVGElement;
  words: ChartWords;
}

/**
 * Where each value is drawn. The series of the chart's own type may be in
 * stacks, one for each value axis, where bars below zero go down from it on
 * their own. An area, and a line in a stack, goes to zero where a value is
 * missing: a gap would be one in those above it too. Other lines do where
 * the chart says so.
 */
export function marksOf(spec: ChartSpec, data: ChartData): Drawing['marks'] {
  const marks: Array<Array<Mark | null>> = data.series.map(() => []);
  const hasPlace = placesOf(spec, data);
  for (const isSecond of [false, true]) {
    const all = seriesOn(spec, data.series.length, isSecond);
    const isShares = hasShares(spec, all);
    const inStack = all.filter((si) => stackOf(spec, seriesType(spec, si)));
    const totals = data.categories.map((_, i) =>
      inStack.reduce((sum, si) => sum + Math.abs(data.series[si].values[i] ?? 0), 0),
    );
    const above = totals.map(() => 0);
    const below = totals.map(() => 0);
    for (const si of all) {
      const type = seriesType(spec, si);
      const isStacked = inStack.includes(si);
      const goesOn = type === 'area' || (!isBar(type) && (isStacked || spec.blanks === 'zero'));
      marks[si] = data.series[si].values.map((value, i) => {
        if ((value === null && !goesOn) || !hasPlace(si, i)) {
          return null;
        }
        if (!isStacked) {
          return { value, from: 0, to: value ?? 0, share: null };
        }
        const share = isShares ? (value ?? 0) / (totals[i] || 1) : null;
        const length = share ?? value ?? 0;
        const stack = isBar(type) && length < 0 ? below : above;
        const from = stack[i];
        stack[i] += length;
        return { value, from, to: stack[i], share };
      });
    }
  }
  return marks;
}

/** Whether the value `i` of the series `si` is somewhere along the lower axis. */
const placesOf =
  (spec: ChartSpec, { series, dates }: ChartData) =>
  (si: number, i: number): boolean =>
    hasPlaces(spec.type) ? series[si].x?.[i] != null : !hasDates(spec) || !dates || dates[i] !== null;

/** The bands of a chart, those that its trend lines go on to included. */
export function bandsOf(spec: ChartSpec, data: ChartData): Bands {
  const unit = hasDates(spec) && data.dates ? dateUnitOf(data.dates) : null;
  const units = unit ? data.dates!.flatMap((day) => (day === null ? [] : [unitAt(day, unit) ?? 0])) : [];
  const [first, last] = [Math.min(...units), Math.max(...units)];
  const beyond = (side: 'forward' | 'backward'): number => {
    const far = Math.max(0, ...trendsOf(spec, data.series.length).map(({ trend }) => trend[side] ?? 0));
    // The half of a band is there anyway.
    return hasPlaces(spec.type) || unit ? 0 : Math.min(MOST_BEYOND, Math.ceil(far - 0.5 - 1e-9));
  };
  const lead = Math.max(0, beyond('backward'));
  const count = units.length > 0 ? last - first + 1 : Math.max(1, data.categories.length);
  return {
    count: count + lead + Math.max(0, beyond('forward')),
    lead,
    ...(unit && units.length > 0 ? { days: { unit, first } } : {}),
  };
}

/** Most categories that a trend line goes on for. */
const MOST_BEYOND = 1000;

/**
 * Where the value `i` of the series `si` is: in the middle of the band of its
 * category, counted in bands from where these begin, but areas go from edge
 * to edge. A point is at a number of the lower axis.
 */
export function placeOf(drawing: Drawing, si: number, i: number): number {
  const { spec, data, bands } = drawing;
  if (hasPlaces(spec.type)) {
    return data.series[si].x?.[i] ?? 0;
  }
  const { days, lead } = bands;
  return inBands(drawing, days ? (unitAt(data.dates![i] ?? 0, days.unit) ?? 0) - days.first : lead + i);
}

/** Where the category or day number `n` of a lower axis is, counted in bands. */
export const inBands = ({ spec, data, bands: { count } }: Drawing, n: number): number =>
  reachesEdges(spec, data.series.length) && count > 1 ? (n / (count - 1)) * count : n + 0.5;

/** What the label at the value `i` of the series `si` says; nothing when it has none. */
export function labelOf({ spec, data, words }: Drawing, si: number, i: number): string {
  const own = labelAt(spec, si, i);
  return typeof own === 'string' ? own : labelTexts(spec, data, si, i, 0, own, words).join(' ');
}

/** What the mark of the value `i` of the series `si` is filled with. */
export function pointPaint({ spec, data, f }: Drawing, si: number, i: number): string {
  const count = data.series.length;
  return f.paint(pointColor(spec, count, si, i), pointFill(spec, count, si, i));
}

/** What the mark of the value `i` of the series `si` says when it is pointed at. */
export function tip({ spec, data, words }: Drawing, si: number, i: number, { value, share }: Mark): string {
  const part = share === null ? '' : ` (${formatShare(share)})`;
  const own = data.series[si];
  const written = formatNumber(value!, own.format, words).trim();
  const place = placeName(spec, data, si, i, words);
  const size = spec.type === 'bubble' && own.sizes ? `, ${formatNumber(own.sizes[i] ?? 0, null, words)}` : '';
  return `${seriesName(data, si, words)}: ${hasPlaces(spec.type) ? `(${place}, ${written}${size})` : `${place} = ${written}${part}`}`;
}
