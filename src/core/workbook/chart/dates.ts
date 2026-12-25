// SPDX-License-Identifier: MIT
/** Where the days of a chart are along an axis of these (`ChartNames.dates` in `src/core/workbook/chart/axes.ts`). */
import { addMonths, serialToParts } from '../../formula/date';

/** What such an axis counts in. */
export type DateUnit = 'days' | 'months' | 'years';

/** The unit that keeps `dates` apart: months when no two days are in the same one, and so on. */
export function dateUnitOf(dates: ReadonlyArray<number | null>): DateUnit {
  const days = [...new Set(dates.flatMap((day) => (day === null ? [] : [Math.floor(day)])))].sort(
    (a, b) => a - b,
  );
  const least = days
    .slice(1)
    .reduce((shortest, day, i) => Math.min(shortest, day - days[i]), days.length > 1 ? Infinity : 0);
  return least >= 365 ? 'years' : least >= 28 ? 'months' : 'days';
}

/** The number of the unit that `day` is in; null for a number that is no day. */
export function unitAt(day: number, unit: DateUnit): number | null {
  const parts = unit === 'days' ? null : serialToParts(day);
  return unit === 'days'
    ? Math.floor(day)
    : parts && (unit === 'years' ? parts.year : parts.year * 12 + parts.month - 1);
}

/** The day that is `count` units after `day`; null when there is no such day. */
export const dayAfter = (day: number, count: number, unit: DateUnit): number | null =>
  unit === 'days' ? day + count : addMonths(day, unit === 'years' ? count * 12 : count);
