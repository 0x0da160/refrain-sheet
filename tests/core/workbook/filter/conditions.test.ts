// SPDX-License-Identifier: MIT
/**
 * The filter's condition kinds beyond plain text and numbers: numbers read
 * through their number format, loose text (case and width), wildcard
 * patterns, dates (fixed and relative), ranks (top/bottom N or N %,
 * above/below average), their validation and RSF round-trip, and how a
 * filter moves with inserted and deleted rows and columns.
 */
import { describe, expect, it } from 'vitest';
import {
  compileFilter,
  computeHiddenRows,
  filterAfterRowBlocksDeleted,
  filtersEqual,
  foldFilterText,
  parseFilterDate,
  parseFilterNumber,
  shiftFilter,
  shiftHiddenRows,
  validateFilter,
  type ColumnFilter,
  type FilterCondition,
  type FilterSource,
  type SheetFilter,
} from '../../../../src/core/workbook/filter';
import { decodeRsf, encodeRsf, rsfFromTree, rsfTree, type RsfData } from '../../../support/rsf-single-sheet';

/** A one-column filter over `cells` (no header row) with `conditions`. */
function oneColumn(cells: string[], conditions: FilterCondition[], extra: Partial<ColumnFilter> = {}) {
  const filter: SheetFilter = {
    top: 0,
    left: 0,
    bottom: cells.length - 1,
    right: 0,
    headerRow: false,
    columns: [{ col: 0, join: 'and', conditions, values: null, ...extra }],
  };
  return filter;
}

/** The cells of a one-column filter that stay visible. */
function shown(
  cells: string[],
  conditions: FilterCondition[],
  source: Partial<FilterSource> = {},
  extra = {},
) {
  const filter = oneColumn(cells, conditions, extra);
  const matches = compileFilter(filter, { display: (r) => cells[r] ?? '', ...source });
  return cells.filter((_, r) => matches(r));
}

describe('reading numbers and dates from displayed text', () => {
  it('reads formatted numbers as the numbers they show', () => {
    expect(parseFilterNumber('1200')).toBe(1200);
    expect(parseFilterNumber(' -3.5 ')).toBe(-3.5);
    expect(parseFilterNumber('1,200')).toBe(1200);
    expect(parseFilterNumber('1,234,567.89')).toBe(1234567.89);
    expect(parseFilterNumber('¥1,200')).toBe(1200);
    expect(parseFilterNumber('￥1,200')).toBe(1200); // full-width yen sign
    expect(parseFilterNumber('-$3.50')).toBe(-3.5);
    expect(parseFilterNumber('$-3.50')).toBe(-3.5);
    expect(parseFilterNumber('12%')).toBeCloseTo(0.12);
    expect(parseFilterNumber('１２３')).toBe(123); // full-width digits
  });

  it('does not read text that only looks a little like a number', () => {
    expect(parseFilterNumber('')).toBeNull();
    expect(parseFilterNumber('abc')).toBeNull();
    expect(parseFilterNumber('1,2,3')).toBeNull(); // not grouped in threes
    expect(parseFilterNumber('12,34')).toBeNull();
    expect(parseFilterNumber('1.2.3')).toBeNull();
    expect(parseFilterNumber('¥')).toBeNull();
    expect(parseFilterNumber('Infinity')).toBeNull();
  });

  it('reads dates in the common written forms, and only real dates', () => {
    const iso = parseFilterDate('2025-04-01');
    expect(iso).not.toBeNull();
    expect(parseFilterDate('2025/4/1')).toBe(iso);
    expect(parseFilterDate('2025/04/01')).toBe(iso);
    expect(parseFilterDate('2025年4月1日')).toBe(iso);
    expect(parseFilterDate('２０２５-０４-０１')).toBe(iso);
    expect(parseFilterDate('2025-04-01 13:45')).toBe(iso);
    expect(parseFilterDate('2025-04-01T13:45:00')).toBe(iso);
    expect(parseFilterDate('2025-04-02')).toBe((iso ?? 0) + 1);
    expect(parseFilterDate('2025-02-30')).toBeNull();
    expect(parseFilterDate('2025-13-01')).toBeNull();
    expect(parseFilterDate('2025-4/1')).toBeNull(); // mixed separators
    expect(parseFilterDate('April 1, 2025')).toBeNull();
    expect(parseFilterDate('20250401')).toBeNull();
  });

  it('folds case and full-width/half-width differences', () => {
    expect(foldFilterText('ＡＢＣ')).toBe('abc');
    expect(foldFilterText('ABC')).toBe('abc');
    expect(foldFilterText('ｶﾀｶﾅ')).toBe('カタカナ');
  });
});

