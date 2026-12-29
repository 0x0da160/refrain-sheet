// SPDX-License-Identifier: MIT
/**
 * What something bought loses in value over the years of its use.
 */
import { isValidSerial } from '../date';
import type { FunctionDef } from './contract';
import { basisOf, daysBetween, daysInYear } from './day-count';
import { NUM_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/** The most periods that are gone through one by one. */
const MOST_PERIODS = 100_000;

def({
  name: 'SYD',
  signature: 'SYD(cost, salvage, life, per)',
  example: '=SYD(30000, 7500, 10, 1)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number'],
  apply: (cost, salvage, life, period) =>
    life <= 0 || period < 1 || period > life || salvage < 0
      ? NUM_ERR
      : ((cost - salvage) * (life - period + 1) * 2) / (life * (life + 1)),
});

def({
  name: 'DB',
  signature: 'DB(cost, salvage, life, period, [month])',
  example: '=DB(1000000, 100000, 6, 1, 7)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number', 'number?'],
  apply: (cost, salvage, lifeWritten, periodWritten, monthWritten = 12) => {
    const [life, period, month] = [lifeWritten, periodWritten, monthWritten].map(Math.trunc);
    const last = month === 12 ? life : life + 1;
    if (cost < 0 || salvage < 0 || life <= 0 || life > MOST_PERIODS || month < 1 || month > 12) {
      return NUM_ERR;
    }
    if (period < 1 || period > last) {
      return NUM_ERR;
    }
    if (cost === 0) {
      return 0;
    }
    // The rate has three decimals, by definition.
    const rate = Math.round((1 - (salvage / cost) ** (1 / life)) * 1000) / 1000;
    let lost = (cost * rate * month) / 12;
    let before = 0;
    for (let i = 2; i <= period; i++) {
      before += lost;
      // The first year began in a month, and the last one has the rest of them.
      lost = (cost - before) * rate * (i > life ? (12 - month) / 12 : 1);
    }
    return lost;
  },
});

/** What is lost in one period when each takes the same share of what is left, down to the salvage value. */
function declining(cost: number, salvage: number, life: number, period: number, factor: number): number {
  const rate = Math.min(1, factor / life);
  const before = rate === 1 && period === 1 ? cost : cost * (1 - rate) ** (period - 1);
  const after = cost * (1 - rate) ** period;
  return Math.max(0, before - Math.max(after, salvage));
}

def({
  name: 'DDB',
  signature: 'DDB(cost, salvage, life, period, [factor])',
  example: '=DDB(2400, 300, 10, 1)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number', 'number?'],
  apply: (cost, salvage, life, period, factor = 2) =>
    cost < 0 || salvage < 0 || life <= 0 || period <= 0 || period > life || factor <= 0
      ? NUM_ERR
      : declining(cost, salvage, life, period, factor),
});

/**
 * What is lost from `start` to `end`: by the same share of what is left and,
 * from where that is more, by an equal part of it in every period that
 * remains. A start within a period divides all of them there: 2.5 has the
 * periods up to 0.5, 1.5, 2.5, and so on.
 */
function lostBetween(
  start: number,
  end: number,
  [cost, salvage, life, factor]: readonly [number, number, number, number],
  straight: boolean,
): number {
  const before = Math.ceil(start);
  const first = start === before ? 1 : start + 1 - before;
  let [lost, own] = [0, 0];
  for (let n = 0, at = 0; at < end; n++, at = first + n - 1) {
    const left = Math.max(0, cost - salvage - lost);
    const share = Math.min(left, ((cost - lost) * factor) / life);
    const equal = left / (life - at);
    // The first period and the last can be taken in part only.
    const part = Math.min(1, first + n - at, end - at);
    const now = Math.min(left, (straight ? Math.max(share, equal) : share) * part);
    lost += now;
    if (n >= before) own += now;
  }
  return own;
}

def({
  name: 'VDB',
  signature: 'VDB(cost, salvage, life, start_period, end_period, [factor], [no_switch])',
  example: '=VDB(2400, 300, 10, 0, 1)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number', 'number', 'number?', 'boolean?'],
  apply: (cost, salvage, life, start, end, factor = 2, noSwitch = false) => {
    if (cost < 0 || salvage < 0 || life <= 0 || start < 0 || end < start || end > life || factor < 0) {
      return NUM_ERR;
    }
    if (end > MOST_PERIODS) {
      return NUM_ERR;
    }
    return lostBetween(start, end, [cost, salvage, life, factor], !noSwitch);
  },
});

// ----- By the French rules -----

/** What the first period, from the purchase to its end, is of a year; null when a date or the basis is wrong. */
function firstPart(purchased: number, first: number, basisWritten: number): number | null {
  const basis = basisOf(basisWritten);
  const [from, to] = [Math.floor(purchased), Math.floor(first)];
  if (basis === null || basis === 2 || !isValidSerial(from) || !isValidSerial(to) || from > to) {
    return null;
  }
  return daysBetween(from, to, basis) / daysInYear(from, to, basis);
}

const FRENCH = ['number', 'number', 'number', 'number', 'number', 'number', 'number?'] as const;

def({
  name: 'AMORLINC',
  signature: 'AMORLINC(cost, date_purchased, first_period, salvage, period, rate, [basis])',
  example: '=AMORLINC(2400, A1, B1, 300, 1, 0.15, 1)',
  category: 'financial',
  takes: FRENCH,
  apply: (cost, purchased, first, salvage, periodWritten, rate, basis = 0) => {
    const part = firstPart(purchased, first, basis);
    const period = Math.trunc(periodWritten);
    if (part === null || cost < 0 || salvage < 0 || salvage > cost || period < 0 || rate <= 0) {
      return NUM_ERR;
    }
    const each = cost * rate;
    const begun = each * (part === 0 ? 1 : part);
    // What is left of the value after the periods before this one is the most it can lose.
    const left = cost - salvage - (period === 0 ? 0 : begun + each * (period - 1));
    return Math.max(0, Math.min(period === 0 ? begun : each, left));
  },
});

def({
  name: 'AMORDEGRC',
  signature: 'AMORDEGRC(cost, date_purchased, first_period, salvage, period, rate, [basis])',
  example: '=AMORDEGRC(2400, A1, B1, 300, 1, 0.15, 1)',
  category: 'financial',
  takes: FRENCH,
  apply: (cost, purchased, first, salvage, periodWritten, rate, basis = 0) => {
    const part = firstPart(purchased, first, basis);
    const period = Math.trunc(periodWritten);
    if (part === null || cost < 0 || salvage < 0 || salvage > cost || period < 0 || rate <= 0) {
      return NUM_ERR;
    }
    if (period > MOST_PERIODS) {
      return 0;
    }
    // The longer the life, the faster it loses its value at first.
    const life = 1 / rate;
    const faster = rate * (life < 3 ? 1 : life < 5 ? 1.5 : life <= 6 ? 2 : 2.5);
    let lost = Math.round((part === 0 ? 1 : part) * faster * cost);
    let worth = cost - lost;
    let left = worth - salvage;
    for (let i = 0; i < period; i++) {
      lost = Math.round(faster * worth);
      left -= lost;
      if (left < 0) {
        // The last two periods share what is left.
        return period - i <= 1 ? Math.round(worth * 0.5) : 0;
      }
      worth -= lost;
    }
    return lost;
  },
});

export const DEPRECIATION_FUNCTIONS: readonly FunctionDef[] = defs;
