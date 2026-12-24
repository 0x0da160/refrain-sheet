// SPDX-License-Identifier: MIT
/**
 * `SUBTOTAL` in an `.xlsx` file: checked against its stored result with the
 * rows the file hides, and written again when the user hides or shows some.
 */
import { describe, expect, it } from 'vitest';
import { setFilteredRows, type SheetFilter } from '../../../../src/core/workbook/filter';
import { spansEqual } from '../../../../src/core/workbook/hidden-lines';
import { OpenXlsx } from '../../../support/xlsx-edits';
import { SHEET_NS, xlsxFile } from '../../../support/xlsx-files';

const TOTAL = 'SUBTOTAL(9,B2:B5)';
const BY_HAND = 'SUBTOTAL(109,B2:B5)';

/** A list with a filter over A1:B5 that keeps the rows with "a", and below it `total`. */
const list = (
  total: readonly [formula: string, stored: number][],
  { hidden = [3, 5], filter = true, calc = '' } = {},
) => {
  const attrs = (row: number): string => `r="${row}"${hidden.includes(row) ? ' hidden="1"' : ''}`;
  const rows = ['a', 'b', 'a', 'b'].map(
    (kind, i) =>
      `<row ${attrs(i + 2)}><c r="A${i + 2}" t="inlineStr"><is><t>${kind}</t></is></c><c r="B${i + 2}"><v>${10 ** i}</v></c></row>`,
  );
  const cells = total.map(
    ([formula, stored], i) => `<c r="${'BCD'[i]}7"><f>${formula}</f><v>${stored}</v></c>`,
  );
  return xlsxFile({
    sheets: [
      {
        name: 'List',
        xml:
          `<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row>${rows.join('')}` +
          `<row r="7">${cells.join('')}</row></sheetData>` +
          (filter
            ? '<autoFilter ref="A1:B5"><filterColumn colId="0"><filters><filter val="a"/></filters></filterColumn></autoFilter>'
            : ''),
      },
    ],
    after: calc,
  });
};
const keeping = (value: string): SheetFilter => ({
  ...{ top: 0, left: 0, bottom: 4, right: 1, headerRow: true },
  columns: [{ col: 0, join: 'and', conditions: [], values: [value] }],
});

