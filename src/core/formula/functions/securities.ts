// SPDX-License-Identifier: MIT
/**
 * Prices and yields of bonds, bills and other securities, per 100 of face value.
 */
import { isValidSerial } from '../date';
import { whereReached } from '../special-functions';
import type { FormulaValue } from '../value';
import type { FunctionDef } from './contract';
import { type Coupon, couponAt, couponDays, paymentDate, termsOf } from './coupons';
import { type Basis, basisOf, daysBetween, daysInYear } from './day-count';
import { NUM_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

// ----- Bonds that pay interest -----

/** Payments of `each` that are `first`, `first + 1`, … periods away, and the redemption with the last one. */
interface Payments {
  readonly each: number;
  readonly count: number;
  readonly first: number;
  readonly redemption: number;
}

/** What payments are worth now when a period brings `rate`. */
function worthOf({ each, count, first, redemption }: Payments, rate: number): number {
  const kept = 1 / (1 + rate);
  // The sum of a series: count payments, each worth `kept` times the one before.
  const sum =
    Math.abs(rate) < 1e-9 ? count * kept ** first : (kept ** first * (1 - kept ** count)) / (1 - kept);
  return each * sum + redemption * kept ** (first + count - 1);
}

/** What a bond costs without the interest that has already built up. */
function bondPrice(bond: Payments & { accrued: number }, rate: number): number {
  const { each, count, first, redemption, accrued } = bond;
  // With one payment left the interest is not compounded.
  return count === 1 ? (each + redemption) / (1 + first * rate) - accrued : worthOf(bond, rate) - accrued;
}

function bondOf(
  coupon: Coupon,
  settlement: number,
  {
    rate,
    redemption,
    frequency,
    basis,
  }: { rate: number; redemption: number; frequency: number; basis: Basis },
): Payments & { accrued: number } {
  const { all, before } = couponDays(coupon, settlement, frequency, basis);
  const each = (100 * rate) / frequency;
  return {
    each,
    count: coupon.left,
    first: (all - before) / all,
    redemption,
    accrued: (each * before) / all,
  };
}

/** The yearly rate at which `price` of it is `wanted`; not a number when there is none. */
function yieldAt(price: (rate: number) => number, wanted: number, frequency: number): number {
  return whereReached((rate) => price(rate / frequency), wanted, -0.9 * frequency, 1, true);
}

for (const name of ['PRICE', 'YIELD'] as const) {
  const given = name === 'PRICE' ? 'yld' : 'pr';
  def({
    name,
    signature: `${name}(settlement, maturity, rate, ${given}, redemption, frequency, [basis])`,
    example:
      name === 'PRICE' ? '=PRICE(A1, B1, 0.0575, 0.065, 100, 2)' : '=YIELD(A1, B1, 0.0575, 95.04, 100, 2)',
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number', 'number', 'number?'],
    apply: (settled, matures, rate, value, redemption, often, counted = 0) => {
      const terms = termsOf([settled, matures], often, counted);
      const coupon = terms && couponAt(terms.days[0], terms.days[1], terms.frequency);
      if (!terms || !coupon || rate < 0 || redemption <= 0 || (name === 'PRICE' ? value < 0 : value <= 0)) {
        return NUM_ERR;
      }
      const bond = bondOf(coupon, terms.days[0], { rate, redemption, ...terms });
      if (name === 'PRICE') {
        return bondPrice(bond, value / terms.frequency);
      }
      return bond.count === 1
        ? (((bond.each + redemption) / (value + bond.accrued) - 1) / bond.first) * terms.frequency
        : yieldAt((tried) => bondPrice(bond, tried), value, terms.frequency);
    },
  });
}

for (const name of ['DURATION', 'MDURATION'] as const) {
  def({
    name,
    signature: `${name}(settlement, maturity, coupon, yld, frequency, [basis])`,
    example: `=${name}(A1, B1, 0.08, 0.09, 2, 1)`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number', 'number?'],
    apply: (settled, matures, rate, yearly, often, counted = 0) => {
      const terms = termsOf([settled, matures], often, counted);
      const coupon = terms && couponAt(terms.days[0], terms.days[1], terms.frequency);
      if (!terms || !coupon || rate < 0 || yearly < 0) {
        return NUM_ERR;
      }
      const bond = bondOf(coupon, terms.days[0], { rate, redemption: 100, ...terms });
      const each = 1 + yearly / terms.frequency;
      let [worth, weighed] = [0, 0];
      for (let i = 0; i < bond.count; i++) {
        const time = bond.first + i;
        const paid = (bond.each + (i === bond.count - 1 ? 100 : 0)) / each ** time;
        worth += paid;
        weighed += paid * time;
      }
      const years = weighed / worth / terms.frequency;
      return name === 'DURATION' ? years : years / each;
    },
  });
}

// ----- An odd first or last period -----

/** The periods of the usual length that an odd one is made of, from `start` on, up to one that holds `end`. */
function* usualPeriods(start: number, end: number, frequency: number): Generator<readonly [number, number]> {
  for (let i = 0; ; i++) {
    const [from, to] = [paymentDate(start, i, frequency), paymentDate(start, i + 1, frequency)];
    if (from === null || to === null || from >= end) {
      return;
    }
    yield [from, to];
  }
}

/** How many of the usual periods the time between two dates is, each in its own days. */
function periodsBetween(
  periods: Iterable<readonly [from: number, to: number]>,
  start: number,
  end: number,
  frequency: number,
  basis: Basis,
): number {
  let sum = 0;
  for (const [from, to] of periods) {
    const [first, last] = [Math.max(from, start), Math.min(to, end)];
    if (first < last) {
      const all = basis === 1 ? to - from : (basis === 3 ? 365 : 360) / frequency;
      sum += from === first && to === last ? 1 : daysBetween(first, last, basis) / all;
    }
  }
  return sum;
}

for (const name of ['ODDFPRICE', 'ODDFYIELD'] as const) {
  const given = name === 'ODDFPRICE' ? 'yld' : 'pr';
  def({
    name,
    signature: `${name}(settlement, maturity, issue, first_coupon, rate, ${given}, redemption, frequency, [basis])`,
    example: `=${name}(A1, B1, C1, D1, 0.0785, ${name === 'ODDFPRICE' ? '0.0625' : '113.6'}, 100, 2, 1)`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number?'],
    apply: (settled, matures, issued, firstPaid, rate, value, redemption, often, counted = 0) => {
      const terms = termsOf([issued, settled, firstPaid, matures], often, counted);
      if (!terms || rate < 0 || redemption <= 0 || (name === 'ODDFPRICE' ? value < 0 : value <= 0)) {
        return NUM_ERR;
      }
      const { days, frequency, basis } = terms;
      const [issue, settlement, first, maturity] = days;
      // The usual periods that end at the first payment, back to the issue.
      const back: Array<readonly [number, number]> = [];
      for (let i = 0; i === 0 || back[i - 1][0] > issue; i++) {
        const [from, to] = [paymentDate(first, -i - 1, frequency), paymentDate(first, -i, frequency)];
        if (from === null || to === null) {
          return NUM_ERR;
        }
        back.push([from, to]);
      }
      const part = (from: number, to: number): number => periodsBetween(back, from, to, frequency, basis);
      const accrued = part(issue, settlement);
      const whole = part(issue, first);
      const each = (100 * rate) / frequency;
      const later = couponAt(first, maturity, frequency)?.left ?? 0;
      const away = away360(back, settlement, first, frequency, basis) ?? whole - accrued;
      const price = (tried: number): number =>
        (each * whole) / (1 + tried) ** away +
        worthOf({ each, count: later, first: away + 1, redemption }, tried) -
        each * accrued;
      return name === 'ODDFPRICE' ? price(value / frequency) : yieldAt(price, value, frequency);
    },
  });
}

/** Periods from the settlement to the first payment by real days, which do not add up with those before; or null. */
function away360(
  back: ReadonlyArray<readonly [number, number]>,
  settlement: number,
  first: number,
  frequency: number,
  basis: Basis,
): number | null {
  return basis === 2 || basis === 3 ? periodsBetween(back, settlement, first, frequency, basis) : null;
}

for (const name of ['ODDLPRICE', 'ODDLYIELD'] as const) {
  const given = name === 'ODDLPRICE' ? 'yld' : 'pr';
  def({
    name,
    signature: `${name}(settlement, maturity, last_interest, rate, ${given}, redemption, frequency, [basis])`,
    example: `=${name}(A1, B1, C1, 0.0365, ${name === 'ODDLPRICE' ? '0.0405' : '99.875'}, 100, 2)`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number', 'number', 'number', 'number?'],
    apply: (settled, matures, lastPaid, rate, value, redemption, often, counted = 0) => {
      const terms = termsOf([lastPaid, settled, matures], often, counted);
      if (!terms || rate < 0 || redemption <= 0 || (name === 'ODDLPRICE' ? value < 0 : value <= 0)) {
        return NUM_ERR;
      }
      const { days, frequency, basis } = terms;
      const [last, settlement, maturity] = days;
      const periods = [...usualPeriods(last, maturity, frequency)];
      const part = (from: number, to: number): number => periodsBetween(periods, from, to, frequency, basis);
      const each = (100 * rate) / frequency;
      const paid = redemption + each * part(last, maturity);
      const accrued = each * part(last, settlement);
      const left = part(settlement, maturity) / frequency;
      return name === 'ODDLPRICE'
        ? paid / (1 + left * value) - accrued
        : (paid / (value + accrued) - 1) / left;
    },
  });
}

// ----- Interest that has built up -----

def({
  name: 'ACCRINT',
  signature: 'ACCRINT(issue, first_interest, settlement, rate, par, frequency, [basis], [calc_method])',
  example: '=ACCRINT(A1, B1, C1, 0.1, 1000, 2, 0)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number', 'number', 'number', 'number?', 'boolean?'],
  apply: (issued, firstPaid, settled, rate, par, often, counted = 0, fromIssue = true) => {
    const terms = termsOf([issued, settled], often, counted);
    const first = Math.floor(firstPaid);
    if (!terms || !isValidSerial(first) || rate <= 0 || par <= 0) {
      return NUM_ERR;
    }
    const { days, frequency, basis } = terms;
    const [issue, settlement] = days;
    // From the first payment only, when the interest before it is not asked for.
    const start = !fromIssue && settlement > first ? first : issue;
    const periods: Array<readonly [number, number]> = [];
    const ahead = Math.max(0, Math.ceil(((settlement - first) / 365) * frequency)) + 1;
    for (let i = ahead; i === ahead || periods[periods.length - 1][0] > start; i--) {
      const [from, to] = [paymentDate(first, i - 1, frequency), paymentDate(first, i, frequency)];
      if (from === null || to === null) {
        return NUM_ERR;
      }
      periods.push([from, to]);
    }
    return ((par * rate) / frequency) * periodsBetween(periods, start, settlement, frequency, basis);
  },
});

