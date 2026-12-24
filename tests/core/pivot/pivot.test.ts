// SPDX-License-Identifier: MIT
/**
 * The pivot table engine (`src/core/pivot/index.ts`): grouping at one or more
 * levels, label order and sorting, each aggregation, shares of a total, date
 * grouping, filters, the limit, blanks and non-numeric values, totals,
 * rounding, and the bounds.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  buildPivotTable,
  pivotDataFromRows,
  pivotGroupLabel,
  simplePivotRequest,
  PIVOT_MAX_CELLS,
  PIVOT_MAX_COLUMN_GROUPS,
  PIVOT_MAX_ROW_GROUPS,
  PIVOT_MAX_SOURCE_ROWS,
  type PivotBuildOutcome,
  type PivotData,
  type PivotNode,
  type PivotRequest,
  type PivotTable,
} from '../../../src/core/pivot';

const headers = ['region', 'item', 'amount'];
const rows = [
  ['East', 'pen', '100'],
  ['West', 'pen', '50'],
  ['East', 'ink', '25'],
  ['West', 'ink', ''],
  ['East', 'pen', 'n/a'],
];

/** Region down, item across, the sum of amount: the request each test starts from. */
const base: PivotRequest = simplePivotRequest(0, 1, 2, 'sum');

function build(
  request: Partial<PivotRequest>,
  source: string[][] = rows,
  head: string[] = headers,
): PivotBuildOutcome {
  return buildPivotTable(pivotDataFromRows(head, source), { ...base, ...request });
}

function table(request: Partial<PivotRequest> = {}, source: string[][] = rows): PivotTable {
  const outcome = build(request, source);
  if (!outcome.ok) {
    throw new Error(`unexpected ${outcome.error.code}`);
  }
  return outcome.table;
}

/** Every group in display order, as `[depth, label, ...values of the first value field]`. */
function flat(result: PivotTable, value = 0): (string | number | null)[][] {
  const lines: (string | number | null)[][] = [];
  const walk = (node: PivotNode): void => {
    for (const child of node.children) {
      lines.push([child.depth, child.label, ...child.values[value]]);
      walk(child);
    }
  };
  walk(result.root);
  return lines;
}

const sumOf = (field: number) => ({ field, aggregation: 'sum' as const, showAs: 'value' as const });

