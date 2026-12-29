// SPDX-License-Identifier: MIT
/**
 * Many changes in a row, picked by a fixed sequence of numbers and saved into
 * an `.xlsx` file: opened again, it has to show what the app showed.
 */
import { describe, expect, it } from 'vitest';
import type { CellConditionalFormat } from '../../../../../src/core/workbook/conditional/rule';
import type { CellValidation } from '../../../../../src/core/workbook/validation/rule';
import type { RsfDocument } from '../../../../../src/core/rsf/document';
import { numbers, OpenXlsx } from '../../../../support/xlsx-edits';
import { rowsXml, TYPES, typesXml, xlsxFile } from '../../../../support/xlsx-files';

const n = (value: number): string => `<c><v>${value}</v></c>`;
const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
const f = (formula: string, value: number): string => `<c><f>${formula}</f><v>${value}</v></c>`;

/** Two worksheets that name each other's cells, with what has to go along with them. */
const FILE = xlsxFile({
  sheets: [
    {
      name: 'Items',
      xml:
        rowsXml([
          [text('item'), text('count'), text('price'), text('sum')],
          ...Array.from({ length: 8 }, (_, i) => [
            text(`item ${i}`),
            n(i + 1),
            n(10 * i),
            f(`B${i + 2}*C${i + 2}`, 10 * i * (i + 1)),
          ]),
          [
            text('all'),
            f('SUM(B2:B9)', 36),
            f('AVERAGE($C$2:$C$9)', 35),
            f("SUM(D2:D9)*'The rate'!A1", 3360),
          ],
          [
            '<c t="str"><f>INDEX(A2:D9,3,1)</f><v>item 2</v></c>',
            f('MAX(C:C)', 70),
            f('SUM(2:3)', 33),
            f('SUM(Items[count])', 36),
          ],
        ]) +
        '<mergeCells count="1"><mergeCell ref="F2:G4"/></mergeCells>' +
        '<conditionalFormatting sqref="B2:B9"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>B2</formula></cfRule></conditionalFormatting>' +
        '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
      rels: [['rId1', 'table', '../tables/table1.xml']],
    },
    {
      name: 'The rate',
      xml: rowsXml([
        [n(2), f('Items!D10', 3360), f('SUM(Items!B2:C5)', 70)],
        [f('SUM(Items!A:A)', 0), n(4), f('A1+B2', 6)],
      ]),
    },
  ],
  after:
    '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Items!$A$1:$D$10</definedName></definedNames>',
  parts: {
    [TYPES]: typesXml(2),
    'xl/tables/table1.xml':
      '<table id="1" name="Items" displayName="Items" ref="A1:D9"><tableColumns count="4"><tableColumn id="1" name="item"/><tableColumn id="2" name="count"/><tableColumn id="3" name="price"/><tableColumn id="4" name="sum"/></tableColumns></table>',
  },
});

/** One change; whatever the app refuses leaves the workbook as it is. */
function change({ state, tab, doc }: OpenXlsx, next: (below: number) => number, step: number): void {
  const { rowCount, columnCount, sheets, activeSheet } = doc;
  const row = next(rowCount);
  const col = next(columnCount);
  const sheet = sheets[next(sheets.length)].id;
  const [bottom, right] = [Math.min(row + next(3), rowCount - 1), Math.min(col + next(2), columnCount - 1)];
  const area = { top: row, left: col, bottom, right };
  const style = { textColor: '#ff0000', backgroundColor: '#ffeb9c' };
  const comment = (after: string | null): unknown => {
    const [before, sheetId] = [doc.getComment(row, col), activeSheet.id];
    const ops = [{ type: 'comments' as const, sheetId, changes: [{ row, col, before, after }] }];
    return before !== after && state.pushEntry(tab, { label: 'x', sheetId, ops });
  };
  const changes: Array<() => unknown> = [
    () => state.insertRows(tab, row, 1 + next(2)),
    () => state.deleteRows(tab, row, 1),
    () => state.moveAxis(tab, 'row', row, 1, next(rowCount + 1)),
    () => state.insertCols(tab, col, 1),
    () => state.deleteCols(tab, col, 1),
    () => state.moveAxis(tab, 'col', col, 1, next(columnCount + 1)),
    () => state.editCell(tab, row, col, String(step)),
    () => state.editCell(tab, row, col, `=SUM(A1:B${1 + next(rowCount)})`),
    () => state.addSheet(tab, `New ${step}`),
    () => state.renameSheet(tab, activeSheet.id, `It's ${step}`),
    () => state.moveSheet(tab, sheet, next(sheets.length)),
    () => state.setActiveSheet(tab, sheet),
    () => comment(`note ${step}`),
    () => comment(null),
    () =>
      state.setValidation(tab, {
        ...area,
        reaction: 'warning',
        rule: { kind: 'number', operator: 'greaterThan', value1: String(step) },
      }),
    () =>
      state.setValidation(tab, {
        ...area,
        rule: { kind: 'formula', formula: `=ROW()+A${row + 1}<${step}00` },
      }),
    () => state.clearValidation(tab, [activeSheet.validations[0] ?? area]),
    () =>
      state.setConditionalFormat(tab, {
        ...area,
        rule: { kind: 'compare', numbersOnly: true, operator: 'lessThan', value1: `0${step}`, style },
      }),
    () => state.setConditionalFormat(tab, { ...area, rule: { kind: 'repeat', which: 'duplicate', style } }),
    () => state.clearConditionalFormat(tab, activeSheet.conditionalFormats[0] ?? area),
    () => state.setFilter(tab, { ...area, headerRow: true, columns: [] }),
    () => state.setSheetLocked(tab, activeSheet.id, !activeSheet.locked),
    () => state.undo(tab),
  ];
  changes[next(changes.length)]();
}