def({
  name: 'ACCRINTM',
  signature: 'ACCRINTM(issue, settlement, rate, par, [basis])',
  example: '=ACCRINTM(A1, B1, 0.1, 1000, 3)',
  category: 'financial',
  takes: ['number', 'number', 'number', 'number', 'number?'],
  apply: (issued, settled, rate, par, counted = 0) => {
    const years = yearsBetween(issued, settled, counted);
    return years === null || rate <= 0 || par <= 0 ? NUM_ERR : par * rate * years;
  },
});

// ----- Securities without interest, or with all of it at the end -----

/** The part of a year between two dates, the second of them later; null when they are not. */
function yearsBetween(settled: number, matures: number, counted: number): number | null {
  const terms = termsOf([settled, matures], 1, counted);
  if (!terms) {
    return null;
  }
  const [from, to] = terms.days;
  return daysBetween(from, to, terms.basis) / daysInYear(from, to, terms.basis);
}

/** Those of two amounts and the time between two dates. */
const ofTwoAmounts: ReadonlyArray<
  readonly [
    name: string,
    first: string,
    second: string,
    example: string,
    apply: (first: number, second: number, years: number) => number,
  ]
> = [
  ['DISC', 'pr', 'redemption', '97.975, 100', (price, redemption, years) => (1 - price / redemption) / years],
  [
    'INTRATE',
    'investment',
    'redemption',
    '1000000, 1014420',
    (paid, back, years) => (back / paid - 1) / years,
  ],
  ['RECEIVED', 'investment', 'discount', '1000000, 0.0575', (paid, rate, years) => paid / (1 - rate * years)],
  ['PRICEDISC', 'discount', 'redemption', '0.0525, 100', (rate, back, years) => back - rate * back * years],
  ['YIELDDISC', 'pr', 'redemption', '99.795, 100', (price, back, years) => (back / price - 1) / years],
];
for (const [name, first, second, example, apply] of ofTwoAmounts) {
  def({
    name,
    signature: `${name}(settlement, maturity, ${first}, ${second}, [basis])`,
    example: `=${name}(A1, B1, ${example})`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number?'],
    apply: (settled, matures, a, b, counted = 0) => {
      const years = yearsBetween(settled, matures, counted);
      const result = years === null || a <= 0 || b <= 0 ? NaN : apply(a, b, years);
      return name === 'RECEIVED' && result <= 0 ? NUM_ERR : result;
    },
  });
}

