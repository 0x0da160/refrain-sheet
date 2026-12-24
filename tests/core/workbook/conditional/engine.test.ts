// SPDX-License-Identifier: MIT
/** What the conditional formatting rules of a worksheet make of its cells together. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type {
  CellConditionalFormat,
  ConditionalFormatRule,
  ConditionalStyle,
} from '../../../../src/core/workbook/conditional/rule';
import { shownStyle, shownText } from '../../../../src/core/workbook/conditional/shown';

const RED = { backgroundColor: '#ff0000' };
const BLUE = { textColor: '#0000ff' };

function sheet(rows: ReadonlyArray<readonly string[]>): RsfDocument {
  const doc = RsfDocument.empty('book.rsf', rows.length, Math.max(...rows.map((row) => row.length)));
  rows.forEach((row, r) => row.forEach((text, c) => text !== '' && doc.setCell(r, c, text)));
  return doc;
}

const rule = (
  [top, left, bottom, right]: readonly [number, number, number, number],
  own: ConditionalFormatRule,
  more: Partial<CellConditionalFormat> = {},
): CellConditionalFormat => ({ top, left, bottom, right, rule: own, ...more });

/** The cells (`row,col`) that a rule with a look matches on `rows`. */
function matched(
  rows: ReadonlyArray<readonly string[]>,
  own: ConditionalFormatRule,
  range: readonly [number, number, number, number] = [0, 0, rows.length - 1, 0],
): string[] {
  const doc = sheet(rows);
  doc.setConditionalFormatsOn(undefined, [rule(range, own)]);
  return rows.flatMap((row, r) => row.flatMap((_, c) => (doc.getConditionalLook(r, c) ? [`${r},${c}`] : [])));
}

const column = (...texts: string[]): string[][] => texts.map((text) => [text]);
const rowsOf = (cells: string[]): number[] => cells.map((cell) => Number(cell.split(',')[0]));

describe('a rule with a look', () => {
  it('compares with a value, a date or a formula that moves along with the cells', () => {
    const rows = [
      ['1', '2'],
      ['3', '2'],
      ['', '-1'],
      ['x', '9'],
    ];
    const over = { kind: 'compare', operator: 'greaterThan', style: RED } as const;
    expect(rowsOf(matched(rows, { ...over, value1: '=B1' }))).toEqual([1, 2, 3]);
    expect(rowsOf(matched(rows, { ...over, value1: '=B1', numbersOnly: true }))).toEqual([1]);
    expect(rowsOf(matched(rows, { ...over, value1: '=$B$1' }))).toEqual([1, 3]);
    expect(rowsOf(matched(column('2026-01-01', '2026-03-01'), { ...over, value1: '2026-02-01' }))).toEqual([
      1,
    ]);
    // Nothing is above an error, and a formula that cannot be read is one.
    expect(matched(rows, { ...over, value1: '=1/0' })).toEqual([]);
    expect(matched(rows, { ...over, value1: '=1+' })).toEqual([]);
  });

  it('goes by a formula, with the first cell of all its ranges as the one it is written for', () => {
    const rows = [
      ['1', '1', '1'],
      ['1', '0', '1'],
      ['1', '1', '0'],
    ];
    const formula = { kind: 'formula', formula: '=A1=0', style: RED } as const;
    expect(matched(rows, formula, [0, 0, 2, 2])).toEqual(['1,1', '2,2']);
    expect(matched(rows, { ...formula, formula: '=$B1=0' }, [0, 0, 2, 2])).toEqual(['1,0', '1,1', '1,2']);
    expect(matched(rows, { ...formula, formula: '=AND(ROW()=2,COLUMN()=3)' }, [0, 0, 2, 2])).toEqual(['1,2']);
    const doc = sheet(rows);
    const areas = [
      { top: 2, left: 0, bottom: 2, right: 2 },
      { top: 0, left: 1, bottom: 1, right: 1 },
    ];
    // A1 is none of the cells, but the one that the formula is for.
    doc.setConditionalFormatsOn(undefined, [rule([0, 0, 2, 2], formula, { areas })]);
    const all = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => [r, c]));
    expect(all.filter(([r, c]) => doc.getConditionalLook(r, c))).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it('looks for the text of another cell', () => {
    const rows = [
      ['apple', 'PP'],
      ['pear', 'x'],
      ['pepper', ''],
    ];
    const text = { kind: 'text', operator: 'contains', text: '=$B$1', style: RED } as const;
    expect(rowsOf(matched(rows, text))).toEqual([0, 2]);
    expect(rowsOf(matched(rows, { ...text, operator: 'endsWith', text: 'r' }))).toEqual([1, 2]);
  });

  it('knows which values repeat among all the cells of the rule', () => {
    const rows = column('a', 'B', 'b', '', '1', "'1", '1', '');
    expect(rowsOf(matched(rows, { kind: 'repeat', which: 'duplicate', style: RED }))).toEqual([1, 2, 4, 6]);
    expect(rowsOf(matched(rows, { kind: 'repeat', which: 'unique', style: RED }))).toEqual([0, 5]);
  });

  it('finds the highest and lowest numbers, with those that are as high as the last one', () => {
    const rows = column('5', '1', '4', 'x', '4', '', '2', '3', '9', '8', '7', '6');
    const top = { kind: 'rank', from: 'top', count: 3, style: RED } as const;
    expect(rowsOf(matched(rows, top))).toEqual([8, 9, 10]);
    expect(rowsOf(matched(rows, { ...top, from: 'bottom' }))).toEqual([1, 6, 7]);
    expect(rowsOf(matched(rows, { ...top, from: 'bottom', count: 4 }))).toEqual([1, 2, 4, 6, 7]);
    // 25% of 10 numbers are 2 of them, and any percentage is at least one.
    expect(rowsOf(matched(rows, { ...top, count: 25, percent: true }))).toEqual([8, 9]);
    expect(rowsOf(matched(rows, { ...top, count: 1, percent: true }))).toEqual([8]);
  });

  it('compares with the average, and with so many standard deviations around it', () => {
    const rows = column('1', '2', '3', 'x', '4', '5');
    const above = { kind: 'average', side: 'above', style: RED } as const;
    expect(rowsOf(matched(rows, above))).toEqual([4, 5]);
    expect(rowsOf(matched(rows, { ...above, equal: true }))).toEqual([2, 4, 5]);
    expect(rowsOf(matched(rows, { ...above, side: 'below' }))).toEqual([0, 1]);
    // The deviation is 1.58.
    expect(rowsOf(matched(rows, { ...above, deviations: 1 }))).toEqual([5]);
    expect(rowsOf(matched(rows, { ...above, side: 'below', deviations: 2 }))).toEqual([]);
  });

  it('tells blank cells and errors', () => {
    const rows = column('', '=1/0', '="  "', '0');
    const content = (holds: 'blank' | 'error' | 'notBlank' | 'notError'): number[] =>
      rowsOf(matched(rows, { kind: 'content', holds, style: RED }));
    expect(content('blank')).toEqual([0, 2]);
    expect(content('notBlank')).toEqual([3]);
    expect(content('error')).toEqual([1]);
    expect(content('notError')).toEqual([0, 2, 3]);
  });

  describe('for dates', () => {
    beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 3, 1, 12), toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    it('goes by the day it is', () => {
      const rows = column('2026-03-31', '2026-04-01', '=TODAY()+1', 'today');
      const day = (period: 'today' | 'yesterday' | 'tomorrow'): number[] =>
        rowsOf(matched(rows, { kind: 'period', period, style: RED }));
      expect([day('yesterday'), day('today'), day('tomorrow')]).toEqual([[0], [1], [2]]);
    });
  });
});

