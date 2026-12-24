// SPDX-License-Identifier: MIT
/**
 * Planning saved steps on a CSV file (`src/core/csv/steps-plan.ts`): each
 * step sees what the steps before it would leave, nothing is written while
 * planning, and the result is one set of cell changes in the form an
 * undoable `cells` operation takes and one set of rows to delete.
 */
import { describe, expect, it } from 'vitest';
import { planCsvSteps, type CsvStepsPlan } from '../../../src/core/csv/steps-plan';
import type { ResolvedCsvStep } from '../../../src/core/csv/steps';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { doc } from '../../support/helpers';

async function plan(d: LosslessDocument, steps: ResolvedCsvStep[], headerRow = true): Promise<CsvStepsPlan> {
  const result = await planCsvSteps(d, steps, { headerRow });
  if (!result || !('plan' in result)) throw new Error(`no plan: ${JSON.stringify(result)}`);
  return result.plan;
}

const trim = (...columns: number[]): ResolvedCsvStep => ({
  kind: 'cleanUp',
  options: { tool: 'trim' },
  columns,
});
const pad = (digits: number, ...columns: number[]): ResolvedCsvStep => ({
  kind: 'cleanUp',
  options: { tool: 'zeroPad', digits },
  columns,
});
const dedupe = (...columns: number[]): ResolvedCsvStep => ({ kind: 'removeDuplicateRows', columns });

describe('planning steps', () => {
  it('lets each step see the values the steps before it leave, and leaves the headings alone', async () => {
    const d = doc('id ,name\n 7,Ann\n12 ,Bob\n345,Cy\n');
    const { changes, deletion, counts } = await plan(d, [trim(0), pad(4, 0)]);
    expect(counts).toEqual([2, 3]);
    expect(deletion).toBeNull();
    expect(changes).toEqual([
      { row: 1, col: 0, before: null, after: '0007' },
      { row: 2, col: 0, before: null, after: '0012' },
      { row: 3, col: 0, before: null, after: '0345' },
    ]);
    // Nothing is written while planning.
    expect(d.getValue(1, 0)).toBe(' 7');
  });

  it('names the step whose pattern takes too long to match some value', async () => {
    const replace: ResolvedCsvStep = {
      kind: 'cleanUp',
      options: { tool: 'replace', find: '(a+)+\\1?b', replacement: '', matchCase: true, regex: true },
      columns: [0],
    };
    const d = doc(`v\n${'a'.repeat(3000)}\n`);
    expect(await planCsvSteps(d, [trim(0), replace], { headerRow: true })).toEqual({ tooSlow: 1 });
  });

  it('compares the values earlier steps leave when looking for duplicates', async () => {
    const d = doc('id,name\n1,Ann\n 1,Ann \n2,Bob\n');
    const { changes, deletion, counts } = await plan(d, [trim(0, 1), dedupe(0, 1)]);
    expect(counts).toEqual([2, 1]);
    expect(deletion?.rows).toEqual([2]);
    expect(Array.from(deletion?.records ?? [])).toEqual([2]);
    // The trimmed values sit in the row that is deleted, so no edit is left behind in it.
    expect(changes).toEqual([]);
  });

  it('skips rows an earlier step deletes, and counts only what each step itself does', async () => {
    const d = doc('id,v\n1, a\n1, b\n2, c\n');
    const { changes, deletion, counts } = await plan(d, [dedupe(0), trim(1)]);
    expect(deletion?.rows).toEqual([2]);
    expect(counts).toEqual([1, 2]);
    expect(changes.map((c) => [c.row, c.after])).toEqual([
      [1, 'a'],
      [3, 'c'],
    ]);
  });

  it('includes row 1 without a header row', async () => {
    const d = doc(' a\n b\n');
    expect((await plan(d, [trim(0)], false)).counts).toEqual([2]);
    expect((await plan(d, [trim(0)], true)).counts).toEqual([1]);
  });

  it('names an earlier edit as the value before, and the original value as null', async () => {
    const d = doc('h\nx\n y\n');
    d.setValue(1, 0, ' x');
    d.setValue(2, 0, 'y');
    const { changes } = await plan(d, [
      { kind: 'cleanUp', options: { tool: 'case', to: 'upper' }, columns: [0] },
      trim(0),
    ]);
    expect(changes).toEqual([
      { row: 1, col: 0, before: ' x', after: 'X' },
      { row: 2, col: 0, before: 'y', after: 'Y' },
    ]);
    // A step that brings a value back to the original names it as null.
    const back = await plan(doc('h\nab\n'), [
      {
        kind: 'cleanUp',
        options: { tool: 'replace', find: 'ab', replacement: 'x', matchCase: true, regex: false },
        columns: [0],
      },
      {
        kind: 'cleanUp',
        options: { tool: 'replace', find: 'x', replacement: 'ab', matchCase: true, regex: false },
        columns: [0],
      },
    ]);
    expect(back.counts).toEqual([1, 1]);
    expect(back.changes).toEqual([]);
  });

  it('leaves alone a column a short row does not reach', async () => {
    const d = doc('a,b\n1\n2, x\n');
    const { changes } = await plan(d, [trim(1)]);
    expect(changes).toEqual([{ row: 2, col: 1, before: null, after: 'x' }]);
  });

  it('names the step whose deletion the file refuses, and plans nothing', async () => {
    // Deleting the second "a" would put a bare CR next to a blank LF row: they would read as one CRLF.
    const d = doc('a\ra\n\nc\n');
    const result = await planCsvSteps(d, [trim(0), dedupe(0)], { headerRow: false });
    expect(result).toEqual({ refused: { step: 1, rows: [1], reason: 'line-ending-fusion' } });
  });

  it('stops when asked, and reports progress over all steps', async () => {
    const d = doc('h\n1\n2\n3\n');
    expect(await planCsvSteps(d, [trim(0)], { headerRow: true, shouldStop: () => true })).toBeNull();
    // Progress comes between time slices, so it takes a file longer than one slice.
    const rows = 30_000;
    const long = doc(`h\n${Array.from({ length: rows }, (_, i) => `${i % 7}\n`).join('')}`);
    const seen: Array<[number, number]> = [];
    const result = await planCsvSteps(long, [trim(0), dedupe(0)], {
      headerRow: true,
      onProgress: (done, total) => seen.push([done, total]),
    });
    expect(result && 'plan' in result ? result.plan.counts : null).toEqual([0, rows - 7]);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every(([, total]) => total === 2 * rows)).toBe(true);
    expect(seen.some(([done]) => done > rows)).toBe(true);
  });
});

