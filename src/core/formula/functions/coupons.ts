// SPDX-License-Identifier: MIT
/**
 * The dates a bond pays interest on, and the days between them.
 */
import { addMonths, endOfMonth, isValidSerial } from '../date';
import type { FunctionDef } from './contract';
import { type Basis, basisOf, daysBetween } from './day-count';
import { NUM_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

/** A whole number of payments from a date, forward or back: at the end of a month when the date is. */
export function paymentDate(date: number, payments: number, frequency: number): number | null {
  const months = (payments * 12) / frequency;
  return endOfMonth(date, 0) === date ? endOfMonth(date, months) : addMonths(date, months);
}

/** The two payments a day lies between, or falls on the first of, and how many are left. */
export interface Coupon {
  readonly from: number;
  readonly to: number;
  readonly left: number;
}

/** The payments around `settlement` of a bond that ends at `maturity`; both are whole serial numbers. */
export function couponAt(settlement: number, maturity: number, frequency: number): Coupon | null {
  // A guess a payment or two short, and from there one at a time.
  const guess = Math.floor(((maturity - settlement) / 366) * frequency) - 1;
  for (let left = Math.max(1, guess); ; left++) {
    const from = paymentDate(maturity, -left, frequency);
    if (from === null) {
      return null;
    }
    if (from <= settlement) {
      return { from, to: paymentDate(maturity, 1 - left, frequency)!, left };
    }
  }
}

/** How a coupon's days count: those before the settlement, those after it, and all of them. */
export function couponDays({ from, to }: Coupon, settlement: number, frequency: number, basis: Basis) {
  const all = basis === 1 ? to - from : (basis === 3 ? 365 : 360) / frequency;
  const before = daysBetween(from, settlement, basis);
  const after =
    basis === 0 ? daysBetween(from, to, basis, true) - before : daysBetween(settlement, to, basis);
  return { all, before, after };
}

/** Dates without a time, a frequency and a basis as they are worked with; null when one of them is wrong. */
export function termsOf(dates: readonly number[], frequency: number, basis: number) {
  const days = dates.map(Math.floor);
  const [often, counted] = [Math.trunc(frequency), basisOf(basis)];
  const inOrder = days.every((day, i) => isValidSerial(day) && (i === 0 || day > days[i - 1]));
  return inOrder && counted !== null && (often === 1 || often === 2 || often === 4)
    ? { days, frequency: often, basis: counted }
    : null;
}

const { defs, def } = valueFunctionGroup();

type Answer = (coupon: Coupon, days: ReturnType<typeof couponDays>) => number;
const answers: ReadonlyArray<readonly [name: string, answer: Answer]> = [
  ['COUPDAYBS', (_coupon, { before }) => before],
  ['COUPDAYS', (_coupon, { all }) => all],
  ['COUPDAYSNC', (_coupon, { after }) => after],
  ['COUPNCD', ({ to }) => to],
  ['COUPNUM', ({ left }) => left],
  ['COUPPCD', ({ from }) => from],
];
for (const [name, answer] of answers) {
  def({
    name,
    signature: `${name}(settlement, maturity, frequency, [basis])`,
    example: `=${name}(A1, B1, 2, 1)`,
    category: 'financial',
    takes: ['number', 'number', 'number', 'number?'],
    apply: (settled, matures, often, counted = 0) => {
      const terms = termsOf([settled, matures], often, counted);
      const coupon = terms && couponAt(terms.days[0], terms.days[1], terms.frequency);
      if (!terms || !coupon) {
        return NUM_ERR;
      }
      return answer(coupon, couponDays(coupon, terms.days[0], terms.frequency, terms.basis));
    },
  });
}

export const COUPON_FUNCTIONS: readonly FunctionDef[] = defs;