describe('a rule that shows numbers by their size', () => {
  const doc = sheet(column('0', '5', '10', 'x', '', '=1/0'));
  const on = (own: ConditionalFormatRule) => {
    doc.setConditionalFormatsOn(undefined, [rule([0, 0, 5, 0], own)]);
    return [0, 1, 2, 3, 4, 5].map((r) => doc.getConditionalLook(r, 0));
  };

  it('works out its limits from its numbers, and leaves other cells alone', () => {
    const scale = (value1: string, value2: string): Array<string | undefined> =>
      on({
        kind: 'colorScale',
        stops: [
          { type: 'percent', value: value1, color: '#000000' },
          { type: 'formula', value: value2, color: '#ffffff' },
        ],
      }).map((look) => look?.style.backgroundColor);
    expect(scale('0', '=MAX(A1:A3)')).toEqual([
      '#000000',
      '#808080',
      '#ffffff',
      undefined,
      undefined,
      undefined,
    ]);
    expect(scale('50', '=A3')).toEqual(['#000000', '#000000', '#ffffff', undefined, undefined, undefined]);
    // There is no scale without one of its limits.
    expect(scale('0', '="x"')).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  it('gives bars that take in 0 when they are to end automatically', () => {
    const bar = { kind: 'dataBar', min: { type: 'auto' }, max: { type: 'auto' }, color: '#00ff00' } as const;
    expect(on(bar).map((look) => look?.bar?.to)).toEqual([0, 0.5, 1, undefined, undefined, undefined]);
    doc.setCell(0, 0, '4');
    expect(on(bar).map((look) => look?.bar?.to)).toEqual([0.4, 0.5, 1, undefined, undefined, undefined]);
    expect(on({ ...bar, min: { type: 'min' } }).map((look) => look?.bar?.to)).toEqual([
      ...[0, 1 / 6, 1, undefined, undefined, undefined],
    ]);
    doc.setCell(0, 0, '0');
  });

  it('can show a bar or an icon in place of the number, or neither of them', () => {
    const icons: ConditionalFormatRule = {
      kind: 'iconSet',
      set: '3Signs',
      limits: [
        { type: 'percent', value: '33' },
        { type: 'percent', value: '67' },
      ],
      iconOnly: true,
      icons: [null, { set: '3Signs', index: 1 }, { set: '3Signs', index: 2 }],
    };
    expect(on(icons).map((look) => look?.icon?.index)).toEqual([
      undefined,
      1,
      2,
      undefined,
      undefined,
      undefined,
    ]);
    const { activeSheet } = doc;
    const text = (row: number): string => shownText(doc, activeSheet, row, 0);
    expect([0, 1, 2, 3].map(text)).toEqual(['', '', '', 'x']);
    expect(shownStyle(doc, activeSheet, 0, 0)).toEqual({ hidesValue: true });
    expect(shownStyle(doc, activeSheet, 1, 0)).toEqual({
      hidesValue: true,
      icon: { set: '3Signs', index: 1 },
    });
    expect(shownStyle(doc, activeSheet, 3, 0)).toBeNull();
  });
});

describe('several rules for a cell', () => {
  const over = (value1: string, style: ConditionalStyle): ConditionalFormatRule => ({
    kind: 'compare',
    operator: 'greaterThan',
    value1,
    style,
  });
  const place = [0, 0, 1, 0] as const;

  it('each add what the later ones say nothing about', () => {
    const doc = sheet(column('5', '20'));
    doc.setCellStyleOn(undefined, 1, 0, { italic: true, textColor: '#111111', borderTop: '#222222' });
    const bold = { ...RED, bold: true };
    doc.setConditionalFormatsOn(undefined, [
      rule(place, over('0', { ...BLUE, backgroundColor: '#00ff00' })),
      rule(place, over('10', { ...bold, italic: false })),
    ]);
    expect(doc.getConditionalLook(0, 0)?.style).toEqual({ ...BLUE, backgroundColor: '#00ff00' });
    expect(doc.getConditionalLook(1, 0)?.style).toEqual({ ...BLUE, ...bold, italic: false });
    // The cell's own look stays where no rule says anything.
    expect(shownStyle(doc, doc.activeSheet, 1, 0)).toEqual({
      ...{ ...BLUE, ...bold, borderTop: '#222222' },
      ruleTextColor: BLUE.textColor,
    });
  });

  it('a fill and a number format count as a whole', () => {
    const doc = sheet(column('5'));
    const percent = { kind: 'percent', decimals: 0, thousands: false } as const;
    doc.setCellStyleOn(undefined, 0, 0, { backgroundColor: '#00ff00', fillPattern: 'gray125' });
    doc.setConditionalFormatsOn(undefined, [
      rule([0, 0, 0, 0], over('0', { ...RED, numberFormat: percent })),
    ]);
    expect(shownStyle(doc, doc.activeSheet, 0, 0)).toEqual({ ...RED, numberFormat: percent });
    expect(shownText(doc, doc.activeSheet, 0, 0)).toBe('500%');
  });

  it('one that stops keeps the ones before it from counting where it matches', () => {
    const doc = sheet(column('5', '20'));
    doc.setConditionalFormatsOn(undefined, [
      rule(place, over('0', BLUE)),
      rule(place, over('10', {}), { stop: true }),
    ]);
    expect(doc.getConditionalLook(0, 0)?.style).toEqual(BLUE);
    expect(doc.getConditionalLook(1, 0)?.style).toEqual({});
  });
});

describe('the looks of the rules', () => {
  it('follow every change of a cell, of the rules, and of what a formula names', () => {
    const doc = sheet([
      ['1', '1'],
      ['2', ''],
    ]);
    doc.insertSheetAt(1, doc.createWorksheet('Other', 1, 1));
    doc.setConditionalFormatsOn(undefined, [
      rule([0, 0, 1, 0], { kind: 'formula', formula: '=A1=Other!$A$1', style: RED }),
      rule([0, 0, 1, 0], { kind: 'repeat', which: 'duplicate', style: BLUE }),
    ]);
    const looks = (): Array<ConditionalStyle | undefined> =>
      [0, 1].map((row) => doc.getConditionalLook(row, 0)?.style);
    expect(looks()).toEqual([undefined, undefined]);
    doc.setCellOn(doc.sheets[1].id, 0, 0, '2');
    doc.setCell(0, 1, 'x');
    expect(looks()).toEqual([undefined, RED]);
    doc.setCell(0, 0, '2');
    expect(looks()).toEqual([
      { ...RED, ...BLUE },
      { ...RED, ...BLUE },
    ]);
    doc.setConditionalFormatsOn(undefined, []);
    expect(looks()).toEqual([undefined, undefined]);
  });

  it('are worked out once for thousands of cells', () => {
    const count = 20_000;
    const doc = RsfDocument.empty('book.rsf', count, 1);
    for (let row = 0; row < count; row++) doc.setCell(row, 0, String(row));
    doc.setConditionalFormatsOn(undefined, [
      rule([0, 0, count - 1, 0], { kind: 'repeat', which: 'duplicate', style: RED }),
      rule([0, 0, count - 1, 0], { kind: 'rank', from: 'top', count: 10, percent: true, style: BLUE }),
    ]);
    let found = 0;
    for (let row = 0; row < count; row++) found += doc.getConditionalLook(row, 0) ? 1 : 0;
    expect(found).toBe(count / 10);
  });
});