describe('buildPivotTable: grouping and totals', () => {
  it('sums by row and column, with row, column, and grand totals', () => {
    const result = table();
    expect(result.columnLabels).toEqual(['ink', 'pen']);
    // East: ink, pen, total (the "n/a" is left out); West: its ink value is blank.
    expect(flat(result)).toEqual([
      [0, 'East', 25, 100, 125],
      [0, 'West', null, 50, 50],
    ]);
    expect(result.root.values[0]).toEqual([25, 150, 175]);
    expect(result.ignoredValues).toBe(1);
    expect(result.summarizedRows).toBe(5);
    expect(result.sourceRows).toBe(5);
  });

  it('counts the non-blank values of each group, so a group of blanks counts zero', () => {
    const result = table({ values: [{ field: 2, aggregation: 'count', showAs: 'value' }] });
    expect(flat(result)).toEqual([
      [0, 'East', 1, 2, 3], // one ink; two pens (the "n/a" is a value, so it counts)
      [0, 'West', 0, 1, 1], // a blank ink, and one pen
    ]);
    expect(result.root.values[0]).toEqual([1, 3, 4]);
    expect(result.ignoredValues).toBe(0);
  });

  it('averages, and takes the minimum and maximum, of the numbers only', () => {
    const one = (aggregation: 'average' | 'min' | 'max') =>
      table({ column: null, values: [{ field: 2, aggregation, showAs: 'value' }] });
    const average = one('average');
    expect(average.columnLabels).toEqual([]);
    expect(flat(average)).toEqual([
      [0, 'East', 62.5],
      [0, 'West', 50],
    ]);
    expect(average.root.values[0]).toEqual([Number((175 / 3).toPrecision(15))]);
    expect(flat(one('min'))).toEqual([
      [0, 'East', 25],
      [0, 'West', 50],
    ]);
    expect(flat(one('max'))).toEqual([
      [0, 'East', 100],
      [0, 'West', 50],
    ]);
  });

  it('counts distinct texts and takes the median, in every group, column and total', () => {
    const source = [
      ['East', 'pen', '1'],
      ['East', 'pen', '1'],
      ['East', 'ink', '4'],
      ['East', 'pen', '10'],
      ['West', 'pen', '7'],
      ['West', 'ink', ''],
      ['West', 'ink', 'x'],
    ];
    const distinct = table({ values: [{ field: 2, aggregation: 'countDistinct', showAs: 'value' }] }, source);
    expect(flat(distinct)).toEqual([
      [0, 'East', 1, 2, 3],
      [0, 'West', 1, 1, 2], // the blank is not a value; "x" is
    ]);
    expect(distinct.root.values[0]).toEqual([2, 3, 5]);
    expect(distinct.ignoredValues).toBe(0);

    const median = table({ values: [{ field: 2, aggregation: 'median', showAs: 'value' }] }, source);
    expect(flat(median)).toEqual([
      [0, 'East', 4, 1, 2.5], // pens 1, 1, 10; all four: 1, 1, 4, 10
      [0, 'West', null, 7, 7], // the ink has no number
    ]);
    expect(median.root.values[0]).toEqual([4, 4, 4]);
    expect(median.ignoredValues).toBe(1);
  });

  it('puts a blank field value in one group, labelled null and listed last', () => {
    const result = table({ column: null }, [
      ['', 'x', '4'],
      ['  ', 'x', '6'],
      ['East', 'x', '1'],
    ]);
    expect(flat(result)).toEqual([
      [0, 'East', 1],
      [0, null, 10],
    ]);
  });

  it('lists numbers first in numeric order, then text in natural order, then the blank group', () => {
    const source = [
      ['10', 'x', '1'],
      ['9', 'x', '1'],
      ['item 10', 'x', '1'],
      ['alpha', 'x', '1'],
      ['item 2', 'x', '1'],
      ['', 'x', '1'],
    ];
    const result = table({ column: null }, source);
    expect(result.root.children.map((node) => node.label)).toEqual([
      '9',
      '10',
      'alpha',
      'item 2',
      'item 10',
      null,
    ]);
  });

  it('reads a row shorter than the header as blank in its missing fields', () => {
    const result = table({ column: null, values: [{ field: 2, aggregation: 'count', showAs: 'value' }] }, [
      ['East', 'pen', '5'],
      ['East'],
    ]);
    expect(flat(result)).toEqual([[0, 'East', 1]]);
  });

  it('adds decimals without binary floating-point noise, and remembers how many places they had', () => {
    const result = table({ column: null, values: [sumOf(1)] }, [
      ['a', '0.1'],
      ['a', '0.25'],
    ]);
    expect(flat(result)).toEqual([[0, 'a', 0.35]]);
    expect(result.decimals).toEqual([2]);
  });

  it('does not read a formatted number such as "1,200" as a number', () => {
    // The command layer reads amounts as plain digits, so this rule matters
    // only for text that really is typed with separators.
    const result = table({ column: null, values: [sumOf(1)] }, [
      ['a', '1,200'],
      ['a', '300'],
    ]);
    expect(flat(result)).toEqual([[0, 'a', 300]]);
    expect(result.ignoredValues).toBe(1);
  });

  it('shows null, not zero, for a cell or total with no number to summarize', () => {
    const result = table({}, [['a', 'x', 'n/a']]);
    expect(flat(result)).toEqual([[0, 'a', null, null]]);
    expect(result.root.values[0]).toEqual([null, null]);
    expect(result.ignoredValues).toBe(1);
  });

  it('leaves a single row of totals when there is no row field', () => {
    const result = table({ rows: [] });
    expect(result.root.children).toEqual([]);
    expect(result.root.values[0]).toEqual([25, 150, 175]);
  });

  it('does not change the source rows, and reads each field once', () => {
    const source = rows.map((row) => [...row]);
    const data = pivotDataFromRows(headers, source);
    const column = vi.spyOn(data, 'column');
    const outcome = buildPivotTable(data, {
      ...base,
      values: [sumOf(2), { field: 2, aggregation: 'count', showAs: 'value' }],
      filters: [{ field: 0, dateGroup: null, exclude: ['South'] }],
    });
    expect(outcome.ok).toBe(true);
    expect(source).toEqual(rows);
    // region and item as shown; amount as plain values once, for both of its values.
    expect(column.mock.calls).toEqual([
      [0, false],
      [1, false],
      [2, true],
    ]);
  });
});

