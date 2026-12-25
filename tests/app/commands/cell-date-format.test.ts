// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Date display formats (Format > Number Format… > Date): a `numberFormat`
 * of kind `number` with a `dateFormat` code (`src/core/workbook/cell/style.ts`), drawn with
 * `TEXT()`'s date codes (`src/core/workbook/cell/number-format.ts`) for a number and for text
 * that is a date alone, and saved in `.rsf` as `numberFormat.dateFormat`
 * (knowledge/formats/rsf/json-document.md#styles).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  DATE_FORMAT_PRESETS,
  dateTextSerial,
  formatCellNumber,
  formatCellText,
} from '../../../src/core/workbook/cell/number-format';
import {
  MAX_DATE_FORMAT_LENGTH,
  normalizeNumberFormat,
  numberFormatsEqual,
  type NumberFormat,
} from '../../../src/core/workbook/cell/style';
import { parseDateOnlyText } from '../../../src/core/date-text';
import { partsToSerial } from '../../../src/core/formula/date';
import { formatValueAsText } from '../../../src/core/formula/text-format';
import { decodeRsf, encodeRsf, rsfFromTree, rsfTree, type RsfData } from '../../support/rsf-single-sheet';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

const date = (dateFormat: string): NumberFormat => ({
  kind: 'number',
  decimals: 0,
  thousands: false,
  dateFormat,
});

/** 2026-12-16, a Wednesday. */
const DEC_16 = 46372;

describe('date format model', () => {
  it('normalizes a date format to one spelling: no decimals, no separator', () => {
    expect(
      normalizeNumberFormat({ kind: 'number', decimals: 3, thousands: true, dateFormat: 'yyyy/mm/dd' }),
    ).toEqual(date('yyyy/mm/dd'));
  });

  it('keeps a date code only on the number kind, and only when it is 1-64 characters', () => {
    expect(
      normalizeNumberFormat({ kind: 'percent', decimals: 1, thousands: false, dateFormat: 'yyyy' }),
    ).toEqual({ kind: 'percent', decimals: 1, thousands: false });
    expect(normalizeNumberFormat({ kind: 'number', decimals: 1, thousands: false, dateFormat: '' })).toEqual({
      kind: 'number',
      decimals: 1,
      thousands: false,
    });
    const long = 'y'.repeat(MAX_DATE_FORMAT_LENGTH + 1);
    expect(
      normalizeNumberFormat({ kind: 'number', decimals: 1, thousands: false, dateFormat: long }),
    ).toEqual({ kind: 'number', decimals: 1, thousands: false });
  });

  it('compares the date code', () => {
    expect(numberFormatsEqual(date('yyyy/mm/dd'), date('yyyy/mm/dd'))).toBe(true);
    expect(numberFormatsEqual(date('yyyy/mm/dd'), date('yyyy-mm-dd'))).toBe(false);
    expect(numberFormatsEqual(date('yyyy/mm/dd'), { kind: 'number', decimals: 0, thousands: false })).toBe(
      false,
    );
  });
});

