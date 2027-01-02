// SPDX-License-Identifier: MIT
// Which values of a CSV file a spreadsheet reads as something else
// (knowledge/domains/csv-preservation-guarantee.md).
import { describe, expect, it } from 'vitest';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import {
  findValueChanges,
  MAX_VALUE_CHANGE_CELLS,
  VALUE_CHANGE_KINDS,
  valueChangeOf,
  type ValueChangeKind,
  type ValueChanges,
} from '../../../src/core/csv/value-changes';
import { runAtOnce } from '../../../src/core/paced-work';
import { utf8 } from '../../support/helpers';

const check = (csv: string): ValueChanges =>
  runAtOnce(findValueChanges(LosslessDocument.fromBytes(utf8(csv), { encoding: 'utf-8', delimiter: ',' })));

describe('what a spreadsheet makes of a value', () => {
  it.each<[ValueChangeKind, string[]]>([
    ['leadingZero', ['0123', '00', '000', '01.5', '-007', '+0312345678', ' 0123 ', '0120000000000']],
    ['longNumber', ['123456789012', '1234567890123456', '-1234567890123', '1234567890.123456']],
    ['exponent', ['12E5', '1e3', '1.5E-3', '.5e2', '-2E10', '1E+05']],
    [
      'date',
      [
        ...[
          '1-2',
          '3/4',
          '12/31',
          '31/12',
          '3/45',
          '2024/5',
          '5-2024',
          '1/2/2024',
          '24/1/2',
          '1/2/2024 3:04',
        ],
        ...['16:9', '1:30', '25:00', '1:02:03', '12:30:15.5', '9:00 AM', '9:05pm', '2024-01-02 03:04:05'],
        ...['MAR1', 'SEPT2', 'Dec-1', '1-Dec', '3 May 2024', 'Jan 2, 2024', 'may24'],
        ...['2024年1月', '1月2日', '令和5年1月2日', '令和元年5月1日', '13時5分', 'R5.1.2', 'H30/4/1'],
      ],
    ],
    [
      'fullDate',
      [
        '2024-1-2',
        '2026-11-01',
        '2026/11/1',
        ' 2026-11-01 ',
        '2024年1月2日',
        '2024-01-02 03:04',
        '2024/1/2 3:04',
      ],
    ],
    ['sign', ['=A1', '=SUM(1,2)', '+81-3-1234-5678', '@name', '-abc', '+5', '-- total', '+81 90', '-1-2']],
  ])('%s', (kind, values) => {
    expect(values.map((value) => [value, valueChangeOf(value)])).toEqual(
      values.map((value) => [value, kind]),
    );
  });

  it('leaves out what stays as it is, and what loses only how it is written', () => {
    const same = [
      ...['', ' ', '0', '-0', '0.5', '-0.25', '1', '12345678901', '-5', '-1.5', '1.50', '1,234', '-1,234'],
      ...['-¥500', '-5%', '100%', '¥1,000', 'abc', 'A-1', '東京', 'a@b.jp', 'x=1', '1-2-3-4', '03-1234-5678'],
      ...['13/32', '1-1-1-1', '99:99', '2024-13-01', '2024/2/40', 'MARS1', 'May I', 'March', 'mayor', 'E5'],
      ...['-', '--', '---', '=', '+', '1e', 'e10', '1.2.3', '192.168.0.1', 'R5', 'S1.23', '100/200'],
      '5'.repeat(201),
    ];
    expect(same.filter((value) => valueChangeOf(value) !== null)).toEqual([]);
  });
});

describe('the values of a file', () => {
  const csv = 'id,when,0123\n0012,1-2,a\n"0013",3/4,=1\n14,,12E5\n';

  it('are counted by kind and column, quoted ones and headings too', () => {
    const changes = check(csv);
    expect(changes.columns()).toEqual([0, 1, 2]);
    expect(VALUE_CHANGE_KINDS.map((kind) => [kind, changes.count([kind], null)])).toEqual([
      ['leadingZero', 3],
      ['longNumber', 0],
      ['exponent', 1],
      ['date', 2],
      ['sign', 1],
      ['fullDate', 0],
    ]);
    expect(changes.count(VALUE_CHANGE_KINDS, null)).toBe(7);
    expect(changes.count(VALUE_CHANGE_KINDS, 2)).toBe(3);
    expect(changes.count(['date'], 0)).toBe(0);
    expect(changes.count([], null)).toBe(0);
    expect(changes.count(VALUE_CHANGE_KINDS, 9)).toBe(0);
  });

  it('are listed row by row, only the chosen ones', () => {
    const changes = check(csv);
    expect(changes.cells(VALUE_CHANGE_KINDS, null)).toEqual([
      { row: 0, col: 2, kind: 'leadingZero' },
      { row: 1, col: 0, kind: 'leadingZero' },
      { row: 1, col: 1, kind: 'date' },
      { row: 2, col: 0, kind: 'leadingZero' },
      { row: 2, col: 1, kind: 'date' },
      { row: 2, col: 2, kind: 'sign' },
      { row: 3, col: 2, kind: 'exponent' },
    ]);
    expect(changes.cells(['leadingZero', 'sign'], 2)).toEqual([
      { row: 0, col: 2, kind: 'leadingZero' },
      { row: 2, col: 2, kind: 'sign' },
    ]);
  });

  it('are the ones there are now, edits included', () => {
    const doc = LosslessDocument.fromBytes(utf8('01,b\n'), { encoding: 'utf-8', delimiter: ',' });
    doc.setValue(0, 0, 'a');
    doc.setValue(0, 1, '1-2');
    expect(runAtOnce(findValueChanges(doc)).cells(VALUE_CHANGE_KINDS, null)).toEqual([
      { row: 0, col: 1, kind: 'date' },
    ]);
  });

  it('are all counted when only the first are listed', () => {
    const rows = MAX_VALUE_CHANGE_CELLS + 5;
    const changes = check('01,1-2\n'.repeat(rows));
    expect(changes.count(VALUE_CHANGE_KINDS, null)).toBe(rows * 2);
    const cells = changes.cells(VALUE_CHANGE_KINDS, null);
    expect(cells).toHaveLength(MAX_VALUE_CHANGE_CELLS);
    const last = MAX_VALUE_CHANGE_CELLS - 1;
    expect(cells[last]).toEqual({ row: MAX_VALUE_CHANGE_CELLS / 2 - 1, col: 1, kind: 'date' });
    // Of one kind alone, the rows go on.
    expect(changes.cells(['date'], null)[last]).toMatchObject({ row: last, col: 1 });
  });
});
