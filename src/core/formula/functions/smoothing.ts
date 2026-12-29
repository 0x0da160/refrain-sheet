// SPDX-License-Identifier: MIT
/**
 * Triple exponential smoothing with additive errors, trend and seasons
 * (Holt-Winters): a level, a trend and an index for each part of the season
 * that move a little with every value, by three weights.
 *
 * How the state begins, how it moves, the margins and the weights that are
 * tried follow published results of these functions. How the weights are
 * chosen is not documented anywhere, so a forecast can differ a little; see
 * `knowledge/domains/patterns-groups-and-forecasts.md`.
 */
import { mean } from './samples';

/** How much of each error goes to the level, the trend and the season. */
interface Weights {
  readonly level: number;
  readonly trend: number;
  readonly season: number;
}

/** The state the smoothing begins with; `seasons` is empty when there are none. */
interface Start {
  readonly level: number;
  readonly trend: number;
  readonly seasons: readonly number[];
}

export interface Smoothed {
  readonly weights: Weights;
  /** The state after the last value. */
  readonly level: number;
  readonly trend: number;
  /** The index of each part of the season, that of the next value first. */
  readonly seasons: readonly number[];
  /** Mean absolute error, one step ahead each. */
  readonly mae: number;
  /** Root of the mean squared error. */
  readonly rmse: number;
  /** Mean absolute error over that of repeating the value before. */
  readonly mase: number;
  /** Symmetric mean absolute percentage error, as a fraction. */
  readonly smape: number;
}

/** What the choice of weights goes through, and by what factor the error has to fall for the next one. */
interface Search {
  readonly levels: readonly number[];
  readonly from: number;
  readonly factor: number;
}

const PLAIN: Search = { levels: [0.1, 0.126, 0.251, 0.5, 0.749, 0.874, 0.998], from: 3, factor: 0.99 };
const SEASONAL: Search = {
  levels: [0.002, 0.1, 0.126, 0.251, 0.5, 0.749, 0.874, 0.998],
  from: 2,
  factor: 0.97,
};
const TRENDS = [0.001, 0.249, 0.499, 0.899];
const TREND_FACTOR = 0.95;
const SEASONS = [0.001, 0.125, 0.25, 0.499];

/** The intercept and the slope of the straight line through `values`, by their place. */
function lineThrough(values: readonly number[]): { at: number; slope: number } {
  const middle = (values.length - 1) / 2;
  const average = mean(values);
  let [xy, xx] = [0, 0];
  values.forEach((value, i) => {
    xy += (i - middle) * (value - average);
    xx += (i - middle) ** 2;
  });
  const slope = xx === 0 ? 0 : xy / xx;
  return { at: average - slope * middle, slope };
}

/** The index of each part of the season, by classical decomposition: how far values are from their moving average. */
function seasonsOf(values: readonly number[], season: number): number[] {
  const half = Math.floor(season / 2);
  const isEven = season % 2 === 0;
  const sums = new Float64Array(values.length + 1);
  values.forEach((value, i) => (sums[i + 1] = sums[i] + value));
  const totals = Array.from({ length: season }, () => 0);
  const counts = Array.from({ length: season }, () => 0);
  for (let i = half; i < values.length - half; i++) {
    // Over an even season the two outermost values count half each.
    const around = isEven
      ? sums[i + half] - sums[i - half + 1] + (values[i - half] + values[i + half]) / 2
      : sums[i + half + 1] - sums[i - half];
    totals[i % season] += values[i] - around / season;
    counts[i % season] += 1;
  }
  const indices = totals.map((total, i) => total / counts[i]);
  const middle = mean(indices);
  return indices.map((index) => index - middle);
}

function startOf(values: readonly number[], season: number): Start {
  if (season < 2) {
    const { slope } = lineThrough(values);
    return { level: values[0] - slope, trend: slope, seasons: [] };
  }
  const seasons = seasonsOf(values, season);
  const { at, slope } = lineThrough(values.map((value, i) => value - seasons[i % season]));
  return { level: at - slope, trend: slope, seasons };
}

/** Goes through the values with these weights. */
function smooth(values: readonly number[], start: Start, weights: Weights): Smoothed {
  let { level, trend } = start;
  const seasons = [...start.seasons];
  const count = values.length;
  let [absolute, squared, relative, naive] = [0, 0, 0, 0];
  for (let i = 0; i < count; i++) {
    const part = seasons.length === 0 ? 0 : i % seasons.length;
    const expected = level + trend + (seasons.length === 0 ? 0 : seasons[part]);
    const error = values[i] - expected;
    const size = Math.abs(values[i]) + Math.abs(expected);
    absolute += Math.abs(error);
    squared += error * error;
    relative += size === 0 ? 0 : (2 * Math.abs(error)) / size;
    naive += i === 0 ? 0 : Math.abs(values[i] - values[i - 1]);
    level += trend + weights.level * error;
    trend += weights.trend * error;
    if (seasons.length > 0) {
      seasons[part] += weights.season * error;
    }
  }
  const next = seasons.length === 0 ? 0 : count % seasons.length;
  return {
    weights,
    level,
    trend,
    seasons: [...seasons.slice(next), ...seasons.slice(0, next)],
    mae: absolute / count,
    rmse: Math.sqrt(squared / count),
    mase: absolute === 0 ? 0 : absolute / count / (naive / (count - 1)),
    smape: relative / count,
  };
}

/** From `from`, the way down and then the way up through `choices`, as long as the error falls by enough. */
function walk(choices: number, from: number, factor: number, errorAt: (at: number) => number): number {
  const first = errorAt(from);
  for (const direction of [-1, 1]) {
    let [at, best] = [from, first];
    for (let next = at + direction; next >= 0 && next < choices; next += direction) {
      const error = errorAt(next);
      if (!(error < best * factor)) {
        break;
      }
      [at, best] = [next, error];
    }
    if (at !== from) {
      return at;
    }
  }
  return from;
}

