// SPDX-License-Identifier: MIT
/**
 * The currencies of `EUROCONVERT`: those the euro replaced, at the rates the
 * law fixed for good (Council Regulations (EC) No 2866/98, 1478/2000 and
 * 1086/2006). The function knows no currency that joined later.
 */
import { roundTo } from './helpers';

/** How much of each currency one euro is, and the decimals its amounts are rounded to. */
const CURRENCIES = new Map<string, readonly [rate: number, decimals: number]>([
  ['EUR', [1, 2]],
  ['ATS', [13.7603, 2]],
  ['BEF', [40.3399, 0]],
  ['DEM', [1.95583, 2]],
  ['ESP', [166.386, 0]],
  ['FIM', [5.94573, 2]],
  ['FRF', [6.55957, 2]],
  ['GRD', [340.75, 0]],
  ['IEP', [0.787564, 2]],
  ['ITL', [1936.27, 0]],
  ['LUF', [40.3399, 0]],
  ['NLG', [2.20371, 2]],
  ['PTE', [200.482, 0]],
  ['SIT', [239.64, 2]],
]);

/** The fewest significant digits that the amount in euros can be rounded to on the way. */
const FEWEST_DIGITS = 3;
/** The most that a number has. */
const MOST_DIGITS = 15;

/**
 * `value` of one currency in another, rounded as the other's amounts are
 * unless `isFull`; `digits` are the significant ones that the amount in euros
 * between the two is rounded to. Null when there is no such currency.
 */
export function convertEuro(
  value: number,
  from: string,
  to: string,
  isFull: boolean,
  digits: number | undefined,
): number | null {
  const [source, target] = [from, to].map((code) => CURRENCIES.get(code.toUpperCase()));
  if (!source || !target || (digits !== undefined && !(Math.trunc(digits) >= FEWEST_DIGITS))) {
    return null;
  }
  if (source === target) {
    return value;
  }
  let euros = value / source[0];
  if (digits !== undefined && Math.trunc(digits) <= MOST_DIGITS) {
    euros = Number(euros.toPrecision(Math.trunc(digits)));
  }
  const amount = euros * target[0];
  return isFull ? amount : roundTo(amount, target[1], 'half');
}
