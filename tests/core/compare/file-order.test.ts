// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { decideOrder, type OrderReason } from '../../../src/core/compare/file-order';

const order = (a: string, b: string, apart = 0): [string, OrderReason | null] => {
  const { swap, reason } = decideOrder(
    { name: a, lastModified: 1_000_000 },
    { name: b, lastModified: 1_000_000 + apart },
  );
  return [swap ? b : a, reason];
};

describe('decideOrder puts the earlier file first', () => {
  it.each([
    ['stock-1221.csv', 'stock-1214.csv', 'stock-1214.csv', 'numberInName'],
    ['2026-12-01 v2.csv', '2026-12-01 v10.csv', '2026-12-01 v2.csv', 'numberInName'],
    ['report (1).csv', 'report.csv', 'report.csv', 'copyNumber'],
    ['report (10).csv', 'report (9).csv', 'report (9).csv', 'copyNumber'],
    ['price_new.csv', 'price_old.csv', 'price_old.csv', 'wordInName'],
    ['単価表（新）.csv', '単価表（旧）.csv', '単価表（旧）.csv', 'wordInName'],
  ])('%s and %s', (a, b, first, reason) => {
    expect(order(a, b)).toEqual([first, reason]);
  });

  it('goes by the time a file was changed when the names say nothing', () => {
    expect(order('a.csv', 'b.csv', -60_000)).toEqual(['b.csv', 'modified']);
    expect(order('a.csv', 'b.csv', 60_000)).toEqual(['a.csv', 'modified']);
    expect(order('a.csv', 'b.csv', -500)).toEqual(['a.csv', null]);
  });

  it('does not read a word inside another word', () => {
    expect(order('golden.csv', 'renewal.csv')).toEqual(['golden.csv', null]);
  });

  it('keeps the given order when the time is not known', () => {
    expect(decideOrder({ name: 'a.csv', lastModified: null }, { name: 'b.csv', lastModified: 5 })).toEqual({
      swap: false,
      reason: null,
    });
  });
});