for (const name of ['PRICEMAT', 'YIELDMAT'] as const) {
  def({
    name,
    signature: `${name}(settlement, maturity, issue, rate, ${name === 'PRICEMAT' ? 'yld' : 'pr'}, [basis])`,
    example: `=${name}(A1, B1, C1, 0.061, ${name === 'PRICEMAT' ? '0.061' : '100.01'})`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number', 'number', 'number?'],
    apply: (settled, matures, issued, rate, value, counted = 0) => {
      const basis = basisOf(counted);
      const [settlement, maturity, issue] = [settled, matures, issued].map(Math.floor);
      if (basis === null || ![settlement, maturity, issue].every(isValidSerial)) {
        return NUM_ERR;
      }
      if (settlement >= maturity || issue > settlement || rate < 0) {
        return NUM_ERR;
      }
      if (name === 'PRICEMAT' ? value < 0 : value <= 0) {
        return NUM_ERR;
      }
      const year = daysInYear(issue, settlement, basis);
      const [held, left] = [daysBetween(issue, settlement, basis), daysBetween(settlement, maturity, basis)];
      const paid = 1 + (daysBetween(issue, maturity, basis) / year) * rate;
      const accrued = (held / year) * rate;
      return name === 'PRICEMAT'
        ? (paid / (1 + (left / year) * value) - accrued) * 100
        : (paid / (value / 100 + accrued) - 1) * (year / left);
    },
  });
}

