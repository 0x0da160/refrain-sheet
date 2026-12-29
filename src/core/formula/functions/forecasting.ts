// SPDX-License-Identifier: MIT
/**
 * The forecasts that take a trend and a season into account, by exponential
 * smoothing (see `./smoothing.ts`), and what they are based on.
 */
import { KeptResults } from '../kept-results';
import { normalInverse } from '../special-functions';
import { toNumber } from '../text-number';
import { flattenGrid, type FormulaValue, numberValue, type ValueGrid } from '../value';
import { type FnArg, functionGroup, type FunctionDef } from './contract';
import { gridOf, NA_ERR, NUM_ERR, numberOf, optionalNumber, VALUE_ERR } from './helpers';
import { deviationAt, findSeason, forecastAt, MAX_SEASON, type Smoothed, smoothed } from './smoothing';
import { AGGREGATION_COUNT, type Series, seriesOf, type TimedValue } from './timeline';

const { defs, def } = functionGroup();

/** The setting of the season for finding it out. */
const FIND_SEASON = 1;

/** The values and what their season is; what is worked out from them is so when it is asked for, once. */
interface History {
  readonly series: Series;
  /** The length of the season that is found in them. */
  season(): number;
  model(season: number): Smoothed;
}

/** What was worked out from one range of values, by its timeline and the settings. */
const kept = new KeptResults<History | FormulaValue>();
/** Numbers for the grids of timelines, which tell them apart in a key. */
const timelines = new WeakMap<ValueGrid, number>();
let timelineCount = 0;

function numberFor(timeline: ValueGrid): number {
  let number = timelines.get(timeline);
  if (number === undefined) {
    number = ++timelineCount;
    timelines.set(timeline, number);
  }
  return number;
}

/** The values with their places in time, or the first error. A row without either is none. */
function timedValues(values: ValueGrid, timeline: ValueGrid): TimedValue[] | FormulaValue {
  const [cells, times] = [flattenGrid(values), flattenGrid(timeline)];
  if (cells.length !== times.length) {
    return NA_ERR;
  }
  const timed: TimedValue[] = [];
  for (let i = 0; i < cells.length; i++) {
    const [cell, time] = [cells[i], times[i]];
    if (cell.type === 'error' || time.type === 'error') {
      return cell.type === 'error' ? cell : time;
    }
    if (time.type === 'empty') {
      if (cell.type !== 'empty') {
        return NUM_ERR;
      }
      continue;
    }
    const at = time.type === 'number' ? time.value : toNumber(time);
    if (at === null || (cell.type !== 'number' && cell.type !== 'empty')) {
      return VALUE_ERR;
    }
    timed.push({ time: at, value: cell.type === 'number' ? cell.value : null });
  }
  return timed;
}

function historyOf(timed: TimedValue[] | FormulaValue, completes: boolean, aggregation: number) {
  if (!Array.isArray(timed)) {
    return timed;
  }
  const series = seriesOf(timed, aggregation, completes);
  if (!series) {
    return NUM_ERR;
  }
  let found: number | undefined;
  const models = new Map<number, Smoothed>();
  const history: History = {
    series,
    season: () => (found ??= findSeason(series.values)),
    model: (setting) => {
      const season = setting === FIND_SEASON ? history.season() : setting;
      const model = models.get(season) ?? smoothed(series.values, season);
      models.set(season, model);
      return model;
    },
  };
  return history;
}

/** The arguments every one of these functions has, by their index. */
interface Places {
  readonly values: number;
  readonly completion: number;
  readonly season?: number;
}

/** The values, the timeline and the settings of a call, or an error. */
function readHistory(
  args: readonly FnArg[],
  { values, completion, season }: Places,
): { history: History; season: number } | FormulaValue {
  const cells = gridOf(args[values]);
  const timeline = gridOf(args[values + 1]);
  if (!cells.ok || !timeline.ok) {
    return cells.ok ? (timeline as { error: FormulaValue }).error : cells.error;
  }
  const length = season === undefined ? null : optionalNumber(args, season, FIND_SEASON);
  const completes = optionalNumber(args, completion, 1);
  const aggregation = optionalNumber(args, completion + 1, 1);
  for (const setting of [length, completes, aggregation]) {
    if (setting?.ok === false) {
      return setting.error;
    }
  }
  const setting = length?.ok ? length.n : FIND_SEASON;
  const [completing, combining] = [completes, aggregation].map((read) => (read.ok ? Math.trunc(read.n) : 0));
  if (
    !Number.isInteger(setting) ||
    setting < 0 ||
    setting > MAX_SEASON ||
    ![0, 1].includes(completing) ||
    combining < 1 ||
    combining > AGGREGATION_COUNT
  ) {
    return NUM_ERR;
  }
  const key = `${numberFor(timeline.grid)} ${completing} ${combining}`;
  const history = kept.of(cells.grid, key, () =>
    historyOf(timedValues(cells.grid, timeline.grid), completing === 1, combining),
  );
  return 'series' in history ? { history, season: setting } : history;
}

