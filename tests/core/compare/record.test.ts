// SPDX-License-Identifier: MIT
// What two files differ in, as a change record lists it
// (`src/core/compare/record.ts`): each cell by its place in both files, the
// rows in full, and the counts whole even where the list is cut.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findAll } from '../../../src/core/compare/findings';
import { changesOfComparison } from '../../../src/core/compare/record';
import { compareTables, type CompareTablesOptions } from '../../../src/core/compare/tables';
import type { ChangeRecordChanges } from '../../../src/core/csv/change-record';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';

const rowsOf = (doc: LosslessDocument): string[][] =>
  Array.from({ length: doc.rowCount }, (_, row) =>
    Array.from({ length: doc.fieldCount(row) }, (_, col) => doc.getDisplayValue(row, col)),
  );

async function recorded(
  before: string,
  after: string,
  options?: CompareTablesOptions,
  room?: number,
): Promise<ChangeRecordChanges> {
  const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
  const [left, right] = [before, after].map((text) => LosslessDocument.fromBytes(utf8(text)));
  const table = await compareTables(rowsOf(left), rowsOf(right), options);
  return changesOfComparison(table, await findAll(table, { left, right }), room);
}

describe('the changes of a comparison', () => {
  it('name a cell by its place in both files, its heading and what its row is known by', async () => {
    const before = 'id,name,town\nN1,Ann,Rome\nN2,Bob,Oslo\nN3,Cy,Bern\n';
    const after = 'id,town,name\nN0,Kyiv,Di\nN1,Rome,Ann\nN2,Lima,bob\n';
    expect(await recorded(before, after)).toMatchObject({
      counts: {
        ...{ cells: 1, restyledCells: 1, addedRows: 1, deletedRows: 1 },
        ...{ movedRows: 0, movedColumns: 1, notes: 0 },
      },
      cells: [
        {
          ...{ row: 3, col: 1, beforeRow: 2, beforeCol: 2, heading: 'town', key: ['N2'] },
          ...{ before: 'Oslo', after: 'Lima' },
        },
        {
          ...{ row: 3, col: 2, beforeRow: 2, beforeCol: 1, heading: 'name', key: ['N2'] },
          ...{ before: 'Bob', after: 'bob', style: 'case' },
        },
      ],
      addedRows: [{ row: 1, values: ['N0', 'Kyiv', 'Di'] }],
      deletedRows: [{ row: 3, values: ['N3', 'Cy', 'Bern'] }],
    });
  });

  it('have no heading and no key where the files have none', async () => {
    const { cells, columns } = await recorded('1,5\n2,6\n', '1,5\n2,7\n', { header: 'no', match: 'order' });
    expect(cells).toEqual([{ row: 1, col: 1, beforeRow: 1, beforeCol: 1, before: '6', after: '7' }]);
    expect(columns).toEqual({ added: [], deleted: [], renamed: [] });
  });

  it('name the columns that only one file has, and the ones with another heading', async () => {
    const { columns } = await recorded(
      'id,name,old,Town (2025)\nN1,Ann,x,Rome\nN2,Bob,y,Oslo\nN3,Cy,z,Bern\n',
      'id,new,name,Town (2026)\nN1,1,Ann,Rome\nN2,2,Bob,Oslo\nN3,3,Cy,Bern\n',
    );
    expect(columns).toEqual({
      added: [{ col: 1, heading: 'new' }],
      deleted: [{ col: 2, heading: 'old' }],
      renamed: [{ col: 3, beforeCol: 3, before: 'Town (2025)', after: 'Town (2026)' }],
    });
  });

  it('say how far the values of a column went, and how the files are written', async () => {
    const people = Array.from({ length: 12 }, (_, i) => [`N${i}`, `name${i}`, `street ${i * 7}`]);
    const text = (rows: string[][], end: string): string =>
      [['id', 'name', 'address'], ...rows].map((row) => row.join(',') + end).join('');
    const slipped = people.map((row, i) => [row[0], row[1], people[i + 1]?.[2] ?? 'new']);
    const { moved, writing } = await recorded(text(people, '\n'), text(slipped, '\r\n'));
    expect(moved).toEqual([{ col: 2, heading: 'address', rows: 11, offset: 1 }]);
    expect(writing).toEqual([{ kind: 'lineEndings', before: 'lf', after: 'crlf', count: 0 }]);
  });

  it('count everything but list only as much as there is room for, other values first', async () => {
    const rows = Array.from({ length: 6 }, (_, i) => `N${i},a${i},b${i}`);
    const before = ['id,a,b', ...rows, ''].join('\n');
    const after = ['id,a,b', ...rows.map((row, i) => `${row.toUpperCase()}${i < 3 ? 'x' : ''}`), ''].join(
      '\n',
    );
    const all = await recorded(before, after);
    expect([all.counts.cells, all.counts.restyledCells]).toEqual([3, 9]);
    expect(all.cells.map(({ style }) => style ?? 'value')).toEqual([
      ...Array<string>(3).fill('value'),
      ...Array<string>(9).fill('case'),
    ]);
    const few = await recorded(before, after, undefined, 5);
    expect(few.counts).toEqual(all.counts);
    expect(few.cells).toEqual(all.cells.slice(0, 5));
    expect((await recorded(before, after, undefined, 0)).cells).toEqual([]);
  });

  it('lead from every row of the file before to the one after', async () => {
    const value = fc.constantFrom('', '1', '2', 'x', 'X', ' x', '001');
    const table = fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'), fc.tuple(value, value), {
      minKeys: 1,
    });
    await fc.assert(
      fc.asyncProperty(table, table, async (left, right) => {
        const lines = (of: typeof left): string[][] =>
          Object.entries(of).map(([key, pair]) => [key, ...pair]);
        const text = (of: typeof left): string =>
          [['key', 'p', 'q'], ...lines(of)].map((row) => `${row.join(',')}\n`).join('');
        const found = await recorded(text(left), text(right), {
          match: { columns: ['=key'] },
          header: 'yes',
        });
        const before = [['key', 'p', 'q'], ...lines(left)];
        for (const { beforeRow, beforeCol, before: was, after } of found.cells) {
          expect(before[beforeRow][beforeCol]).toBe(was);
          before[beforeRow][beforeCol] = after!;
        }
        const gone = new Set(found.deletedRows.map(({ row }) => row));
        const result = before.filter((_, row) => !gone.has(row));
        result.push(...found.addedRows.map(({ values }) => values!));
        const byKey = (rows: string[][]): string[][] => rows.slice(1).sort((a, b) => (a[0] < b[0] ? -1 : 1));
        expect(byKey(result)).toEqual(byKey([['key', 'p', 'q'], ...lines(right)]));
      }),
    );
  });
});