describe('drawing a number as a date', () => {
  it.each([
    ['yyyy/mm/dd', '2026/12/16'],
    ['yyyy-mm-dd', '2026-12-16'],
    ['yyyy/mm/dd ddd', '2026/12/16 Wed'],
    ['yy/mm/dd', '26/12/16'],
    ['mm/dd/yyyy', '12/16/2026'],
    ['yyyy-mm', '2026-12'],
    ['mm/dd', '12/16'],
    ['dddd', 'Wednesday'],
  ])('draws every offered code the way TEXT() does: %s', (code, shown) => {
    expect(DATE_FORMAT_PRESETS).toContain(code);
    expect(formatCellNumber(DEC_16, date(code))).toBe(shown);
    expect(formatValueAsText(DEC_16, code)).toBe(shown);
  });

  it('offers exactly the eight codes of the design, each one TEXT() can draw', () => {
    expect(DATE_FORMAT_PRESETS).toHaveLength(8);
    for (const code of DATE_FORMAT_PRESETS) {
      expect(formatCellNumber(DEC_16, date(code))).not.toBe('46372');
    }
  });

  it('names the weekday in the workbook language', () => {
    expect(formatCellNumber(DEC_16, date('yyyy/mm/dd ddd'), 'ja')).toBe('2026/12/16 水');
    expect(formatCellNumber(DEC_16, date('dddd'), 'ja')).toBe('水曜日');
  });

  it('draws the day a serial with a time of day falls on', () => {
    expect(formatCellNumber(DEC_16 + 0.75, date('yyyy-mm-dd'))).toBe('2026-12-16');
  });

  it('shows a number that is not a date as the number', () => {
    expect(formatCellNumber(-5, date('yyyy-mm-dd'))).toBe('-5');
    expect(formatCellNumber(1e9, date('yyyy-mm-dd'))).toBe('1000000000');
  });

  it('shows the number for a code this release cannot draw, numeric codes included', () => {
    expect(formatCellNumber(DEC_16, date('yyyy|mm|dd'))).toBe('46372');
    expect(formatCellNumber(DEC_16, date('0.00'))).toBe('46372');
    expect(formatCellNumber(DEC_16, date('mm/mm'))).toBe('46372');
    expect(formatCellNumber(DEC_16, date('"年"'))).toBe('46372');
  });

  it.each([
    ['yyyy/m/d', '2026/12/6'],
    ['yyyy年mm月dd日', '2026年12月06日'],
    ['yyyy"年"m"月"d"日"', '2026年12月6日'],
    ['yyyy\\-mm', '2026-12'],
    ['m/d(aaa)', '12/6(日)'],
    ['aaaa', '日曜日'],
    ['d-mmm-yy', '6-Dec-26'],
    ['mmmm d, yyyy', 'December 6, 2026'],
    ['ggge"年"m"月"d"日"', '令和8年12月6日'],
    ['ge.m.d', 'R8.12.6'],
    ['h:mm', '15:04'],
    ['hh:mm:ss', '15:04:05'],
    ['mm:ss', '04:05'],
    ['h:mm AM/PM', '3:04 PM'],
    ['yyyy/m/d h:mm', '2026/12/6 15:04'],
    ['yyyy/mm/dd hh"時"mm"分"', '2026/12/06 15時04分'],
  ])('draws the date and time code %s', (code, shown) => {
    const serial = DEC_16 - 10 + (15 * 3600 + 4 * 60 + 5) / 86_400;
    expect(formatCellNumber(serial, date(code))).toBe(shown);
    expect(formatValueAsText(serial, code)).toBe(shown);
  });

  it('draws a duration without starting again at 24 hours', () => {
    expect(formatCellNumber(1.5, date('[h]:mm'))).toBe('36:00');
    expect(formatCellNumber(1.5, date('h:mm'))).toBe('12:00');
    expect(formatCellNumber(0.0625, date('[mm]:ss'))).toBe('90:00');
  });

  it('names the era a date falls in', () => {
    const era = (y: number, m: number, d: number) => formatCellNumber(partsToSerial(y, m, d)!, date('ggge'));
    expect(era(2019, 5, 1)).toBe('令和1');
    expect(era(2019, 4, 30)).toBe('平成31');
    expect(era(1989, 1, 7)).toBe('昭和64');
    expect(era(1926, 12, 24)).toBe('大正15');
  });

  it('rounds a time to the second it stands for', () => {
    expect(formatCellNumber(0.1 + 0.2 + 0.2, date('h:mm:ss'))).toBe('12:00:00');
    expect(formatCellNumber(1 / 3 - 1e-12, date('hh:mm'))).toBe('08:00');
  });
});