describe('text conditions', () => {
  const cells = ['Apple', 'ＡＰＰＬＥ pie', 'apricot', 'banana'];

  it('compare exactly without fold, loosely with it', () => {
    const contains: FilterCondition = { kind: 'text', op: 'contains', value: 'apple' };
    expect(shown(cells, [contains])).toEqual([]);
    expect(shown(cells, [contains], {}, { fold: true })).toEqual(['Apple', 'ＡＰＰＬＥ pie']);
    const equals: FilterCondition = { kind: 'text', op: 'equals', value: 'APPLE' };
    expect(shown(cells, [equals], {}, { fold: true })).toEqual(['Apple']);
  });

  it('match whole-cell wildcard patterns, with ~ escaping', () => {
    const matches = (value: string, fold = false) =>
      shown(
        ['東京営業部', '大阪営業部', '東京本社', 'a*b', 'axb', 'ab'],
        [{ kind: 'text', op: 'matches', value }],
        {},
        fold ? { fold: true } : {},
      );
    expect(matches('東京*')).toEqual(['東京営業部', '東京本社']);
    expect(matches('*営業部')).toEqual(['東京営業部', '大阪営業部']);
    expect(matches('??営業部')).toEqual(['東京営業部', '大阪営業部']);
    expect(matches('a?b')).toEqual(['a*b', 'axb']);
    expect(matches('a~*b')).toEqual(['a*b']);
    expect(matches('A*', false)).toEqual([]);
    expect(matches('A*', true)).toEqual(['a*b', 'axb', 'ab']);
    const notMatches = shown(['x1', 'y1', 'x2'], [{ kind: 'text', op: 'notMatches', value: 'x*' }]);
    expect(notMatches).toEqual(['y1']);
  });

  it('keeps a long pattern scan bounded (no exponential backtracking)', () => {
    const subject = 'a'.repeat(5000);
    const started = performance.now();
    expect(shown([subject], [{ kind: 'text', op: 'matches', value: `${'*a'.repeat(30)}b` }])).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('number conditions', () => {
  it('use the number a cell holds when the source provides it', () => {
    // A number-formatted cell displays "1,200" but holds 1200.
    const display = ['1,200', '50', 'n/a'];
    const numbers = [1200, 50, null];
    const condition: FilterCondition = { kind: 'number', op: 'numGreater', value: 1000 };
    expect(shown(display, [condition], { number: (r) => numbers[r] })).toEqual(['1,200']);
  });

  it('read formatted text as numbers without a number source (a CSV table)', () => {
    const condition: FilterCondition = { kind: 'number', op: 'numBetween', value: 0.1, value2: 0.2 };
    expect(shown(['12%', '25%', '0.15', 'x'], [condition])).toEqual(['12%', '0.15']);
  });
});

describe('date conditions', () => {
  const cells = ['2025-03-31', '2025/4/1', '2025年4月15日', '2025-05-01', '2024-12-31', 'not a date', ''];
  const at = (op: FilterCondition) => shown(cells, [op], { today: '2025-04-15' });

  it('compare against fixed dates', () => {
    expect(at({ kind: 'date', op: 'dateEquals', value: '2025-04-01' })).toEqual(['2025/4/1']);
    expect(at({ kind: 'date', op: 'dateBefore', value: '2025-04-01' })).toEqual(['2025-03-31', '2024-12-31']);
    expect(at({ kind: 'date', op: 'dateAfter', value: '2025-04-15' })).toEqual(['2025-05-01']);
    expect(at({ kind: 'date', op: 'dateBetween', value: '2025-04-30', value2: '2025-04-01' })).toEqual([
      '2025/4/1',
      '2025年4月15日',
    ]);
  });

  it("count relative periods from the source's today", () => {
    expect(at({ kind: 'date', op: 'today' })).toEqual(['2025年4月15日']);
    expect(at({ kind: 'date', op: 'yesterday' })).toEqual([]);
    expect(at({ kind: 'date', op: 'thisMonth' })).toEqual(['2025/4/1', '2025年4月15日']);
    expect(at({ kind: 'date', op: 'lastMonth' })).toEqual(['2025-03-31']);
    expect(at({ kind: 'date', op: 'thisYear' })).toHaveLength(4);
    expect(at({ kind: 'date', op: 'lastYear' })).toEqual(['2024-12-31']);
    expect(at({ kind: 'date', op: 'lastDays', days: 15 })).toEqual(['2025/4/1', '2025年4月15日']);
    expect(at({ kind: 'date', op: 'lastDays', days: 1 })).toEqual(['2025年4月15日']);
  });

  it('cross year boundaries for last month, and match nothing without a today', () => {
    expect(
      shown(['2024-12-05', '2025-01-05'], [{ kind: 'date', op: 'lastMonth' }], { today: '2025-01-20' }),
    ).toEqual(['2024-12-05']);
    expect(shown(['2025-01-05'], [{ kind: 'date', op: 'today' }])).toEqual([]);
  });
});

describe('rank conditions', () => {
  const cells = ['5', '1', '9', '9', '3', 'x', '7'];

  it('keep the top or bottom N numbers, ties included', () => {
    expect(shown(cells, [{ kind: 'rank', op: 'top', count: 2 }])).toEqual(['9', '9']);
    expect(shown(cells, [{ kind: 'rank', op: 'top', count: 3 }])).toEqual(['9', '9', '7']);
    expect(shown(cells, [{ kind: 'rank', op: 'bottom', count: 2 }])).toEqual(['1', '3']);
    expect(shown(cells, [{ kind: 'rank', op: 'top', count: 99 }])).toEqual(['5', '1', '9', '9', '3', '7']);
  });

  it('keep the top or bottom N percent (at least one)', () => {
    // 6 numbers: 50% is 3 of them, 1% still keeps one.
    expect(shown(cells, [{ kind: 'rank', op: 'top', count: 50, percent: true }])).toEqual(['9', '9', '7']);
    expect(shown(cells, [{ kind: 'rank', op: 'bottom', count: 1, percent: true }])).toEqual(['1']);
  });

  it('compare with the average of the numbers', () => {
    // Average of 5, 1, 9, 9, 3, 7 is 5.67.
    expect(shown(cells, [{ kind: 'rank', op: 'aboveAverage' }])).toEqual(['9', '9', '7']);
    expect(shown(cells, [{ kind: 'rank', op: 'belowAverage' }])).toEqual(['5', '1', '3']);
  });

  it('measure over every data row, not only rows other columns leave visible', () => {
    const rows = [
      ['h', 'n'],
      ['a', '10'],
      ['b', '20'],
      ['a', '30'],
    ];
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 3,
      right: 1,
      headerRow: true,
      columns: [
        { col: 0, join: 'and', conditions: [], values: ['a'] },
        { col: 1, join: 'and', conditions: [{ kind: 'rank', op: 'top', count: 1 }], values: null },
      ],
    };
    const hidden = computeHiddenRows(filter, { display: (r, c) => rows[r][c] });
    expect([...hidden].sort()).toEqual([1, 2]); // only the overall top (30, an "a") stays
  });
});

describe('a list of values', () => {
  it('keeps the rows it chose when numbers were shown with 17 digits', () => {
    const cells = ['0.3', '0.333333333333333', '0.0000001', '1E+21', '2', 'NaN', ''];
    const values = ['0.30000000000000004', '0.3333333333333333', '1e-7', '1e+21', 'NaN'];
    expect(shown(cells, [], {}, { values })).toEqual([
      '0.3',
      '0.333333333333333',
      '0.0000001',
      '1E+21',
      'NaN',
    ]);
    expect(shown(cells, [], {}, { values: ['2', ''] })).toEqual(['2', '']);
  });
});

describe('validation of the new condition kinds', () => {
  const base = { top: 0, left: 0, bottom: 4, right: 0, headerRow: true };
  const accepts = (cond: unknown, extra: Record<string, unknown> = {}) =>
    validateFilter(
      {
        ...base,
        columns: [{ col: 0, join: 'and', conditions: [cond as FilterCondition], values: null, ...extra }],
      },
      5,
      1,
    ) !== null;

  it('accepts well-formed date, rank, pattern and fold criteria', () => {
    expect(accepts({ kind: 'text', op: 'matches', value: 'a*' })).toBe(true);
    expect(accepts({ kind: 'date', op: 'dateEquals', value: '2025-04-01' })).toBe(true);
    expect(accepts({ kind: 'date', op: 'dateBetween', value: '2025-04-01', value2: '2025-05-01' })).toBe(
      true,
    );
    expect(accepts({ kind: 'date', op: 'thisMonth' })).toBe(true);
    expect(accepts({ kind: 'date', op: 'lastDays', days: 7 })).toBe(true);
    expect(accepts({ kind: 'rank', op: 'top', count: 10 })).toBe(true);
    expect(accepts({ kind: 'rank', op: 'bottom', count: 25, percent: true })).toBe(true);
    expect(accepts({ kind: 'rank', op: 'aboveAverage' })).toBe(true);
    expect(accepts({ kind: 'text', op: 'equals', value: 'x' }, { fold: true })).toBe(true);
  });

  it('rejects malformed or out-of-bounds operands', () => {
    expect(accepts({ kind: 'date', op: 'dateEquals', value: '2025-02-30' })).toBe(false);
    expect(accepts({ kind: 'date', op: 'dateEquals' })).toBe(false);
    expect(accepts({ kind: 'date', op: 'dateBetween', value: '2025-04-01' })).toBe(false);
    expect(accepts({ kind: 'date', op: 'lastDays', days: 0 })).toBe(false);
    expect(accepts({ kind: 'date', op: 'lastDays', days: 1.5 })).toBe(false);
    expect(accepts({ kind: 'date', op: 'nextDecade' })).toBe(false);
    expect(accepts({ kind: 'rank', op: 'top', count: 0 })).toBe(false);
    expect(accepts({ kind: 'rank', op: 'top', count: 101, percent: true })).toBe(false);
    expect(accepts({ kind: 'rank', op: 'top', count: 5, percent: 'yes' })).toBe(false);
    expect(accepts({ kind: 'rank', op: 'median' })).toBe(false);
    expect(accepts({ kind: 'regex', op: 'matches', value: '.*' })).toBe(false);
    expect(accepts({ kind: 'text', op: 'equals', value: 'x' }, { fold: 'yes' })).toBe(false);
  });

  it('tells filters apart by every new field', () => {
    const make = (cond: FilterCondition, fold?: boolean): SheetFilter => ({
      ...base,
      columns: [{ col: 0, join: 'and', conditions: [cond], values: null, ...(fold ? { fold } : {}) }],
    });
    const top = (count: number, percent?: boolean): FilterCondition => ({
      kind: 'rank',
      op: 'top',
      count,
      ...(percent ? { percent } : {}),
    });
    expect(filtersEqual(make(top(5)), make(top(5)))).toBe(true);
    expect(filtersEqual(make(top(5)), make(top(6)))).toBe(false);
    expect(filtersEqual(make(top(5)), make(top(5, true)))).toBe(false);
    const day = (days: number): FilterCondition => ({ kind: 'date', op: 'lastDays', days });
    expect(filtersEqual(make(day(7)), make(day(30)))).toBe(false);
    const text: FilterCondition = { kind: 'text', op: 'equals', value: 'x' };
    expect(filtersEqual(make(text), make(text, true))).toBe(false);
    expect(filtersEqual(make(text, false), make(text))).toBe(true);
  });
});

describe('RSF persistence of the new criteria', () => {
  const data: RsfData = { name: 'Sheet1', delimiter: ',', rowCount: 6, columnCount: 3, cells: [[0, 0, 'x']] };
  const filter: SheetFilter = {
    top: 0,
    left: 0,
    bottom: 5,
    right: 2,
    headerRow: true,
    columns: [
      {
        col: 0,
        join: 'and',
        conditions: [{ kind: 'text', op: 'matches', value: '東京*' }],
        values: null,
        fold: true,
      },
      {
        col: 1,
        join: 'or',
        conditions: [
          { kind: 'date', op: 'dateBetween', value: '2025-04-01', value2: '2025-04-30' },
          { kind: 'date', op: 'lastDays', days: 7 },
          { kind: 'date', op: 'thisYear' },
        ],
        values: null,
      },
      {
        col: 2,
        join: 'and',
        conditions: [
          { kind: 'rank', op: 'top', count: 10, percent: true },
          { kind: 'rank', op: 'aboveAverage' },
        ],
        values: null,
      },
    ],
  };

  it('round-trips date, rank, pattern and fold criteria', () => {
    const decoded = decodeRsf(encodeRsf({ ...data, filter }));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.data.filter).toEqual(filter);
    }
  });

  it('writes fold only when set, so an existing filter is written as before', () => {
    const plain: SheetFilter = {
      ...filter,
      columns: [
        { col: 0, join: 'and', conditions: [{ kind: 'text', op: 'equals', value: 'a' }], values: null },
      ],
    };
    const tree = rsfTree(encodeRsf({ ...data, filter: plain }));
    expect(tree.sheets[0].filter.columns[0]).toEqual({
      col: 0,
      join: 'and',
      conditions: [{ kind: 'text', op: 'equals', value: 'a' }],
      values: null,
    });
  });

  it('writes a date or rank condition with only the operands its operator uses', () => {
    const stray: SheetFilter = {
      ...filter,
      columns: [
        {
          col: 1,
          join: 'and',
          conditions: [
            { kind: 'date', op: 'today', value: '2025-01-01', value2: '2025-01-02', days: 3 },
            { kind: 'date', op: 'dateAfter', value: '2025-01-01', value2: '2025-01-02', days: 3 },
            { kind: 'rank', op: 'aboveAverage', count: 5, percent: true },
          ],
          values: null,
        },
      ],
    };
    const tree = rsfTree(encodeRsf({ ...data, filter: stray }));
    expect(tree.sheets[0].filter.columns[0].conditions).toEqual([
      { kind: 'date', op: 'today' },
      { kind: 'date', op: 'dateAfter', value: '2025-01-01' },
      { kind: 'rank', op: 'aboveAverage' },
    ]);
  });

  it('drops (and reports) a stored condition kind it does not know, keeping the rest of the file', () => {
    const tree = rsfTree(encodeRsf({ ...data, filter }));
    tree.sheets[0].filter.columns[2].conditions = [{ kind: 'color', op: 'fill', value: '#ff0000' }];
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.data.filter).toBeUndefined();
      expect(decoded.data.filterDropped).toBe(true);
    }
  });
});

