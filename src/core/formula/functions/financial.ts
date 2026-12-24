// SPDX-License-Identifier: MIT
/**
 * Loans, savings and series of payments.
 *
 * Money paid out is below 0 and money received above it. In every function
 * of a loan the balances and payments satisfy one equation:
 * `pv·gⁿ + pmt·(1 + rate·type)·(gⁿ − 1)/rate + fv = 0` with `g = 1 + rate`,
 * or `pv + pmt·n + fv = 0` when the rate is 0. `type` is 1 when a payment is
 * at the start of its period.
 */
import { type FormulaValue, numberValue } from '../value';
import { type FnArg, type FunctionDef, functionGroup } from './contract';
import { collectNumbers, DIV0_ERR, NUM_ERR, numberOf, optionalNumber } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/** The growth of 1 over `periods`, and what payments of 1 grow to in them. */
function growth(rate: number, periods: number, type: number): { factor: number; paid: number } {
  if (rate === 0) {
    return { factor: 1, paid: periods };
  }
  // By way of `gⁿ − 1`, which keeps its digits also when the rate is near 0. Below −1 there is no logarithm.
  const grown = rate > -1 ? Math.expm1(periods * Math.log1p(rate)) : (1 + rate) ** periods - 1;
  return { factor: grown + 1, paid: ((1 + (type === 0 ? 0 : rate)) * grown) / rate };
}

export function payment(rate: number, periods: number, pv: number, fv: number, type: number): number {
  const { factor, paid } = growth(rate, periods, type);
  return -(pv * factor + fv) / paid;
}

function futureValue(rate: number, periods: number, pmt: number, pv: number, type: number): number {
  const { factor, paid } = growth(rate, periods, type);
  return -(pv * factor + pmt * paid);
}

def({
  name: 'PMT',
  signature: 'PMT(rate, nper, pv, [fv], [type])',
  example: '=PMT(0.03/12, 36, 1000000)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number?', 'number?'],
  apply: (rate, periods, pv, fv = 0, type = 0) =>
    periods === 0 ? NUM_ERR : payment(rate, periods, pv, fv, type),
});

def({
  name: 'FV',
  signature: 'FV(rate, nper, pmt, [pv], [type])',
  example: '=FV(0.01/12, 120, -30000)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number?', 'number?'],
  apply: (rate, periods, pmt, pv = 0, type = 0) => futureValue(rate, periods, pmt, pv, type),
});

def({
  name: 'PV',
  signature: 'PV(rate, nper, pmt, [fv], [type])',
  example: '=PV(0.03/12, 36, -30000)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number?', 'number?'],
  apply: (rate, periods, pmt, fv = 0, type = 0) => {
    const { factor, paid } = growth(rate, periods, type);
    return -(fv + pmt * paid) / factor;
  },
});

def({
  name: 'NPER',
  signature: 'NPER(rate, pmt, pv, [fv], [type])',
  example: '=NPER(0.03/12, -30000, 1000000)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number?', 'number?'],
  apply: (rate, pmt, pv, fv = 0, type = 0) => {
    if (rate === 0) {
      return pmt === 0 ? NUM_ERR : -(pv + fv) / pmt;
    }
    const each = (pmt * (1 + (type === 0 ? 0 : rate))) / rate;
    return Math.log((each - fv) / (each + pv)) / Math.log(1 + rate);
  },
});

/**
 * The interest in the payment of a period, on what is owed after the ones
 * before it. Paid at the start of the period, it is one period less, and none
 * the first time.
 */
export function interestOf(rate: number, period: number, pmt: number, pv: number, type: number): number {
  const owed = futureValue(rate, period - 1, pmt, pv, type);
  return type === 0 ? owed * rate : period === 1 ? 0 : (owed * rate) / (1 + rate);
}

for (const name of ['IPMT', 'PPMT'] as const) {
  def({
    name,
    signature: `${name}(rate, per, nper, pv, [fv], [type])`,
    example: `=${name}(0.03/12, 1, 36, 1000000)`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number?', 'number?'],
    apply: (rate, period, periods, pv, fv = 0, type = 0) => {
      if (period < 1 || period > periods) {
        return NUM_ERR;
      }
      const pmt = payment(rate, periods, pv, fv, type);
      const interest = interestOf(rate, period, pmt, pv, type);
      return name === 'IPMT' ? interest : pmt - interest;
    },
  });
}

def({
  name: 'SLN',
  signature: 'SLN(cost, salvage, life)',
  example: '=SLN(500000, 50000, 5)',
  category: 'financial',
  takes: ['number', 'number', 'number'],
  apply: (cost, salvage, life) => (life === 0 ? DIV0_ERR : (cost - salvage) / life),
});

// ----- Rates, found by trying -----

/** How close two steps must be for a rate, and how many to try before halving instead. */
const NEAR = 1e-12;
const STEPS = 30;
const HALVINGS = 60;
/** Digits of a rate that are kept: those after them are left over from trying, and differ between browsers. */
const RATE_DIGITS = 13;
/** Between two of these a rate is looked for by halving. */
const RATES = [-0.99, -0.9, -0.5, -0.1, 0, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 100];

/** A rate above -1 at which `value` is 0, or null when none is found. */
function findRate(value: (rate: number) => number, guess: number): number | null {
  const rate = tryRates(value, guess);
  return rate === null ? null : Number(rate.toPrecision(RATE_DIGITS));
}

/**
 * {@link findRate} with every digit: Newton's steps from `guess` and, when
 * they leave the range or do not settle, halving between two rates at which
 * the values have different signs.
 */