/** The first argument: how many steps after the last value a time is. Before it, there is no forecast. */
function stepsAhead(target: FnArg, { stepsTo }: Series): number | FormulaValue {
  const time = numberOf(target);
  if (!time.ok) {
    return time.error;
  }
  const steps = stepsTo(time.n);
  return steps >= 0 ? steps : NUM_ERR;
}

def({
  name: 'FORECAST.ETS',
  minArgs: 3,
  maxArgs: 6,
  signature: 'FORECAST.ETS(target_date, values, timeline, [seasonality], [data_completion], [aggregation])',
  example: '=FORECAST.ETS(A14, B2:B13, A2:A13)',
  category: 'statistics',
  perCell: (argument) => argument === 0 || argument > 2,
  call: (args) => {
    const read = readHistory(args, { values: 1, season: 3, completion: 4 });
    if (!('history' in read)) {
      return read;
    }
    const steps = stepsAhead(args[0], read.history.series);
    return typeof steps === 'number'
      ? numberValue(forecastAt(read.history.model(read.season), steps))
      : steps;
  },
});

def({
  name: 'FORECAST.ETS.CONFINT',
  minArgs: 3,
  maxArgs: 7,
  signature:
    'FORECAST.ETS.CONFINT(target_date, values, timeline, [confidence_level], [seasonality], [data_completion], [aggregation])',
  example: '=FORECAST.ETS.CONFINT(A14, B2:B13, A2:A13, 0.95)',
  category: 'statistics',
  perCell: (argument) => argument === 0 || argument > 2,
  call: (args) => {
    const read = readHistory(args, { values: 1, season: 4, completion: 5 });
    if (!('history' in read)) {
      return read;
    }
    const steps = stepsAhead(args[0], read.history.series);
    const confidence = optionalNumber(args, 3, 0.95);
    if (typeof steps !== 'number' || !confidence.ok) {
      return typeof steps === 'number' ? (confidence as { error: FormulaValue }).error : steps;
    }
    return confidence.n > 0 && confidence.n < 1
      ? numberValue(
          normalInverse((1 + confidence.n) / 2) * deviationAt(read.history.model(read.season), steps),
        )
      : NUM_ERR;
  },
});

def({
  name: 'FORECAST.ETS.SEASONALITY',
  minArgs: 2,
  maxArgs: 4,
  signature: 'FORECAST.ETS.SEASONALITY(values, timeline, [data_completion], [aggregation])',
  example: '=FORECAST.ETS.SEASONALITY(B2:B37, A2:A37)',
  category: 'statistics',
  perCell: (argument) => argument > 1,
  call: (args) => {
    const read = readHistory(args, { values: 0, completion: 2 });
    return 'history' in read ? numberValue(read.history.season()) : read;
  },
});

/** The results of `FORECAST.ETS.STAT`, by their number from 1. */
const STATISTICS: ReadonlyArray<(model: Smoothed) => number> = [
  ({ weights }) => weights.level,
  ({ weights }) => weights.trend,
  ({ weights }) => weights.season,
  ({ mase }) => mase,
  ({ smape }) => smape,
  ({ mae }) => mae,
  ({ rmse }) => rmse,
];
/** The one after these: the step of the timeline, which needs no model. */
const STEP = STATISTICS.length + 1;

def({
  name: 'FORECAST.ETS.STAT',
  minArgs: 3,
  maxArgs: 6,
  signature:
    'FORECAST.ETS.STAT(values, timeline, statistic_type, [seasonality], [data_completion], [aggregation])',
  example: '=FORECAST.ETS.STAT(B2:B37, A2:A37, 7)',
  category: 'statistics',
  perCell: (argument) => argument > 1,
  call: (args) => {
    const read = readHistory(args, { values: 0, season: 3, completion: 4 });
    const type = numberOf(args[2]);
    if (!('history' in read) || !type.ok) {
      return 'history' in read ? (type as { error: FormulaValue }).error : read;
    }
    const which = Math.trunc(type.n);
    if (which === STEP) {
      return numberValue(read.history.series.step);
    }
    const statistic = STATISTICS[which - 1];
    return statistic ? numberValue(statistic(read.history.model(read.season))) : NUM_ERR;
  },
});

export const FORECASTING_FUNCTIONS: readonly FunctionDef[] = defs;
