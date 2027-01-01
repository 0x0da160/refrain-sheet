// SPDX-License-Identifier: MIT
// The list of what a comparison found (`src/core/compare/findings.ts`): every
// difference stands in it, and each entry leads to the rows it is about.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findAll, findInLines, stepsAbout, type Finding } from '../../../src/core/compare/findings';
import { compareLines } from '../../../src/core/compare/lines';
import {
  compareTables,
  type CompareTablesOptions,
  type TableComparison,
} from '../../../src/core/compare/tables';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

async function look(
  before: string,
  after: string,
  options?: CompareTablesOptions,
): Promise<{ found: Finding[]; table: TableComparison }> {
  const [left, right] = [before, after].map((text) => LosslessDocument.fromBytes(utf8(text)));
  const rowsOf = (doc: LosslessDocument): string[][] =>
    Array.from({ length: doc.rowCount }, (_, row) =>
      Array.from({ length: doc.fieldCount(row) }, (_, col) => doc.getDisplayValue(row, col)),
    );
  const table = await compareTables(rowsOf(left), rowsOf(right), options);
  return { found: await findAll(table, { left, right }), table };
}

/** The rows `finding` is about, by their place among the steps. */
function stepsOf(table: TableComparison, finding: Finding): number[] {
  const about = stepsAbout(finding, table.steps, table);
  return table.steps.flatMap((step, at) => (about.has(step) ? [at] : []));
}

const csv = (rows: readonly string[][]): string => rows.map((row) => `${row.join(',')}\n`).join('');

/** Ten people, each with their own name and address. */
const people = Array.from({ length: 10 }, (_, i) => [`0${i}`, `name${i}`, `street ${i * 7}`, '済']);
const head = ['id', 'name', 'address', 'state'];