describe('buildPivotTable: several row fields and values', () => {
  const sales = [
    ['East', 'pen', 'red', '10'],
    ['East', 'pen', 'blue', '20'],
    ['East', 'ink', 'red', '5'],
    ['West', 'pen', 'red', '7'],
    ['West', 'ink', 'blue', '1'],
    ['West', 'ink', 'blue', '2'],
  ];
  const four = ['region', 'item', 'color', 'amount'];
  const run = (request: Partial<PivotRequest>): PivotTable => {
    const outcome = buildPivotTable(pivotDataFromRows(four, sales), {
      ...simplePivotRequest(0, null, 3, 'sum'),
      ...request,
    });
    if (!outcome.ok) throw new Error(outcome.error.code);
    return outcome.table;
  };

  it('nests each row field inside the one before it, each group holding its subtotal', () => {
    const result = run({
      rows: [
        { field: 0, dateGroup: null },
        { field: 1, dateGroup: null },
      ],
    });
    expect(flat(result)).toEqual([
      [0, 'East', 35],
      [1, 'ink', 5],
      [1, 'pen', 30],
      [0, 'West', 10],
      [1, 'ink', 3],
      [1, 'pen', 7],
    ]);
    expect(result.root.values[0]).toEqual([45]);
  });

  it('goes three levels deep, with a column field across', () => {
    const result = run({
      rows: [
        { field: 0, dateGroup: null },
        { field: 1, dateGroup: null },
        { field: 2, dateGroup: null },
      ],
      column: { field: 2, dateGroup: 'year' },
    });
    // The color is both the third row field and, grouped by year, the column: different groupings.
    expect(result.columnLabels).toEqual(['blue', 'red']);
    expect(flat(result).slice(0, 4)).toEqual([
      [0, 'East', 20, 15, 35],
      [1, 'ink', null, 5, 5],
      [2, 'red', null, 5, 5],
      [1, 'pen', 20, 10, 30],
    ]);
  });

  it('summarizes several values side by side, and counts ignored values only for numeric ones', () => {
    const result = run({
      values: [
        sumOf(3),
        { field: 3, aggregation: 'count', showAs: 'value' },
        { field: 1, aggregation: 'countDistinct', showAs: 'value' },
        { field: 1, aggregation: 'max', showAs: 'value' },
      ],
    });
    expect(result.root.children.map((node) => node.values)).toEqual([
      [[35], [3], [2], [null]],
      [[10], [3], [2], [null]],
    ]);
    expect(result.root.values).toEqual([[45], [6], [2], [null]]);
    // Six item names are not numbers for the maximum; the distinct count ignores nothing.
    expect(result.ignoredValues).toBe(6);
  });
});

describe('buildPivotTable: shares, sorting and the limit', () => {
  it('shows a value as a share of the grand total, its row, or its column', () => {
    const share = (showAs: 'percentOfTotal' | 'percentOfRow' | 'percentOfColumn') =>
      flat(table({ values: [{ field: 2, aggregation: 'sum', showAs }] }));
    expect(share('percentOfTotal')).toEqual([
      [0, 'East', 0.142857142857143, 0.571428571428571, 0.714285714285714],
      [0, 'West', null, 0.285714285714286, 0.285714285714286],
    ]);
    expect(share('percentOfRow')).toEqual([
      [0, 'East', 0.2, 0.8, 1],
      [0, 'West', null, 1, 1],
    ]);
    expect(share('percentOfColumn')).toEqual([
      [0, 'East', 1, 0.666666666666667, 0.714285714285714],
      [0, 'West', null, 0.333333333333333, 0.285714285714286],
    ]);
  });

  it('leaves a share of a zero total blank', () => {
    const result = table(
      { column: null, values: [{ field: 2, aggregation: 'sum', showAs: 'percentOfTotal' }] },
      [
        ['a', 'x', '5'],
        ['b', 'x', '-5'],
      ],
    );
    expect(flat(result)).toEqual([
      [0, 'a', null],
      [0, 'b', null],
    ]);
  });

  const scores = [
    ['b', 'x', '5'],
    ['a', 'x', '5'],
    ['c', 'x', '9'],
    ['', 'x', '1'],
    ['d', 'x', 'n/a'],
  ];
  const order = (request: Partial<PivotRequest>): (string | null)[] =>
    table({ column: null, ...request }, scores).root.children.map((node) => node.label);

  it('sorts row groups by label either way, keeping the blank group last', () => {
    expect(order({ sort: 'labelAsc' })).toEqual(['a', 'b', 'c', 'd', null]);
    expect(order({ sort: 'labelDesc' })).toEqual(['d', 'c', 'b', 'a', null]);
  });

  it('sorts row groups by their total, ties by label, and a group with nothing to show last', () => {
    expect(order({ sort: 'valueDesc' })).toEqual(['c', 'a', 'b', null, 'd']);
    expect(order({ sort: 'valueAsc' })).toEqual([null, 'a', 'b', 'c', 'd']);
  });

  it('keeps only the first groups of the first row field, and leaves the rest out of the totals', () => {
    const result = table({ column: null, sort: 'valueDesc', limit: 2 }, scores);
    expect(flat(result)).toEqual([
      [0, 'c', 9],
      [0, 'a', 5],
    ]);
    expect(result.root.values[0]).toEqual([14]);
    expect(result.summarizedRows).toBe(2);
    // A limit at or above the number of groups changes nothing.
    expect(table({ column: null, limit: 5 }, scores).root.children).toHaveLength(5);
  });
});

