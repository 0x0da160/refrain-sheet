// SPDX-License-Identifier: MIT
/** Hidden rows and columns as spans, and how an `.rsf` file keeps them. */
import { describe, expect, it } from 'vitest';
import {
  countHidden,
  edgesPast,
  hiddenLines,
  type HiddenSpans,
  moveSpans,
  pastHidden,
  shiftSpansForDelete,
  shiftSpansForInsert,
  spanAt,
  spansEqual,
  spanToText,
  spansWithin,
  tidySpans,
  withShown,
} from '../../../src/core/workbook/hidden-lines';
import { mergeIndex } from '../../../src/core/workbook/merged-cells';
import { joinedCells } from '../../../src/core/workbook/merged-layout';
import { RsfDocument } from '../../../src/core/rsf/document';
import { decodeRsf, encodeRsf, type RsfData, rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';
import { numbers } from '../../support/xlsx-edits';

/** `3 5-7` as spans of the lines 3 and 5 to 7. */
const spans = (text: string): HiddenSpans =>
  text
    .split(' ')
    .filter(Boolean)
    .map((part) => part.split('-').map(Number))
    .map(([from, to = from]) => ({ from, to }));
const texts = (list: HiddenSpans): string =>
  list.map(({ from, to }) => (from === to ? `${from}` : `${from}-${to}`)).join(' ');

describe('hidden lines', () => {
  it('are spans in order, none touching the next, and never all there are', () => {
    expect(texts(tidySpans(spans('5-7 1 2 6-9 12-20'), 15))).toBe('1-2 5-9 12-14');
    expect(texts(tidySpans(spans('3 20'), 15))).toBe('3');
    expect(tidySpans(spans('0-3 4-20'), 15)).toEqual([]);
    expect(texts(tidySpans(spans('0-3 5-20'), 15))).toBe('0-3 5-14');
    expect(spansEqual(spans('1-2 4'), tidySpans(spans('4 2 1')))).toBe(true);
    expect(spansEqual(spans('1-2'), spans('1-3'))).toBe(false);
  });

  it('are found by a line, and counted', () => {
    const list = spans('1-2 5-9 12');
    expect([0, 1, 2, 3, 5, 7, 9, 10, 12, 13].filter((line) => spanAt(list, line))).toEqual([
      1, 2, 5, 7, 9, 12,
    ]);
    expect([0, 1, 5, 12].map((line) => pastHidden(list, line))).toEqual([0, 3, 10, 13]);
    expect([countHidden(list), countHidden(list, 2, 6)]).toEqual([8, 3]);
    expect(texts(spansWithin(list, 2, 5))).toBe('1-2 5-9');
    expect(texts(withShown(list, 2, 6))).toBe('1 7-9 12');
    expect([...hiddenLines(spans('1-2 5'))]).toEqual([1, 2, 5]);
    expect([spanToText({ from: 2, to: 4 }, 'row'), spanToText({ from: 2, to: 2 }, 'col')]).toEqual([
      '3:5',
      'C:C',
    ]);
  });

  it('go along when lines are inserted, deleted and moved', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const next = numbers(seed);
      let size = 12;
      let list: HiddenSpans = tidySpans(spans('1-2 5 8-9'), size);
      /** Each line, by whether it is hidden. */
      let lines = Array.from({ length: size }, (_, i) => spanAt(list, i) !== null);
      for (let step = 0; step < 15; step++) {
        const [at, count] = [next(size), 1 + next(3)];
        const fits = at + count < size;
        switch (next(3)) {
          case 0:
            list = shiftSpansForInsert(list, at, count);
            lines.splice(at, 0, ...Array.from({ length: count }, () => false));
            break;
          case 1:
            if (!fits) continue;
            list = shiftSpansForDelete(list, at, count, size - count);
            lines.splice(at, count);
            // Where only hidden ones would be left, they are shown.
            if (lines.every(Boolean)) lines = lines.map(() => false);
            break;
          default: {
            if (!fits) continue;
            const to = next(size + 1);
            if (to > at && to < at + count) continue;
            list = moveSpans(list, at, count, to);
            const moved = lines.splice(at, count);
            lines.splice(to > at ? to - count : to, 0, ...moved);
          }
        }
        size = lines.length;
        const expected = tidySpans(
          lines.flatMap((hidden, i) => (hidden ? [{ from: i, to: i }] : [])),
          size,
        );
        expect(texts(tidySpans(list, size)), `seed ${seed}, step ${step}`).toBe(texts(expected));
      }
    }
  });

  it('are left out where a cell ends', () => {
    const cell = { top: 3, left: 1, bottom: 3, right: 1 };
    expect(edgesPast(cell)).toEqual({ bottom: 3, right: 1, below: 4, after: 2, onTop: false, onLeft: false });
    expect(edgesPast(cell, spans('0-2 4-6'), spans('0 2'))).toEqual({
      ...{ bottom: 3, right: 1, below: 7, after: 3 },
      ...{ onTop: true, onLeft: true },
    });
  });

  it('leave merged cells as large as what is shown of them', () => {
    const list = mergeIndex([
      { top: 0, left: 0, bottom: 2, right: 3 },
      { top: 4, left: 1, bottom: 4, right: 1 + 1 },
    ]);
    const joined = joinedCells(list, [0, 2, 4], [0, 3]);
    expect([...joined].map(([at, cell]) => [at, cell && `${cell.rowSpan}x${cell.colSpan}`])).toEqual([
      [0, '2x2'],
      [1, null],
      [2, null],
      [3, null],
    ]);
  });
});