describe('planning Remove Notes Above Table', () => {
  const notes: ResolvedCsvStep = { kind: 'removeLeadingNotes' };
  /** A report download with three notes above its table, as Google Analytics 4 writes one. */
  const REPORT =
    '# ----\r\n# Events\r\n# Start date: 20261101\r\nEvent name, Event count\r\n' +
    'page_view, 4\r\npage_view,4\r\nscroll,2\r\n';

  it('deletes the notes first and starts the other steps at the headings after them', async () => {
    const d = doc(REPORT);
    const { changes, deletion, counts } = await plan(d, [notes, trim(1), dedupe(0, 1)]);
    expect(counts).toEqual([3, 1, 1]);
    expect(deletion?.rows).toEqual([0, 1, 2, 5]);
    expect(Array.from(deletion?.records ?? [])).toEqual([0, 1, 2, 5]);
    // Row 4 holds the headings once the notes are gone: trimmed, " Event count" would change.
    expect(changes).toEqual([{ row: 4, col: 1, before: null, after: '4' }]);
  });

  it('starts at the first row after the notes without a header row too', async () => {
    const d = doc('# note\na, b\nc, d\n');
    const { changes, deletion, counts } = await plan(d, [notes, trim(1)], false);
    expect(counts).toEqual([1, 2]);
    expect(deletion?.rows).toEqual([0]);
    expect(changes.map((c) => [c.row, c.after])).toEqual([
      [1, 'b'],
      [2, 'd'],
    ]);
  });

  it('deletes nothing from a file without notes, and the other steps start at row 1', async () => {
    const d = doc('id,v\n1, a\n');
    const { deletion, counts } = await plan(d, [notes, trim(1)]);
    expect(counts).toEqual([0, 1]);
    expect(deletion).toBeNull();
  });

  it('runs only as the first step', async () => {
    await expect(planCsvSteps(doc(REPORT), [trim(0), notes], { headerRow: true })).rejects.toThrow(
      /first step/,
    );
  });

  it('reports progress over the steps that go through the rows', async () => {
    const rows = 30_000;
    const long = doc(`# report\nh,v\n${Array.from({ length: rows }, (_, i) => `${i % 7},x\n`).join('')}`);
    const seen: Array<[number, number]> = [];
    const result = await planCsvSteps(long, [notes, trim(0)], {
      headerRow: true,
      onProgress: (done, total) => seen.push([done, total]),
    });
    expect(result && 'plan' in result ? result.plan.counts : null).toEqual([1, 0]);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every(([done, total]) => total === rows && done <= total)).toBe(true);
  });
});