describe('drawing text that is a date', () => {
  it.each([['2026/12/16'], ['2026-12-16'], ['2026年12月16日'], [' 2026/12/16 ']])(
    'redraws %j in the date code',
    (text) => {
      expect(formatCellText(text, date('yyyy-mm-dd'))).toBe('2026-12-16');
      expect(dateTextSerial(text)).toBe(DEC_16);
    },
  );

  it('reads a month and day written without a leading zero', () => {
    expect(formatCellText('2026/1/5', date('yyyy-mm-dd'))).toBe('2026-01-05');
    expect(formatCellText('2026年1月5日', date('mm/dd'))).toBe('01/05');
  });

  it('leaves a date with a time of day as written, so the time is never hidden', () => {
    expect(parseDateOnlyText('2026/12/16 10:30')).toBeNull();
    expect(formatCellText('2026/12/16 10:30', date('yyyy-mm-dd'))).toBeNull();
    expect(formatCellText('2026-12-16T10:30:00Z', date('yyyy-mm-dd'))).toBeNull();
    expect(formatCellText('2026年12月16日 10:30', date('yyyy-mm-dd'))).toBeNull();
  });

  it('leaves other text, a day that does not exist, and a format without a date code alone', () => {
    expect(formatCellText('hello', date('yyyy-mm-dd'))).toBeNull();
    expect(formatCellText('2026-02-30', date('yyyy-mm-dd'))).toBeNull();
    expect(formatCellText('20261216', date('yyyy-mm-dd'))).toBeNull();
    expect(formatCellText('2026/12/16', { kind: 'number', decimals: 2, thousands: false })).toBeNull();
  });

  it('keeps the text for a code this release cannot draw', () => {
    expect(formatCellText('2026/12/16', date('yyyy|mm|dd'))).toBeNull();
    // A code for the time of day alone would hide the date.
    expect(formatCellText('2026/12/16', date('h:mm'))).toBeNull();
  });
});

describe('RsfDocument display value with a date format', () => {
  it('draws a typed date, a DATE() result and a serial; the value never changes', () => {
    const { doc } = openRsfSheet([['2026/12/16', '=DATE(2026,12,16)', '46372', 'note']]);
    for (let col = 0; col < 4; col++) {
      doc.setCellStyleOn(undefined, 0, col, { numberFormat: date('yyyy-mm-dd ddd') });
    }
    expect(doc.getDisplayValue(0, 0)).toBe('2026-12-16 Wed');
    expect(doc.getDisplayValue(0, 1)).toBe('2026-12-16 Wed');
    expect(doc.getDisplayValue(0, 2)).toBe('2026-12-16 Wed');
    expect(doc.getDisplayValue(0, 3)).toBe('note');
    expect(doc.getValue(0, 0)).toBe('2026/12/16');
    expect(doc.getSheetPlainValue(doc.activeSheetId, 0, 2)).toBe('46372');
  });

  it('exports the value to CSV, not the drawn date, as other number formats do', () => {
    const { doc } = openRsfSheet([['2026/12/16', '=DATE(2026,12,16)', '1234.5']]);
    doc.setCellStyleOn(undefined, 0, 0, { numberFormat: date('yyyy-mm-dd ddd') });
    doc.setCellStyleOn(undefined, 0, 1, { numberFormat: date('yyyy-mm-dd ddd') });
    doc.setCellStyleOn(undefined, 0, 2, {
      numberFormat: { kind: 'number', decimals: 2, thousands: true },
    });
    expect(doc.getDisplayValue(0, 1)).toBe('2026-12-16 Wed');
    expect(doc.exportCsv()).toBe('2026/12/16,46372,1234.5\n');
  });

  it('follows the workbook language for weekday names', () => {
    const { doc } = openRsfSheet([['2026/12/16']]);
    doc.setCellStyleOn(undefined, 0, 0, { numberFormat: date('dddd') });
    expect(doc.getDisplayValue(0, 0)).toBe('Wednesday');
    doc.setDisplayLanguage('ja');
    expect(doc.getDisplayValue(0, 0)).toBe('水曜日');
  });
});