describe('a subtotal of an .xlsx file', () => {
  it('counts the rows the file shows', async () => {
    const file = await OpenXlsx.open(
      await list([
        [TOTAL, 101],
        [BY_HAND, 101],
        ['B7*2', 202],
      ]),
    );
    expect(['B7', 'C7', 'D7'].map((_, i) => file.doc.getValue(6, i + 1))).toEqual([
      `=${TOTAL}`,
      `=${BY_HAND}`,
      '=B7*2',
    ]);
    expect([1, 2, 3].map((col) => file.doc.getDisplayValue(6, col))).toEqual(['101', '101', '202']);
  });

  it('tells the rows hidden by hand from those a filter hides', async () => {
    const file = await OpenXlsx.open(
      await list(
        [
          [TOTAL, 1111],
          [BY_HAND, 1101],
        ],
        { hidden: [3], filter: false },
      ),
    );
    expect([1, 2].map((col) => file.doc.getValue(6, col))).toEqual([`=${TOTAL}`, `=${BY_HAND}`]);
  });

  it('gives way to the stored result when the app comes to another', async () => {
    const file = await OpenXlsx.open(await list([[TOTAL, 7]]));
    expect(file.doc.getValue(6, 1)).toBe('7');
  });

  it('is written again when a filter hides other rows', async () => {
    const file = await OpenXlsx.open(
      await list([
        [TOTAL, 101],
        [BY_HAND, 101],
        ['B7*2', 202],
      ]),
    );
    const filter = keeping('b');
    setFilteredRows(filter, new Set([1, 3]));
    file.state.setFilter(file.tab, filter);
    const saved = await file.save();
    expect(saved.cells()).toContain(
      `<c r="B7"><f>${TOTAL}</f><v>1010</v></c><c r="C7"><f>${BY_HAND}</f><v>1010</v></c><c r="D7"><f>B7*2</f><v>2020</v></c>`,
    );
    expect(saved.part('xl/workbook.xml')).toContain('fullCalcOnLoad="1"');
    const back = await saved.back();
    expect(back.losses).toEqual([]);
    expect(back.input('B7')).toBe(`=${TOTAL}`);
  });

  it('is written again when rows are hidden by hand, and nothing is without one', async () => {
    const hide = (file: OpenXlsx): void => {
      const { id: sheetId, hiddenRows: before } = file.doc.activeSheet;
      const after = [{ from: 1, to: 1 }];
      expect(spansEqual(before, after)).toBe(false);
      file.state.pushEntry(file.tab, {
        label: 'history.hideRows',
        sheetId,
        ops: [{ type: 'hiddenLines', axis: 'row', before, after, sheetId }],
      });
    };
    const file = await OpenXlsx.open(
      await list(
        [
          [TOTAL, 1111],
          [BY_HAND, 1111],
        ],
        { hidden: [], filter: false },
      ),
    );
    hide(file);
    const saved = await file.save();
    expect(saved.cells()).toContain(`<f>${TOTAL}</f><v>1111</v>`);
    expect(saved.cells()).toContain(`<f>${BY_HAND}</f><v>1110</v>`);

    const without = await OpenXlsx.open(await list([['SUM(B2:B5)', 1111]], { hidden: [], filter: false }));
    hide(without);
    const same = await without.save();
    expect(same.cells()).toContain('<f>SUM(B2:B5)</f><v>1111</v>');
    expect(same.changed()).toEqual(['xl/worksheets/sheet1.xml']);
  });

  it('reads a filter whose column has no stored results', async () => {
    const file = await OpenXlsx.open(await list([[TOTAL, 0]], { calc: '<calcPr fullCalcOnLoad="1"/>' }));
    expect(file.doc.getValue(6, 1)).toBe(`=${TOTAL}`);
    expect(file.doc.getDisplayValue(6, 1)).toBe('101');
  });
});

describe('the totals of a table', () => {
  it('are formulas that name the column alone', async () => {
    const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
    const file = await OpenXlsx.open(
      await xlsxFile({
        sheets: [
          {
            name: 'S',
            xml:
              `<sheetData><row r="1">${text('Item')}${text('Qty')}${text('Twice')}</row>` +
              `<row r="2">${text('a')}<c><v>2</v></c><c><f>[@Qty]*2</f><v>4</v></c></row>` +
              `<row r="3">${text('b')}<c><v>3</v></c><c><f>[@Qty]*2</f><v>6</v></c></row>` +
              `<row r="4">${text('Total')}<c><f>SUBTOTAL(109,[Qty])</f><v>5</v></c><c><f>SUBTOTAL(103,[Twice])</f><v>2</v></c></row></sheetData>` +
              '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
            rels: [['rId1', 'table', '../tables/table1.xml']],
          },
        ],
        parts: {
          'xl/tables/table1.xml':
            `<table xmlns="${SHEET_NS}" id="1" name="Own" displayName="Own" ref="A1:C4" totalsRowCount="1"><autoFilter ref="A1:C3"/>` +
            '<tableColumns count="3"><tableColumn id="1" name="Item" totalsRowLabel="Total"/><tableColumn id="2" name="Qty" totalsRowFunction="sum"/>' +
            '<tableColumn id="3" name="Twice" totalsRowFunction="count"/></tableColumns></table>',
        },
      }),
    );
    expect([1, 2].map((col) => file.doc.getValue(3, col))).toEqual([
      '=SUBTOTAL(109,$B$2:$B$3)',
      '=SUBTOTAL(103,$C$2:$C$3)',
    ]);
    expect([1, 2].map((row) => file.doc.getValue(row, 2))).toEqual(['=$B2*2', '=$B3*2']);
    file.type({ B2: '10' });
    const saved = await file.save();
    expect(saved.cells()).toContain('<f>[@Qty]*2</f><v>20</v>');
    expect(saved.cells()).toContain('<f>SUBTOTAL(109,[Qty])</f><v>13</v>');
  });
});