describe('moving a filter with inserted and deleted rows and columns', () => {
  const filter: SheetFilter = {
    top: 2,
    left: 1,
    bottom: 10,
    right: 4,
    headerRow: true,
    columns: [
      { col: 2, join: 'and', conditions: [], values: ['a'] },
      { col: 4, join: 'and', conditions: [], values: ['b'] },
    ],
  };

  it('moves or grows with inserted rows', () => {
    expect(shiftFilter(filter, 'row', 'insert', 0, 3)?.filter).toMatchObject({ top: 5, bottom: 13 });
    expect(shiftFilter(filter, 'row', 'insert', 2, 1)?.filter).toMatchObject({ top: 3, bottom: 11 });
    expect(shiftFilter(filter, 'row', 'insert', 5, 2)?.filter).toMatchObject({ top: 2, bottom: 12 });
    expect(shiftFilter(filter, 'row', 'insert', 11, 2)?.filter).toMatchObject({ top: 2, bottom: 10 });
  });

  it('moves or shrinks with deleted rows, and goes when its header or all of it goes', () => {
    expect(shiftFilter(filter, 'row', 'delete', 0, 2)?.filter).toMatchObject({ top: 0, bottom: 8 });
    expect(shiftFilter(filter, 'row', 'delete', 4, 3)?.filter).toMatchObject({ top: 2, bottom: 7 });
    expect(shiftFilter(filter, 'row', 'delete', 8, 10)?.filter).toMatchObject({ top: 2, bottom: 7 });
    expect(shiftFilter(filter, 'row', 'delete', 1, 2)).toBeNull(); // the header row
    expect(shiftFilter(filter, 'row', 'delete', 0, 20)).toBeNull();
    const noHeader = { ...filter, headerRow: false };
    expect(shiftFilter(noHeader, 'row', 'delete', 1, 3)?.filter).toMatchObject({ top: 1, bottom: 7 });
  });

  it('moves criteria with inserted and deleted columns, dropping those on deleted columns', () => {
    const inserted = shiftFilter(filter, 'col', 'insert', 3, 2);
    expect(inserted?.dropped).toBe(false);
    expect(inserted?.filter).toMatchObject({ left: 1, right: 6 });
    expect(inserted?.filter.columns.map((c) => c.col)).toEqual([2, 6]);
    const deleted = shiftFilter(filter, 'col', 'delete', 2, 1);
    expect(deleted?.dropped).toBe(true);
    expect(deleted?.filter).toMatchObject({ left: 1, right: 3 });
    expect(deleted?.filter.columns.map((c) => c.col)).toEqual([3]);
    const before = shiftFilter(filter, 'col', 'delete', 0, 1);
    expect(before?.dropped).toBe(false);
    expect(before?.filter.columns.map((c) => c.col)).toEqual([1, 3]);
    expect(shiftFilter(filter, 'col', 'delete', 0, 10)).toBeNull();
  });

  it('moves the hidden rows with the rows', () => {
    const hidden = new Set([3, 5, 8]);
    expect([...shiftHiddenRows(hidden, 'insert', 4, 2)]).toEqual([3, 7, 10]);
    expect([...shiftHiddenRows(hidden, 'delete', 4, 2)]).toEqual([3, 6]);
  });

  it('moves with several deleted blocks at once, as deleting them one by one from the bottom does', () => {
    const hidden = new Set([4, 6, 9]);
    const blocks = [
      { index: 3, count: 1 },
      { index: 7, count: 2 },
      { index: 5, count: 1 },
    ];
    const moved = filterAfterRowBlocksDeleted(filter, hidden, blocks, 12, 5);
    expect(moved?.filter).toMatchObject({ top: 2, bottom: 6 });
    expect([...(moved?.hidden ?? [])].sort()).toEqual([3, 4, 5]);
    // The input is left alone.
    expect([...hidden]).toEqual([4, 6, 9]);
    expect(filterAfterRowBlocksDeleted(filter, hidden, [{ index: 2, count: 1 }], 12, 5)).toBeNull();
    expect(filterAfterRowBlocksDeleted(filter, hidden, [], 12, 5)?.filter).toEqual(filter);
  });
});