// ----- Treasury bills -----

/** The days of a bill, which runs for a year at most; null otherwise. */
function billDays(settled: number, matures: number): number | null {
  const terms = termsOf([settled, matures], 1, 1);
  const last = terms && paymentDate(terms.days[0], 1, 1);
  return terms && last !== null && terms.days[1] <= last ? terms.days[1] - terms.days[0] : null;
}

const ofBills: ReadonlyArray<
  readonly [name: string, given: string, example: string, apply: (given: number, days: number) => number]
> = [
  ['TBILLPRICE', 'discount', '0.09', (rate, days) => 100 * (1 - (rate * days) / 360)],
  ['TBILLYIELD', 'pr', '98.45', (price, days) => ((100 - price) / price) * (360 / days)],
  ['TBILLEQ', 'discount', '0.0914', billEquivalent],
];
for (const [name, given, example, apply] of ofBills) {
  def({
    name,
    signature: `${name}(settlement, maturity, ${given})`,
    example: `=${name}(A1, B1, ${example})`,
    category: 'financial',
    takes: ['number', 'number', 'number'],
    apply: (settled, matures, value): number | FormulaValue => {
      const days = billDays(settled, matures);
      const result = days === null || value <= 0 ? NaN : apply(value, days);
      return result < 0 ? NUM_ERR : result;
    },
  });
}

/** The yield of a bill as a bond has it: one of over half a year would have paid interest once in between. */
function billEquivalent(rate: number, days: number): number {
  if (days <= 182) {
    return (365 * rate) / (360 - rate * days);
  }
  const part = days / (days === 366 ? 366 : 365);
  const price = 1 - (rate * days) / 360;
  return (2 * Math.sqrt(part * part - (2 * part - 1) * (1 - 1 / price)) - 2 * part) / (2 * part - 1);
}

export const SECURITY_FUNCTIONS: readonly FunctionDef[] = defs;