describe('the findings of a comparison', () => {
  it('has none for the same file', async () => {
    const same = csv([head, ...people]);
    expect((await look(same, same)).found).toEqual([]);
  });

  it('tells values that slipped by a row from values that changed', async () => {
    const after = people.map((row, i) => [row[0], row[1], people[i + 1]?.[2] ?? 'new street', row[3]]);
    after[2][1] = 'renamed';
    const { found } = await look(csv([head, ...people]), csv([head, ...after]));
    expect(found).toMatchObject([
      { kind: 'elsewhere', column: { name: 'address' }, count: 9, at: 0, offset: 1 },
      { kind: 'values', column: { name: 'name' }, count: 1, at: 2 },
      { kind: 'values', column: { name: 'address' }, count: 1 },
    ]);
  });

  it('says of a column of a few values that it cannot tell', async () => {
    const after = people.map((row) => [...row.slice(0, 3), '未']);
    const { found } = await look(csv([head, ...people]), csv([head, ...after]));
    expect(found).toMatchObject([
      { kind: 'values', column: { name: 'state' }, count: 10, isUndecided: true },
    ]);
  });

  it('counts zeros that went apart from other values of the same column', async () => {
    const codes = people.map((row) => [`00${row[0]}`, ...row.slice(1)]);
    const after = codes.map((row) => [String(Number(row[0])), ...row.slice(1)]);
    after[4][0] = 'X4';
    const { found, table } = await look(csv([head, ...codes]), csv([head, ...after]), {
      match: { columns: ['=name'] },
    });
    expect(found).toMatchObject([
      { kind: 'zeros', column: { name: 'id' }, count: 9, at: 0 },
      { kind: 'values', column: { name: 'id' }, count: 1, at: 4 },
    ]);
    expect(found.map((finding) => stepsOf(table, finding))).toEqual([[0, 1, 2, 3, 5, 6, 7, 8, 9], [4]]);
  });

  it('counts rows and leads to the first of each kind', async () => {
    const rows = [...people.slice(0, 3), ['99', 'nina', 'new street', '未'], ...people.slice(4)];
    const { found, table } = await look(csv([head, ...people]), csv([head, ...rows]));
    expect(found).toMatchObject([
      { kind: 'added', count: 1, column: null },
      { kind: 'removed', count: 1, column: null },
    ]);
    for (const finding of found) {
      expect(stepsOf(table, finding)).toEqual([finding.at]);
      expect(table.steps[finding.at].kind).toBe(finding.kind);
    }
  });

  it('names the columns on one side only, renamed or in another order', async () => {
    const rows = people.map(([id, name, address, state]) => [id, address, name, state, 'x']);
    const { found } = await look(
      csv([[...head, 'old'], ...people.map((row) => [...row, 'o'])]),
      csv([['id', 'address', 'full name', 'state', 'new'], ...rows]),
    );
    expect(found.map(({ kind, column }) => [kind, column?.name])).toEqual([
      ['columnRenamed', 'full name'],
      ['columnRemoved', 'old'],
      ['columnAdded', 'new'],
    ]);
    const swapped = await look(
      csv([head, ...people]),
      csv([['name', 'id', 'address', 'state'], ...people.map(([id, name, ...rest]) => [name, id, ...rest])]),
    );
    expect(swapped.found).toMatchObject([{ kind: 'columnsMoved', count: 1 }]);
  });

  it('puts other writing after other values, by column and then by file', async () => {
    const before = csv([head, ...people]);
    const after = before
      .replace('name1,', '"name1",')
      .replace('street 14', 'Street 14')
      .replace('済\n', '済 \n');
    const { found, table } = await look(before, after);
    expect(found).toMatchObject([
      { kind: 'style', column: { name: 'address' }, count: 1, at: 2 },
      { kind: 'style', column: { name: 'state' }, count: 1, at: 0 },
      { kind: 'writing', count: 1, at: 1, writing: { kind: 'quotes' } },
    ]);
    expect(found.map((finding) => stepsOf(table, finding))).toEqual([[2], [0], [1]]);
    expect([...(found[0].column?.reasons ?? [])]).toEqual([['case', 1]]);
  });

  it('names a column that was left out, whether it differs or not', async () => {
    const same = csv([head, ...people]);
    const { found } = await look(same, same, { skip: new Set(['=address']) });
    expect(found).toMatchObject([{ kind: 'skipped', column: { name: 'address' } }]);
  });

  it('reads the lines of two texts, and leads to them', async () => {
    const lines = await compareLines(
      'title\nsame line\nHello\nthe second line of it\nthe end\n',
      'title\nsame line\nhello\nthe second row of it\nthe end\nand more\n',
    );
    const found = findInLines(lines);
    expect(found).toMatchObject([
      { kind: 'values', column: null, count: 1, at: 3 },
      { kind: 'added', column: null, count: 1, at: 5 },
      { kind: 'style', column: null, count: 1, at: 2 },
    ]);
    for (const finding of found) {
      expect([...stepsAbout(finding, lines.steps, null)]).toEqual([lines.steps[finding.at]]);
    }
  });

  it('never stays silent about two files of other bytes', async () => {
    const cell = fc.constantFrom('a', 'b', '1', '01', '', '""', '"a"', ' a', 'A');
    const file = fc.array(fc.tuple(cell, cell, cell), { minLength: 1, maxLength: 8 });
    await fc.assert(
      fc.asyncProperty(file, file, async (a, b) => {
        const [before, after] = [csv([['x', 'y', 'z'], ...a]), csv([['x', 'y', 'z'], ...b])];
        fc.pre(before !== after);
        const { found, table } = await look(before, after);
        expect(found).not.toEqual([]);
        // Every row that differs is one that an entry is about, and every entry leads to one.
        const about = new Set(found.flatMap((finding) => stepsOf(table, finding)));
        table.steps.forEach((step, at) => expect(about.has(at) || step.kind === 'same').toBe(true));
        for (const finding of found.filter(({ at }) => at >= 0)) {
          expect(stepsOf(table, finding)[0]).toBe(finding.at);
        }
        expect(new Set(found.map(({ id }) => id)).size).toBe(found.length);
      }),
      { numRuns: 300 },
    );
  });
});