/** The weights that the values are smoothed with. */
function weightsFor(values: readonly number[], start: Start): Weights {
  const isSeasonal = start.seasons.length > 0;
  const { levels, from, factor } = isSeasonal ? SEASONAL : PLAIN;
  const errorOf = (level: number, trend: number, season: number): number =>
    smooth(values, start, { level, trend, season }).mae;
  let [level, season] = [from, 0];
  for (let round = 0; round < (isSeasonal ? 2 : 1); round++) {
    level = walk(levels.length, level, factor, (at) => errorOf(levels[at], TRENDS[0], SEASONS[season]));
    season = isSeasonal
      ? walk(SEASONS.length, season, factor, (at) => errorOf(levels[level], TRENDS[0], SEASONS[at]))
      : 0;
  }
  const chosen = { level: levels[level], season: isSeasonal ? SEASONS[season] : 0 };
  let trend = TRENDS[0];
  let best = errorOf(chosen.level, trend, chosen.season);
  for (const other of TRENDS.slice(1)) {
    const error = other < chosen.level ? errorOf(chosen.level, other, chosen.season) : Infinity;
    if (error < best * TREND_FACTOR) {
      [trend, best] = [other, error];
    }
  }
  return { ...chosen, trend };
}

/**
 * Smooths two values or more. A season of fewer than two values, or one that
 * the values do not go through twice, is none.
 */
export function smoothed(values: readonly number[], season: number): Smoothed {
  const start = startOf(values, values.length >= 2 * season ? season : 0);
  const model = smooth(values, start, weightsFor(values, start));
  // What goes up and down with no season given ends in a trend of the moment; the forecast keeps to the overall one.
  return start.seasons.length === 0 && model.trend * start.trend < 0
    ? { ...model, level: values[values.length - 1], trend: start.trend }
    : model;
}

/** What `at` gives for a whole number of steps, or in between for a part of one. */
function between(steps: number, at: (whole: number) => number): number {
  const whole = Math.floor(steps);
  const part = steps - whole;
  return part === 0 ? at(whole) : at(whole) * (1 - part) + at(whole + 1) * part;
}

/** The forecast `steps` after the last value. */
export function forecastAt(model: Smoothed, steps: number): number {
  const { level, trend, seasons } = model;
  return between(
    steps,
    (ahead) =>
      level +
      ahead * trend +
      (seasons.length === 0 ? 0 : seasons[(ahead - 1 + seasons.length) % seasons.length]),
  );
}

/** The standard deviation of the forecast `steps` after the last value. */
export function deviationAt(model: Smoothed, steps: number): number {
  const { level, trend, season } = model.weights;
  const length = model.seasons.length;
  // The sum of (level + j·trend, and + season where j is a whole number of seasons)² for j below `ahead`.
  const spread = (ahead: number): number => {
    const n = Math.max(ahead - 1, 0);
    const cycles = length === 0 ? 0 : Math.floor(n / length);
    return (
      n * level ** 2 +
      level * trend * n * (n + 1) +
      (trend ** 2 * n * (n + 1) * (2 * n + 1)) / 6 +
      cycles * season * (season + 2 * level) +
      season * trend * length * cycles * (cycles + 1)
    );
  };
  return between(steps, (ahead) => model.rmse * Math.sqrt(1 + spread(ahead)));
}

/** The values go through a season this often at least before it is found. */
const LEAST_CYCLES = 3;
/** The longest season: the hours of a year. */
export const MAX_SEASON = 8760;
/** Steps in the search for a season: about half a second. */
const MAX_STEPS = 300_000_000;
/** How much better the values have to fit with a season than without: what is called very strong evidence. */
const LEAST_GAIN = 10;

/**
 * The number of values after which they repeat, or 0. Of all lengths it is
 * the one that a line and an index for each part of the season fit best, by
 * the Bayesian information criterion, which allows for the number of parts.
 */
export function findSeason(values: readonly number[]): number {
  const count = values.length;
  const longest = Math.min(Math.floor(count / LEAST_CYCLES), MAX_SEASON, Math.floor(MAX_STEPS / count));
  const { at, slope } = lineThrough(values);
  const rest = Float64Array.from(values, (value, i) => value - at - slope * i);
  const without = rest.reduce((sum, value) => sum + value * value, 0);
  const scale = values.reduce((sum, value) => sum + value * value, 0);
  if (!(without > scale * 1e-20)) {
    return 0;
  }
  let [season, best] = [0, -LEAST_GAIN];
  for (let length = 2; length <= longest; length++) {
    const left = Math.max(unexplained(rest, length), without * 1e-15);
    const gain = count * Math.log(left / without) + (length - 1) * Math.log(count);
    if (gain < best) {
      [season, best] = [length, gain];
    }
  }
  return season;
}

/** The sum of squares that a line and an index for each part of a season of `length` leave. */
function unexplained(values: Float64Array, length: number): number {
  const count = values.length;
  let [xx, xy, yy] = [0, 0, 0];
  for (let part = 0; part < length; part++) {
    let [n, sumY, sumXy, squares] = [0, 0, 0, 0];
    for (let i = part; i < count; i += length) {
      const value = values[i];
      sumY += value;
      sumXy += n * value;
      squares += value * value;
      n += 1;
    }
    // Places in steps of one season; those of n cells in a row have these sums.
    xx += (n * (n * n - 1)) / 12;
    xy += sumXy - (sumY * (n - 1)) / 2;
    yy += squares - (sumY * sumY) / n;
  }
  return xx === 0 ? yy : yy - (xy * xy) / xx;
}