describe('codec: hiddenRows, hiddenColumns, hidden', () => {
  const base: RsfData = { name: 'S', delimiter: ',', rowCount: 10, columnCount: 4, cells: [[0, 0, 'x']] };
  const withKeys = (keys: Record<string, unknown>): Uint8Array => {
    const tree = rsfTree(encodeRsf(base));
    Object.assign(tree.sheets[0], keys);
    return rsfFromTree(tree);
  };
  const read = (keys: Record<string, unknown>): [rows: string, cols: string, hidden: boolean] => {
    const back = RsfDocument.fromBytes(withKeys(keys), 't.rsf');
    if (!back.ok) throw new Error(back.error);
    const { hiddenRows, hiddenCols, hidden } = back.doc.activeSheet;
    return [texts(hiddenRows), texts(hiddenCols), hidden];
  };

  it('round-trip as row numbers and column letters, and are left out when nothing is hidden', () => {
    const sheet = (name: string): { name: string; rows: string[][]; columnCount: number } => ({
      ...{ name, columnCount: 4 },
      rows: Array.from({ length: 10 }, () => ['', '', '', '']),
    });
    const doc = RsfDocument.fromSheetValues('t.rsf', [sheet('One'), sheet('Two')]);
    const keys = (at: number): unknown[] => {
      const { hiddenRows, hiddenColumns, hidden } = rsfTree(doc.toBytes()).sheets[at];
      return [hiddenRows, hiddenColumns, hidden];
    };
    expect(keys(0)).toEqual([undefined, undefined, undefined]);
    doc.setHiddenLinesOn(undefined, 'row', spans('2-4 8'));
    doc.setHiddenLinesOn(undefined, 'col', spans('1'));
    doc.setSheetHidden(doc.sheets[1].id, true);
    expect(doc.isDirty).toBe(true);
    expect(keys(0)).toEqual([['3:5', '9:9'], ['B:B'], undefined]);
    expect(keys(1)).toEqual([undefined, undefined, true]);
    const back = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(back.ok && back.doc.sheets.map(({ hidden }) => hidden)).toEqual([false, true]);
    expect(back.ok && texts(back.doc.sheets[0].hiddenRows)).toBe('2-4 8');
    const copy = doc.activeSheet.clone('s9', 'Copy');
    expect([texts(copy.hiddenRows), texts(copy.hiddenCols)]).toEqual(['2-4 8', '1']);
  });

  it('are cut to the worksheet, joined, and dropped where they would hide everything', () => {
    expect(read({ hiddenRows: ['9:40', '1:2', '3:3'], hiddenColumns: ['D:Z', 'F:G'] })).toEqual([
      '0-2 8-9',
      '3',
      false,
    ]);
    expect(read({ hiddenRows: ['1:10'], hiddenColumns: ['A:B', 'C:XFD'] })).toEqual(['', '', false]);
    expect(read({ hiddenRows: [], hiddenColumns: [], hidden: false })).toEqual(['', '', false]);
    // Grid paper is all squares, so there it has none.
    expect(read({ paper: 24, hiddenRows: ['1:2'], hiddenColumns: ['A:A'] })).toEqual(['', '', false]);
  });

  it('leave a workbook with a worksheet to show', () => {
    expect(read({ hidden: true })).toEqual(['', '', false]);
    const tree = rsfTree(encodeRsf(base));
    const [first] = tree.sheets;
    tree.sheets.push({ ...first, id: 'two', name: 'Two' });
    first.hidden = true;
    const back = RsfDocument.fromBytes(rsfFromTree(tree), 't.rsf');
    expect(back.ok && back.doc.activeSheet.name).toBe('Two');
  });

  it('fail with a wrong shape or too many spans', () => {
    const wrong: Record<string, unknown>[] = [
      ...['1:2', { 0: '1:2' }, [5], ['1'], ['2:1'], ['0:1'], ['01:2'], ['A:B'], [null]].map((value) => ({
        hiddenRows: value,
      })),
      ...['A:B', ['A'], ['B:A'], ['a:b'], ['1:2'], ['$A:$B']].map((value) => ({ hiddenColumns: value })),
      ...[1, 'yes', null].map((value) => ({ hidden: value })),
    ];
    for (const keys of wrong) {
      expect(decodeRsf(withKeys(keys)), JSON.stringify(keys)).toMatchObject({
        ok: false,
        error: 'bad-shape',
      });
    }
    const many = Array.from({ length: 1_000_001 }, () => '1:1');
    expect(decodeRsf(withKeys({ hiddenRows: many }))).toMatchObject({ ok: false, error: 'too-large' });
  });
});