function tryRates(value: (rate: number) => number, guess: number): number | null {
  let rate = guess;
  for (let i = 0; i < STEPS; i++) {
    const at = value(rate);
    const width = Math.max(1e-7, Math.abs(rate) * 1e-7);
    const next = rate - (at * width) / (value(rate + width) - at);
    if (!Number.isFinite(next) || next <= -1) {
      break;
    }
    if (Math.abs(next - rate) <= NEAR * Math.max(1, Math.abs(next))) {
      return next;
    }
    rate = next;
  }
  const signs = RATES.map((tried) => Math.sign(value(tried)));
  const found = signs.findIndex((sign, i) => i > 0 && sign * signs[i - 1] <= 0);
  if (found === -1) {
    return null;
  }
  let [low, high] = [RATES[found - 1], RATES[found]];
  for (let i = 0; i < HALVINGS; i++) {
    const middle = (low + high) / 2;
    if (Math.sign(value(middle)) === signs[found]) {
      high = middle;
    } else {
      low = middle;
    }
  }
  return (low + high) / 2;
}

def({
  name: 'RATE',
  signature: 'RATE(nper, pmt, pv, [fv], [type], [guess])',
  example: '=RATE(36, -30000, 1000000)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number?', 'number?', 'number?'],
  apply: (periods, pmt, pv, fv = 0, type = 0, guess = 0.1) => {
    if (periods <= 0 || guess <= -1) {
      return NUM_ERR;
    }
    const left = (rate: number): number => {
      const { factor, paid } = growth(rate, periods, type);
      return fv + pv * factor + pmt * paid;
    };
    return findRate(left, guess) ?? NUM_ERR;
  },
});

const series = functionGroup();

/** What payments at `times` (in periods, or in years) are worth at time 0. */
export function presentValue(
  rate: number,
  payments: readonly number[],
  times: (i: number) => number,
): number {
  return payments.reduce((sum, paid, i) => sum + paid / (1 + rate) ** times(i), 0);
}

series.def({
  name: 'NPV',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'NPV(rate, value1, …)',
  example: '=NPV(0.05, A1:A5)',
  category: 'financial',
  call: (args) => {
    const rate = numberOf(args[0]);
    if (!rate.ok) {
      return rate.error;
    }
    const payments: number[] = [];
    for (const arg of args.slice(1)) {
      const error = collectNumbers(arg, payments);
      if (error) {
        return error;
      }
    }
    // The first payment is one period away.
    return rate.n === -1 ? DIV0_ERR : numberValue(presentValue(rate.n, payments, (i) => i + 1));
  },
});

/** The rate at which payments are worth 0 together; there is one only when some are paid and some received. */
function rateOfReturn(
  payments: readonly number[],
  times: (i: number) => number,
  guess: number,
): FormulaValue {
  if (guess <= -1 || !payments.some((paid) => paid > 0) || !payments.some((paid) => paid < 0)) {
    return NUM_ERR;
  }
  const rate = findRate((tried) => presentValue(tried, payments, times), guess);
  return rate === null ? NUM_ERR : numberValue(rate);
}

series.def({
  name: 'IRR',
  minArgs: 1,
  maxArgs: 2,
  signature: 'IRR(values, [guess])',
  example: '=IRR(A1:A5)',
  category: 'financial',
  call: (args) => {
    const payments: number[] = [];
    const error = collectNumbers(args[0], payments);
    if (error) {
      return error;
    }
    const guess = optionalNumber(args, 1, 0.1);
    return guess.ok ? rateOfReturn(payments, (i) => i, guess.n) : guess.error;
  },
});

/** Payments and the years from the first one to each, or an error. */
function datedPayments(values: FnArg, dates: FnArg): { payments: number[]; years: number[] } | FormulaValue {
  const payments: number[] = [];
  const days: number[] = [];
  const error = collectNumbers(values, payments) ?? collectNumbers(dates, days);
  if (error) {
    return error;
  }
  const whole = days.map(Math.floor);
  return payments.length === 0 || payments.length !== days.length || whole.some((day) => day < whole[0])
    ? NUM_ERR
    : { payments, years: whole.map((day) => (day - whole[0]) / 365) };
}

series.def({
  name: 'XNPV',
  minArgs: 3,
  maxArgs: 3,
  signature: 'XNPV(rate, values, dates)',
  example: '=XNPV(0.05, A1:A5, B1:B5)',
  category: 'financial',
  call: (args) => {
    const rate = numberOf(args[0]);
    if (!rate.ok) {
      return rate.error;
    }
    const dated = datedPayments(args[1], args[2]);
    if (!('years' in dated)) {
      return dated;
    }
    return rate.n <= -1 ? NUM_ERR : numberValue(presentValue(rate.n, dated.payments, (i) => dated.years[i]));
  },
});

series.def({
  name: 'XIRR',
  minArgs: 2,
  maxArgs: 3,
  signature: 'XIRR(values, dates, [guess])',
  example: '=XIRR(A1:A5, B1:B5)',
  category: 'financial',
  call: (args) => {
    const dated = datedPayments(args[0], args[1]);
    if (!('years' in dated)) {
      return dated;
    }
    const guess = optionalNumber(args, 2, 0.1);
    return guess.ok ? rateOfReturn(dated.payments, (i) => dated.years[i], guess.n) : guess.error;
  },
});

export const FINANCIAL_FUNCTIONS: readonly FunctionDef[] = [...defs, ...series.defs];
