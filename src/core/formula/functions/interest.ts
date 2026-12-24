// SPDX-License-Identifier: MIT
/**
 * Rates of interest in one form or another, what is paid over several
 * periods of a loan, and prices written with a fraction.
 */
import { type FormulaValue, numberValue } from '../value';
import { type FunctionDef, functionGroup } from './contract';
import { collectNumbers, DIV0_ERR, NUM_ERR, numberOf } from './helpers';
import { interestOf, payment, presentValue } from './financial';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/** The most periods that are added up. */
const MOST_PERIODS = 1_000_000;

for (const name of ['CUMIPMT', 'CUMPRINC'] as const) {
  def({
    name,
    signature: `${name}(rate, nper, pv, start_period, end_period, type)`,
    example: `=${name}(0.03/12, 36, 1000000, 1, 12, 0)`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number', 'number'],
    apply: (rate, periods, pv, start, end, type) => {
      const [first, last] = [Math.ceil(start), Math.floor(end)];
      if (rate <= 0 || periods <= 0 || pv <= 0 || start < 1 || end < start || end > periods) {
        return NUM_ERR;
      }
      if ((type !== 0 && type !== 1) || last - first >= MOST_PERIODS) {
        return NUM_ERR;
      }
      const pmt = payment(rate, periods, pv, 0, type);
      let interest = 0;
      for (let period = first; period <= last; period++) {
        interest += interestOf(rate, period, pmt, pv, type);
      }
      return name === 'CUMIPMT' ? interest : pmt * (last - first + 1) - interest;
    },
  });
}

def({
  name: 'ISPMT',
  signature: 'ISPMT(rate, per, nper, pv)',
  example: '=ISPMT(0.1/12, 1, 36, 8000000)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number'],
  apply: (rate, period, periods, pv) => (periods === 0 ? DIV0_ERR : pv * rate * (period / periods - 1)),
});

def({
  name: 'EFFECT',
  signature: 'EFFECT(nominal_rate, npery)',
  example: '=EFFECT(0.0525, 4)',
  category: 'financial',
  takes: ['number', 'number'],
  apply: (rate, written) => {
    const periods = Math.trunc(written);
    return rate <= 0 || periods < 1 ? NUM_ERR : Math.expm1(periods * Math.log1p(rate / periods));
  },
});

def({
  name: 'NOMINAL',
  signature: 'NOMINAL(effect_rate, npery)',
  example: '=NOMINAL(0.053543, 4)',
  category: 'financial',
  takes: ['number', 'number'],
  apply: (rate, written) => {
    const periods = Math.trunc(written);
    return rate <= 0 || periods < 1 ? NUM_ERR : periods * Math.expm1(Math.log1p(rate) / periods);
  },
});

def({
  name: 'PDURATION',
  signature: 'PDURATION(rate, pv, fv)',
  example: '=PDURATION(0.025, 2000, 2200)',
  category: 'financial',
  takes: ['number', 'number', 'number'],
  apply: (rate, pv, fv) =>
    rate <= 0 || pv <= 0 || fv <= 0 ? NUM_ERR : (Math.log(fv) - Math.log(pv)) / Math.log1p(rate),
});

def({
  name: 'RRI',
  signature: 'RRI(nper, pv, fv)',
  example: '=RRI(96, 10000, 11000)',
  category: 'financial',
  takes: ['number', 'number', 'number'],
  apply: (periods, pv, fv) => (periods <= 0 || pv === 0 ? NUM_ERR : (fv / pv) ** (1 / periods) - 1),
});

/** A price of 1.02 in sixteenths is 1 and 2/16: the digits after the point count the parts. */
for (const [name, toDecimal, example] of [
  ['DOLLARDE', true, 1.02],
  ['DOLLARFR', false, 1.125],
] as const) {
  def({
    name,
    signature: `${name}(${toDecimal ? 'fractional' : 'decimal'}_dollar, fraction)`,
    example: `=${name}(${example}, 16)`,
    category: 'financial',
    takes: ['number', 'number'],
    apply: (price, written) => {
      const parts = Math.trunc(written);
      if (written < 0) {
        return NUM_ERR;
      }
      if (parts === 0) {
        return DIV0_ERR;
      }
      const whole = Math.trunc(price);
      const scale = 10 ** Math.ceil(Math.log10(parts)) / parts;
      return whole + (price - whole) * (toDecimal ? scale : 1 / scale);
    },
  });
}

// ----- Series -----

const series = functionGroup();

series.def({
  name: 'FVSCHEDULE',
  minArgs: 2,
  maxArgs: 2,
  signature: 'FVSCHEDULE(principal, schedule)',
  example: '=FVSCHEDULE(10000, A1:A3)',
  category: 'financial',
  call: (args) => {
    const principal = numberOf(args[0]);
    if (!principal.ok) {
      return principal.error;
    }
    const rates: number[] = [];
    const error = collectNumbers(args[1], rates);
    return error ?? numberValue(rates.reduce((worth, rate) => worth * (1 + rate), principal.n));
  },
});

series.def({
  name: 'MIRR',
  minArgs: 3,
  maxArgs: 3,
  signature: 'MIRR(values, finance_rate, reinvest_rate)',
  example: '=MIRR(A1:A6, 0.1, 0.12)',
  category: 'financial',
  call: (args) => {
    const payments: number[] = [];
    const error = collectNumbers(args[0], payments);
    const [finance, reinvest] = [numberOf(args[1]), numberOf(args[2])];
    if (error || !finance.ok || !reinvest.ok) {
      return error ?? (finance.ok ? (reinvest as { error: FormulaValue }).error : finance.error);
    }
    const last = payments.length - 1;
    const sideOf = (rate: number, sign: 1 | -1): number =>
      presentValue(
        rate,
        payments.map((paid) => (paid * sign > 0 ? paid : 0)),
        (i) => i,
      );
    const paid = sideOf(finance.n, -1);
    const received = sideOf(reinvest.n, 1) * (1 + reinvest.n) ** last;
    return paid === 0 || received === 0 ? DIV0_ERR : numberValue((received / -paid) ** (1 / last) - 1);
  },
});

export const INTEREST_FUNCTIONS: readonly FunctionDef[] = [...defs, ...series.defs];