describe('buildPivotTable: dates and filters', () => {
  const dated = [
    ['2025-01-15', 'pen', '1'],
    ['2025/2/3', 'pen', '2'],
    ['2025年4月1日', 'ink', '4'],
    ['2026-01-02 10:30', 'pen', '8'],
    ['someday', 'ink', '16'],
    ['', 'ink', '32'],
  ];
  const by = (dateGroup: 'year' | 'quarter' | 'month' | 'day') =>
    table({ rows: [{ field: 0, dateGroup }], column: null }, dated).root.children.map((node) => [
      node.label,
      node.values[0][0],
    ]);

  it('groups dates by year, quarter, month or day, and keeps other text as it is', () => {
    expect(by('year')).toEqual([
      ['2025', 7],
      ['2026', 8],
      ['someday', 16],
      [null, 32],
    ]);
    expect(by('quarter').map(([label]) => label)).toEqual(['2025-Q1', '2025-Q2', '2026-Q1', 'someday', null]);
    expect(by('month').map(([label]) => label)).toEqual([
      '2025-01',
      '2025-02',
      '2025-04',
      '2026-01',
      'someday',
      null,
    ]);
    expect(by('day').map(([label]) => label)).toEqual([
      '2025-01-15',
      '2025-02-03',
      '2025-04-01',
      '2026-01-02',
      'someday',
      null,
    ]);
  });

  it('labels one text the same way the engine groups it', () => {
    expect(pivotGroupLabel(' 2025-12-31 ', 'quarter')).toBe('2025-Q4');
    expect(pivotGroupLabel('2025-02-30', 'month')).toBe('2025-02-30');
    expect(pivotGroupLabel('  ', 'year')).toBeNull();
    expect(pivotGroupLabel('East', null)).toBe('East');
  });

  it('groups by year, then month, of the same field', () => {
    const result = table(
      {
        rows: [
          { field: 0, dateGroup: 'year' },
          { field: 0, dateGroup: 'month' },
        ],
        column: null,
        filters: [{ field: 0, dateGroup: 'year', exclude: ['someday', null] }],
      },
      dated,
    );
    expect(flat(result)).toEqual([
      [0, '2025', 7],
      [1, '2025-01', 1],
      [1, '2025-02', 2],
      [1, '2025-04', 4],
      [0, '2026', 8],
      [1, '2026-01', 8],
    ]);
  });

  it('leaves out the rows of excluded labels, from every group and total', () => {
    const result = table({ filters: [{ field: 1, dateGroup: null, exclude: ['ink'] }] });
    expect(result.columnLabels).toEqual(['pen']);
    expect(flat(result)).toEqual([
      [0, 'East', 100, 100],
      [0, 'West', 50, 50],
    ]);
    expect(result.root.values[0]).toEqual([150, 150]);
    expect(result.summarizedRows).toBe(3);
    // Two filters both apply; the blank group can be left out too.
    const both = table({
      filters: [
        { field: 1, dateGroup: null, exclude: ['ink'] },
        { field: 0, dateGroup: null, exclude: ['West', null] },
      ],
    });
    expect(flat(both)).toEqual([[0, 'East', 100, 100]]);
  });

  it('summarizes nothing, and shows blank totals, when the filters leave no rows', () => {
    const result = table({ filters: [{ field: 0, dateGroup: null, exclude: ['East', 'West'] }] });
    expect(result.root.children).toEqual([]);
    expect(result.columnLabels).toEqual([]);
    expect(result.root.values[0]).toEqual([null]);
    expect(result.summarizedRows).toBe(0);
  });
});