describe('RSF codec: date formats', () => {
  const base: RsfData = {
    name: 'Sheet1',
    delimiter: ',',
    rowCount: 2,
    columnCount: 2,
    cells: [[0, 0, '2026/12/16']],
  };
  const withDate = (format: NumberFormat): RsfData => ({
    ...base,
    styles: [[0, 0, { numberFormat: format }]],
  });

  it('writes the date code inside a number format an older reader still reads as a plain number', () => {
    const tree = rsfTree(encodeRsf(withDate(date('yyyy/mm/dd'))));
    expect(tree.sheets[0].looks[0].style.numberFormat).toEqual({
      kind: 'number',
      decimals: 0,
      thousands: false,
      dateFormat: 'yyyy/mm/dd',
    });
  });

  it('round-trips every offered code', () => {
    for (const code of DATE_FORMAT_PRESETS) {
      const decoded = decodeRsf(encodeRsf(withDate(date(code))));
      expect(decoded.ok).toBe(true);
      if (decoded.ok) expect(decoded.data.styles).toEqual([[0, 0, { numberFormat: date(code) }]]);
    }
  });

  it('keeps a code this release cannot draw, so the file opens and saves it back unchanged', () => {
    const tree = rsfTree(encodeRsf(withDate(date('yyyy/mm/dd'))));
    tree.sheets[0].looks[0].style.numberFormat.dateFormat = 'yyyy年mm月dd日';
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.styles?.[0][2].numberFormat).toEqual(date('yyyy年mm月dd日'));
    const again = rsfTree(encodeRsf(decoded.data));
    expect(again.sheets[0].looks[0].style.numberFormat.dateFormat).toBe('yyyy年mm月dd日');
  });

  it('reads a date code with any valid decimals and separator as the one spelling', () => {
    const tree = rsfTree(encodeRsf(withDate(date('yyyy/mm/dd'))));
    Object.assign(tree.sheets[0].looks[0].style.numberFormat, { decimals: 2, thousands: true });
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.data.styles?.[0][2].numberFormat).toEqual(date('yyyy/mm/dd'));
  });

  it.each([
    ['on the percent kind', { kind: 'percent' }],
    ['on the currency kind', { kind: 'currency', currencySymbol: '$' }],
    ['not a string', { dateFormat: 20261216 }],
    ['empty', { dateFormat: '' }],
    ['longer than 64 characters', { dateFormat: 'y'.repeat(MAX_DATE_FORMAT_LENGTH + 1) }],
  ])('refuses a date code %s as bad-shape', (_, change) => {
    const tree = rsfTree(encodeRsf(withDate(date('yyyy/mm/dd'))));
    Object.assign(tree.sheets[0].looks[0].style.numberFormat, change);
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toBe('bad-shape');
  });

  it('accepts a 64-character code', () => {
    const tree = rsfTree(encodeRsf(withDate(date('yyyy/mm/dd'))));
    tree.sheets[0].looks[0].style.numberFormat.dateFormat = 'y'.repeat(MAX_DATE_FORMAT_LENGTH);
    expect(decodeRsf(rsfFromTree(tree)).ok).toBe(true);
  });

  it('writes a number format without a date code exactly as before', () => {
    const tree = rsfTree(encodeRsf(withDate({ kind: 'number', decimals: 2, thousands: true })));
    expect(tree.sheets[0].looks[0].style.numberFormat).toEqual({
      kind: 'number',
      decimals: 2,
      thousands: true,
    });
  });
});

describe('FormatCommands.promptNumberFormat with dates', () => {
  it('hands the dialog the date a text cell names, and the workbook language', async () => {
    const choose = vi.fn(async () => null);
    const { commands, tab, doc, state } = openRsfSheet(
      [['2026年12月16日', '2026/12/16 10:30']],
      editingUi({ chooseNumberFormat: choose }),
    );
    doc.setDisplayLanguage('ja');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.promptNumberFormat(tab);
    expect(choose).toHaveBeenLastCalledWith(null, null, {
      sample: DEC_16,
      language: 'ja',
      text: '2026年12月16日',
    });
    state.setSelection(tab, { row: 0, col: 1 }, null);
    await commands.promptNumberFormat(tab);
    expect(choose).toHaveBeenLastCalledWith(null, null, {
      sample: DEC_16 + 10.5 / 24,
      language: 'ja',
      text: '2026/12/16 10:30',
    });
  });

  it('applies a date format as one undoable entry, leaving the value as typed', async () => {
    const format = date('yyyy-mm-dd');
    const ui = editingUi({ chooseNumberFormat: vi.fn(async () => ({ action: 'apply' as const, format })) });
    const { commands, tab, doc, state } = openRsfSheet([['2026/12/16']], ui);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.promptNumberFormat(tab);
    expect(doc.getDisplayValue(0, 0)).toBe('2026-12-16');
    expect(doc.getValue(0, 0)).toBe('2026/12/16');
    state.undo(tab);
    expect(doc.getDisplayValue(0, 0)).toBe('2026/12/16');
  });
});