/**
 * What every cell shows, without the empty rows and columns at the end. The
 * file gives a new column of a table a name, which the app leaves empty.
 */
const shown = (doc: RsfDocument): Array<[name: string, rows: string[]]> =>
  doc.sheets.map((sheet) => {
    const rows = Array.from({ length: sheet.rowCount }, (_, row) =>
      Array.from({ length: sheet.columnCount }, (_, col) => doc.getSheetDisplayValue(sheet.id, row, col))
        .map((value) => (/^列\d+$/.test(value) ? '' : value))
        .join('|')
        .replace(/\|+$/, ''),
    );
    while (rows[rows.length - 1] === '') rows.pop();
    return [sheet.name, rows];
  });

/** What each cell has beside its value, as far as the worksheets of both `doc` and `other` go. */
const beside = (doc: RsfDocument, other: RsfDocument): unknown[] =>
  doc.sheets.map((sheet, i) => {
    const found: unknown[] = [
      sheet.locked,
      ...sheet
        .collectComments()
        .map((comment) => comment.join())
        .sort(),
    ];
    for (let row = 0; row < Math.min(sheet.rowCount, other.sheets[i].rowCount); row++) {
      for (let col = 0; col < Math.min(sheet.columnCount, other.sheets[i].columnCount); col++) {
        const rules = <T extends CellConditionalFormat | CellValidation>(list: readonly T[]): unknown[] =>
          list
            .filter((own) => own.top <= row && own.bottom >= row && own.left <= col && own.right >= col)
            .map(({ rule }) => ({ ...rule, ...('value1' in rule && { value1: Number(rule.value1) }) }));
        // Where two validations are for a cell the later one counts.
        found.push([row, col, rules(sheet.validations).pop(), rules(sheet.conditionalFormats)]);
      }
    }
    return found;
  });

/** Save `book`, opened again it has to show the same; what cannot be saved is taken back first. */
async function saveAndCompare(book: OpenXlsx): Promise<void> {
  // So are circular references: which of their cells shows the error depends
  // on where the calculation starts.
  let before = shown(book.doc);
  while (JSON.stringify(before).includes('#CYCLE!') || (await book.losses()).length > 0) {
    expect(book.state.undo(book.tab)).toBeTruthy();
    before = shown(book.doc);
  }
  const { doc } = await (await book.save()).back();
  expect(shown(doc)).toEqual(before);
  expect(beside(doc, book.doc)).toEqual(beside(book.doc, doc));
}

describe('changes in any order saved into an .xlsx file', () => {
  const seeds = Array.from({ length: 40 }, (_, seed) => seed);

  it.each(seeds)('shows the same again (%i)', async (seed) => {
    const next = numbers(seed);
    const book = await OpenXlsx.open(await FILE);
    for (let save = 0; save < 2; save++) {
      for (let step = 1; step <= 8; step++) {
        change(book, next, save * 10 + step);
      }
      await saveAndCompare(book);
    }
  });

  it.each(seeds)('shows the same when they are undone and redone after the save (%i)', async (seed) => {
    const next = numbers(seed + 1000);
    const book = await OpenXlsx.open(await FILE);
    const { state, tab } = book;
    const opened = shown(book.doc);
    for (let step = 1; step <= 8; step++) {
      change(book, next, step);
    }
    await saveAndCompare(book);
    for (let round = 0; round < 3; round++) {
      for (let left = 1 + next(6); left > 0; left--) state.undo(tab);
      if (round > 0) change(book, next, 10 + round);
      await saveAndCompare(book);
      for (let left = next(4); left > 0; left--) state.redo(tab);
      await saveAndCompare(book);
    }
    while (state.undo(tab));
    expect(shown(book.doc)).toEqual(opened);
    await saveAndCompare(book);
  });
});
