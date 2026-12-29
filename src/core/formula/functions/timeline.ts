// SPDX-License-Identifier: MIT
/**
 * Values on a timeline: put in order, one for each step, with those of one
 * point brought together and the missing ones completed.
 */
import { addMonths, daysInMonth, serialToParts } from '../date';

/** One value and its place in time; null where the cell is empty. */
export interface TimedValue {
  readonly time: number;
  readonly value: number | null;
}

export interface Series {
  /** One value for each step, without a gap. */
  readonly values: readonly number[];
  /** The step in the unit of the timeline; of months, the days from the first point to the next. */
  readonly step: number;
  /** How many steps after the last point a time is. */
  readonly stepsTo: (time: number) => number;
}

/** What is done with several values of one point, by its number. */
const AGGREGATIONS: ReadonlyArray<(values: number[]) => number> = [
  (values) => sum(values) / values.length,
  // The numbers, and the cells that are not empty: the same here.
  (values) => values.length,
  (values) => values.length,
  (values) => values.reduce((most, value) => Math.max(most, value), -Infinity),
  (values) => {
    values.sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    return values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  },
  (values) => values.reduce((least, value) => Math.min(least, value), Infinity),
  (values) => sum(values),
];
export const AGGREGATION_COUNT = AGGREGATIONS.length;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** The share of the points that can be without a value. */
const MOST_MISSING = 0.3;
/** By how much of a step a point can be off, for times of day that are not exact. */
const OFF = 1e-3;
/** The fewest days in a month. */
const SHORTEST_MONTH = 28;

/** The points in order, each once, with one value or none. */
function pointsOf(timed: readonly TimedValue[], aggregation: number): TimedValue[] {
  const points: TimedValue[] = [];
  const inOrder = [...timed].sort((a, b) => a.time - b.time);
  for (let i = 0; i < inOrder.length;) {
    const { time } = inOrder[i];
    const values: number[] = [];
    for (; i < inOrder.length && inOrder[i].time === time; i++) {
      const { value } = inOrder[i];
      if (value !== null) {
        values.push(value);
      }
    }
    points.push({
      time,
      value: values.length === 0 ? null : AGGREGATIONS[aggregation - 1](values),
    });
  }
  return points;
}

/** Where the points are, in steps from the first one. */
interface Places {
  readonly places: readonly number[];
  readonly step: number;
  readonly stepsTo: (time: number) => number;
}

/** Points that are a whole number of steps apart. */
function evenPlaces(times: readonly number[]): Places | null {
  const gaps = times.slice(1).map((time, i) => time - times[i]);
  const least = gaps.reduce((a, b) => Math.min(a, b), Infinity);
  const places = [0];
  for (const gap of gaps) {
    const steps = Math.round(gap / least);
    if (Math.abs(gap / least - steps) > OFF) {
      return null;
    }
    places.push(places[places.length - 1] + steps);
  }
  const last = times[times.length - 1];
  const step = (last - times[0]) / places[places.length - 1];
  // A time that is a whole number of steps away counts as just that.
  const stepsTo = (time: number): number => {
    const steps = (time - last) / step;
    return Math.abs(steps - Math.round(steps)) < OFF ? Math.round(steps) : steps;
  };
  return { places, step, stepsTo };
}

/**
 * Points a whole number of months apart, on one day of the month or, for one
 * that a month does not have, on its last day. With `strictly`, all are on
 * one day or all are the last of their month: other numbers can be so by chance.
 */
function monthPlaces(times: readonly number[], strictly: boolean): Places | null {
  const dates = times.map((time) => (Number.isInteger(time) ? serialToParts(time) : null));
  const day = dates.reduce((latest, date) => Math.max(latest, date?.day ?? 0), 0);
  const months: number[] = [];
  let [sameDay, lastDay] = [true, true];
  for (const date of dates) {
    if (!date || date.day !== Math.min(day, daysInMonth(date.year, date.month))) {
      return null;
    }
    sameDay &&= date.day === day;
    lastDay &&= date.day === daysInMonth(date.year, date.month);
    months.push(date.year * 12 + date.month);
  }
  if (strictly && !sameDay && !lastDay) {
    return null;
  }
  const even = evenPlaces(months);
  if (!even) {
    return null;
  }
  const last = months[months.length - 1];
  /** The day of the series in a month, counted as `months` is. */
  const dayIn = (month: number): number => {
    const year = Math.floor((month - 1) / 12);
    const first = addMonths(times[0], month - months[0]) ?? NaN;
    const date = serialToParts(first);
    return date ? first - date.day + Math.min(day, daysInMonth(year, month - year * 12)) : NaN;
  };
  const stepsTo = (time: number): number => {
    const date = serialToParts(time);
    if (!date) {
      return NaN;
    }
    // Between two days of the series, by the share of the days that have gone.
    const month = date.year * 12 + date.month;
    const from = dayIn(month) <= time ? month : month - 1;
    const share = (time - dayIn(from)) / (dayIn(from + 1) - dayIn(from));
    return (from + share - last) / even.step;
  };
  return { places: even.places, step: dayIn(months[0] + even.step) - times[0], stepsTo };
}

function placesOf(times: readonly number[]): Places | null {
  const mayBeMonths = times.slice(1).every((time, i) => time - times[i] >= SHORTEST_MONTH);
  return (
    (mayBeMonths ? monthPlaces(times, true) : null) ??
    evenPlaces(times) ??
    (mayBeMonths ? monthPlaces(times, false) : null)
  );
}

/**
 * The series of these values, or null when the points are not at even steps,
 * are fewer than two, or too many have no value. One that is missing is the
 * average of its neighbours, or 0 when `completes` is false.
 */
export function seriesOf(
  timed: readonly TimedValue[],
  aggregation: number,
  completes: boolean,
): Series | null {
  const points = pointsOf(timed, aggregation);
  const places = points.length < 2 ? null : placesOf(points.map(({ time }) => time));
  if (!places) {
    return null;
  }
  const count = places.places[points.length - 1] + 1;
  const known = points.filter(({ value }) => value !== null).length;
  if (count - known > count * MOST_MISSING) {
    return null;
  }
  const values: Array<number | null> = Array.from({ length: count }, () => null);
  points.forEach(({ value }, i) => (values[places.places[i]] = value));
  return { ...places, values: completes ? completed(values) : values.map((value) => value ?? 0) };
}

/** Each missing value as the average of the nearest ones on both sides, or the one there is at an end. */
function completed(values: ReadonlyArray<number | null>): number[] {
  const after: Array<number | null> = [...values];
  for (let i = values.length - 2; i >= 0; i--) {
    after[i] = values[i] ?? after[i + 1];
  }
  let before: number | null = null;
  return values.map((value, i) => {
    before = value ?? before;
    const [left, right] = [before ?? after[i], after[i] ?? before];
    return value ?? (left! + right!) / 2;
  });
}