describe('buildPivotTable: rejected requests', () => {
  it('rejects a table with no columns, one with no data rows, and settings with no value', () => {
    expect(build({}, rows, [])).toMatchObject({ ok: false, error: { code: 'noColumns' } });
    expect(build({}, [])).toMatchObject({ ok: false, error: { code: 'noRows' } });
    expect(build({ values: [] })).toMatchObject({ ok: false, error: { code: 'noValues' } });
  });

  it('rejects a field outside the header, and the same grouping used twice', () => {
    const fails = (request: Partial<PivotRequest>, code: string) =>
      expect(build(request)).toMatchObject({ ok: false, error: { code } });
    fails({ rows: [{ field: 3, dateGroup: null }] }, 'fieldOutOfRange');
    fails({ values: [sumOf(-1)] }, 'fieldOutOfRange');
    fails({ column: { field: 7, dateGroup: null } }, 'fieldOutOfRange');
    fails({ filters: [{ field: 9, dateGroup: null, exclude: [] }] }, 'fieldOutOfRange');
    fails({ column: { field: 0, dateGroup: null } }, 'sameField');
    fails(
      {
        rows: [
          { field: 1, dateGroup: 'day' },
          { field: 1, dateGroup: 'day' },
        ],
      },
      'sameField',
    );
  });

  it('rejects settings past their bounds', () => {
    const fails = (request: Partial<PivotRequest>) =>
      expect(build(request)).toMatchObject({ ok: false, error: { code: 'invalidSettings' } });
    fails({ limit: 0 });
    fails({ limit: 1.5 });
    fails({ values: Array.from({ length: 6 }, () => sumOf(2)) });
    fails({
      rows: [0, 1, 2, 0].map((field, i) => ({ field, dateGroup: i === 3 ? ('year' as const) : null })),
      column: null,
    });
  });

  it('rejects more source rows than the engine reads, rather than summarizing a cut-off table', () => {
    const data: PivotData = {
      headers,
      rowCount: PIVOT_MAX_SOURCE_ROWS + 1,
      column: () => {
        throw new Error('not read');
      },
    };
    expect(buildPivotTable(data, base)).toMatchObject({
      ok: false,
      error: { code: 'tooManyRows', params: { max: PIVOT_MAX_SOURCE_ROWS } },
    });
  });

  it('rejects more row groups, column groups or cells than the output can hold', () => {
    const manyRows = Array.from({ length: PIVOT_MAX_ROW_GROUPS + 1 }, (_, i) => [`r${i}`, 'x', '1']);
    expect(build({ column: null }, manyRows)).toMatchObject({
      ok: false,
      error: { code: 'tooManyRowGroups', params: { max: PIVOT_MAX_ROW_GROUPS } },
    });
    // 101 regions by 100 items: few values per field, but every pair once, so too many groups once nested.
    const nested = Array.from({ length: 10_100 }, (_, i) => [`r${i % 101}`, `i${i % 100}`, '1']);
    expect(
      build(
        {
          rows: [
            { field: 0, dateGroup: null },
            { field: 1, dateGroup: null },
          ],
          column: null,
        },
        nested,
      ),
    ).toMatchObject({ ok: false, error: { code: 'tooManyRowGroups' } });
    const manyColumns = Array.from({ length: PIVOT_MAX_COLUMN_GROUPS + 1 }, (_, i) => ['a', `c${i}`, '1']);
    expect(build({}, manyColumns)).toMatchObject({
      ok: false,
      error: { code: 'tooManyColumnGroups', params: { max: PIVOT_MAX_COLUMN_GROUPS } },
    });
    const wide = Array.from({ length: 5_000 }, (_, i) => [`r${i}`, `c${i % 256}`, '1']);
    expect(build({}, wide)).toMatchObject({
      ok: false,
      error: { code: 'tooManyCells', params: { max: PIVOT_MAX_CELLS } },
    });
  });
});
