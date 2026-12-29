// SPDX-License-Identifier: MIT
/** Rows and columns added to a Markdown table and deleted from it (`src/core/markdown/table-edit.ts`). */
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../../../src/core/markdown';
import { blockToMarkdown } from '../../../src/core/markdown/serialize';
import {
  canEditTable,
  editTable,
  emptyTable,
  type MarkdownTable,
  type MarkdownTableEdit,
} from '../../../src/core/markdown/table-edit';

const table = (...lines: string[]): MarkdownTable => parseMarkdown(lines.join('\n'))[0] as MarkdownTable;

/** The lines of the table after `edit` at a cell, then where the caret is. */
function edited(from: MarkdownTable, edit: MarkdownTableEdit, row: number, column: number): string[] {
  const { table: to, at } = editTable(from, edit, { row, column });
  const lines = blockToMarkdown(to).split('\n');
  // What is written is read back as the same table.
  expect(parseMarkdown(lines.join('\n'))).toEqual([to]);
  return [...lines, `${at.row},${at.column}`];
}

const fruit = table('| **Name** | Price |', '| :-- | --: |', '| Apple | 120 |', '| Pear | 90<br>80 |');

describe('rows of a Markdown table', () => {
  it('are added empty above or below the one with the caret', () => {
    expect(edited(fruit, 'rowBelow', 1, 1)).toEqual([
      '| **Name** | Price |',
      '| :--- | ---: |',
      '| Apple | 120 |',
      '|  |  |',
      '| Pear | 90<br>80 |',
      '2,1',
    ]);
    expect(edited(fruit, 'rowAbove', 1, 0).slice(2, 4)).toEqual(['|  |  |', '| Apple | 120 |']);
    expect(edited(fruit, 'rowBelow', 0, 0).slice(2, 4)).toEqual(['|  |  |', '| Apple | 120 |']);
    expect(edited(fruit, 'rowBelow', 2, 0).slice(4)).toEqual(['|  |  |', '3,0']);
  });

  it('are deleted, with the caret in the one that comes next, or in the last', () => {
    expect(edited(fruit, 'deleteRow', 1, 1).slice(2)).toEqual(['| Pear | 90<br>80 |', '1,1']);
    expect(edited(fruit, 'deleteRow', 2, 1).slice(2)).toEqual(['| Apple | 120 |', '1,1']);
  });

  it('give the table another heading row at the top', () => {
    expect(edited(fruit, 'rowAbove', 0, 1)).toEqual([
      '|  |  |',
      '| :--- | ---: |',
      '| **Name** | Price |',
      '| Apple | 120 |',
      '| Pear | 90<br>80 |',
      '0,1',
    ]);
    expect(edited(fruit, 'deleteRow', 0, 0)).toEqual([
      '| Apple | 120 |',
      '| :--- | ---: |',
      '| Pear | 90<br>80 |',
      '0,0',
    ]);
  });
});

describe('columns of a Markdown table', () => {
  it('are added empty on either side, and the others keep their alignment', () => {
    expect(edited(fruit, 'columnRight', 1, 0)).toEqual([
      '| **Name** |  | Price |',
      '| :--- | --- | ---: |',
      '| Apple |  | 120 |',
      '| Pear |  | 90<br>80 |',
      '1,1',
    ]);
    expect(edited(fruit, 'columnLeft', 0, 0).slice(0, 2)).toEqual([
      '|  | **Name** | Price |',
      '| --- | :--- | ---: |',
    ]);
  });

  it('are deleted with their alignment, down to one', () => {
    const names = editTable(fruit, 'deleteColumn', { row: 2, column: 1 });
    expect(names.at).toEqual({ row: 2, column: 0 });
    expect(edited(names.table, 'rowBelow', 0, 0)).toEqual([
      '| **Name** |',
      '| :--- |',
      '|  |',
      '| Apple |',
      '| Pear |',
      '1,0',
    ]);
  });
});

it('gives short rows the cells they lack, so that every cell stays in its column', () => {
  const ragged = table('| a | b |', '| --- | --- |', '| 1 |', '| 1 | 2 | 3 |');
  expect(edited(ragged, 'columnRight', 0, 1)).toEqual([
    '| a | b |  |  |',
    '| --- | --- | --- | --- |',
    '| 1 |  |  |  |',
    '| 1 | 2 |  | 3 |',
    '0,2',
  ]);
});

it('keeps the last row and the last column', () => {
  const place = { row: 0, column: 0, rows: 1, columns: 1 };
  expect(canEditTable('deleteRow', place)).toBe(false);
  expect(canEditTable('deleteColumn', place)).toBe(false);
  expect(canEditTable('rowAbove', place)).toBe(true);
  expect(canEditTable('deleteRow', { ...place, rows: 2 })).toBe(true);
  expect(canEditTable('deleteColumn', { ...place, columns: 2 })).toBe(true);
});

it('leaves the table it was given as it was', () => {
  const before = structuredClone(fruit);
  for (const edit of ['rowAbove', 'deleteRow', 'columnLeft', 'deleteColumn'] as const) {
    editTable(fruit, edit, { row: 1, column: 1 });
  }
  expect(fruit).toEqual(before);
});

it('makes a table of empty cells', () => {
  expect(blockToMarkdown(emptyTable(2, 1))).toBe('|  |  |\n| --- | --- |\n|  |  |');
});
