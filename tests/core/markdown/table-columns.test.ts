// SPDX-License-Identifier: MIT
/** How the width of a Markdown table is shared out among its columns (`balancedColumns`, `unfoldedColumns`). */
import { describe, expect, it } from 'vitest';
import { balancedColumns, unfoldedColumns, type ColumnText } from '../../../src/core/markdown/table-columns';

const EM = 16;

/** A column of `rows` cells of one paragraph each, the longest `length` characters, with words of up to `word`. */
function column(length: number, { rows = 3, word = 1 } = {}): ColumnText {
  return { natural: length * EM, word: word * EM, amount: length * EM * rows };
}

const total = (widths: readonly number[]): number => widths.reduce((sum, width) => sum + width, 0);

describe('balancedColumns', () => {
  it('leaves a table that fits at its natural widths', () => {
    expect(balancedColumns([column(4), column(10)], 400, EM)).toEqual([64, 160]);
  });

  it('fills the room exactly when the table is wider', () => {
    const widths = balancedColumns([column(4), column(60), column(40)], 640, EM);
    expect(total(widths)).toBeCloseTo(640);
  });

  it('keeps a short column whole beside a long one, where a browser would break it at every character', () => {
    const [label, text] = balancedColumns([column(4), column(120)], 480, EM);
    expect(label).toBe(4 * EM);
    expect(text).toBeCloseTo(480 - 4 * EM);
  });

  it('gives more text more room, by the square root of its amount', () => {
    const [some, more] = balancedColumns([column(100), column(400)], 900, EM);
    expect(more / some).toBeCloseTo(2);
  });

  it('never makes a column wider than its longest line', () => {
    const [short, long] = balancedColumns([column(12, { rows: 200 }), column(100, { rows: 2 })], 800, EM);
    expect(short).toBeLessThanOrEqual(12 * EM);
    expect(total([short, long])).toBeCloseTo(800);
  });

  it('keeps a word whole, up to a long one', () => {
    const [code] = balancedColumns([column(40, { word: 11 }), column(200), column(200)], 640, EM);
    expect(code).toBeGreaterThanOrEqual(11 * EM);
  });

  it('gives a table with too many columns readable ones, wider than the room', () => {
    const widths = balancedColumns(
      Array.from({ length: 12 }, () => column(30)),
      600,
      EM,
    );
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(8 * EM);
    expect(total(widths)).toBeGreaterThan(600);
  });

  it('moves the columns by degrees as the room or the text changes', () => {
    const columns = [column(4), column(30), column(90), column(60)];
    let before = balancedColumns(columns, 420, EM);
    for (let room = 421; room <= 1400; room++) {
      const now = balancedColumns(columns, room, EM);
      now.forEach((width, i) => expect(Math.abs(width - before[i]), `${room}px`).toBeLessThan(3));
      before = now;
    }
  });

  it('shares the room among columns with no text at all', () => {
    const empty = { natural: 0, word: 0, amount: 0 };
    expect(balancedColumns([empty, column(80)], 320, EM)).toEqual([0, 320]);
    expect(balancedColumns([], 320, EM)).toEqual([]);
  });
});

describe('unfoldedColumns', () => {
  it('lets each column be as wide as its text, up to a comfortable line', () => {
    const widths = unfoldedColumns([column(4), column(20), column(200)], 400, EM);
    expect(widths).toEqual([4 * EM, 20 * EM, 30 * EM]);
  });

  it('balances a table that fits that way', () => {
    const columns = [column(4), column(200)];
    expect(unfoldedColumns(columns, 900, EM)).toEqual(balancedColumns(columns, 900, EM));
  });
});
