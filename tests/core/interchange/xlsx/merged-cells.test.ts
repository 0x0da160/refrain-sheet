// SPDX-License-Identifier: MIT
/** Merged cells of an `.xlsx` file: read, written into a new file, and saved back into the file they came from. */
import { describe, expect, it } from 'vitest';
import { mergeCells, unmergeCells } from '../../../../src/app/commands/merged-cells';
import { mergeIndex, type MergedRange } from '../../../../src/core/workbook/merged-cells';
import { printAreaToText } from '../../../../src/core/workbook/print-area';
import { stubUi } from '../../../support/stub-ui';
import { numbers, OpenXlsx, place, type SavedXlsx } from '../../../support/xlsx-edits';
import { importBothWays, opened, rowsXml, xlsxFile } from '../../../support/xlsx-files';

const n = (value: number): string => `<c><v>${value}</v></c>`;
const grid = (rows: number, cols: number): string =>
  rowsXml(
    Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => n(r * cols + c + 1))),
  );
const merged = (...refs: string[]): string =>
  `<mergeCells count="${refs.length}">${refs.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`;

const open = async (xml: string): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ sheets: [{ name: 'S', xml }] }));
const texts = (merges: readonly MergedRange[]): string[] => merges.map(printAreaToText);
const blocks = ({ doc }: OpenXlsx): string[] => texts(doc.activeSheet.merges);

function select({ state, tab }: OpenXlsx, range: string): void {
  const [from, to = from] = range.split(':');
  const [[top, left], [bottom, right]] = [place(from), place(to)];
  state.setSelection(tab, { row: bottom, col: right }, { row: top, col: left });
}
const merge = async (book: OpenXlsx, range: string): Promise<boolean> => {
  select(book, range);
  return mergeCells(book.state, stubUi(), book.tab);
};
const unmerge = async (book: OpenXlsx, range: string): Promise<boolean> => {
  select(book, range);
  return unmergeCells(book.state, stubUi(), book.tab);
};

const beside = (file: SavedXlsx): string => /<\/sheetData>(.*)<\/worksheet>/s.exec(file.sheet(1))![1];

describe('merged cells read from an .xlsx file', () => {
  const read = async (xml: string): Promise<{ merges: string[]; losses: string[]; size: string }> => {
    const { first, losses } = opened(
      await importBothWays(await xlsxFile({ sheets: [{ name: 'S', xml }] }), 'book.xlsx', 'ja'),
    );
    return { merges: texts(first.merges), losses, size: `${first.rowCount}x${first.columnCount}` };
  };

  it('has them as the file does, in order, and keeps the values they hide', async () => {
    const xml = `${grid(3, 3)}${merged('B2:C3', 'A1:C1')}`;
    expect(await read(xml)).toEqual({ merges: ['A1:C1', 'B2:C3'], losses: [], size: '3x3' });
    const book = await open(xml);
    expect(book.doc.getValue(0, 1)).toBe('2');
  });

  it('makes the worksheet large enough for them, but for whole columns and rows', async () => {
    expect(await read(`${grid(1, 1)}${merged('A3:B5')}`)).toMatchObject({ merges: ['A3:B5'], size: '5x2' });
    expect(await read(`${grid(2, 2)}${merged('A1:A1048576', 'B1:XFD1')}`)).toEqual({
      merges: ['A1:A2'],
      losses: [],
      size: '2x2',
    });
    expect(await read(`${grid(2, 3)}${merged('A1:XFD1', 'B2:XFD2')}`)).toMatchObject({
      merges: ['A1:C1', 'B2:C2'],
      size: '2x3',
    });
  });

  it('leaves out what is no block, and says which ones overlap', async () => {
    expect(await read(`${grid(3, 3)}${merged('A1', 'nonsense', '', 'A1:B2', 'B2:C3', 'C1:C1')}`)).toEqual({
      merges: ['A1:B2'],
      losses: ['mergedCells: 1 at S!B2'],
      size: '3x3',
    });
  });

  it('is not taken in by blocks that reach far beyond the cells', async () => {
    const { size } = await read(`${grid(1, 1)}${merged('A2:XFC1048575', 'XFC1048570:XFD1048575')}`);
    const [rows, cols] = size.split('x').map(Number);
    expect(rows * cols).toBeLessThanOrEqual(5000 * 256);
  });
});

describe('merged cells saved into the .xlsx file they came from', () => {
  it('writes the ones that are new and takes out the ones that are gone', async () => {
    const book = await open(`${grid(4, 4)}${merged('A1:B1', 'C3:D4')}<pageMargins left="1"/>`);
    expect(await unmerge(book, 'A1:B1')).toBe(true);
    expect(await merge(book, 'A2:B3')).toBe(true);
    expect(await book.losses()).toEqual([]);
    const file = await book.save();
    expect(file.changed().sort()).toEqual(['xl/styles.xml', 'xl/worksheets/sheet1.xml']);
    expect(beside(file)).toBe(`${merged('C3:D4', 'A2:B3')}<pageMargins left="1"/>`);
    // The value of the first cell is the one that is shown, and the others are gone.
    expect(file.cells()).toContain('<row r="2"><c r="A2" s="1"><v>5</v></c>');
    expect(file.cells()).toContain('<row r="3"><c r="A3"/><c r="B3"/><c r="C3"><v>11</v></c>');

    await unmerge(book, 'A1:B4');
    await merge(book, 'A1:B1');
    expect(blocks(book)).toEqual(['A1:B1', 'C3:D4']);
    expect(beside(await book.save())).toBe(`${merged('C3:D4', 'A1:B1')}<pageMargins left="1"/>`);
  });

  it('has the text of new ones where the app shows it, and leaves it alone in one row', async () => {
    const flat = await open(grid(4, 4));
    await merge(flat, 'A1:B1');
    expect((await flat.save()).changed()).toEqual(['xl/worksheets/sheet1.xml']);
    const book = await open(`${grid(4, 4)}${merged('C1:C2')}`);
    expect(book.doc.getStyle(0, 2)?.verticalAlign).toBe('bottom');
    await merge(book, 'A1:B2');
    const file = await book.save();
    expect(file.part('xl/styles.xml')).toContain('<alignment vertical="center"/>');
    // Read again, the new one has no placement but the app's, and the other is still at the bottom.
    const { first } = await file.back();
    expect([first.getStyle(0, 0), first.getStyle(0, 2)?.verticalAlign]).toEqual([null, 'bottom']);
  });

  it('puts the first ones where the format wants them, and leaves no empty list', async () => {
    const book = await open(`${grid(2, 2)}<autoFilter ref="A1:B2"/><pageMargins left="1"/>`);
    await merge(book, 'A1:B1');
    expect(beside(await book.save())).toBe(
      `<autoFilter ref="A1:B2"/>${merged('A1:B1')}<pageMargins left="1"/>`,
    );
    await unmerge(book, 'A1');
    expect(beside(await book.save())).toBe('<autoFilter ref="A1:B2"/><pageMargins left="1"/>');
  });

  it('keeps blocks of whole columns and rows, and ones past the last cell, as the file has them', async () => {
    const book = await open(`${grid(3, 3)}${merged('A1:A1048576', 'B1:XFD1', 'C2:XFD2')}`);
    expect(blocks(book)).toEqual(['A1:A3', 'B1:C1']);
    await merge(book, 'B2:B3');
    expect(beside(await book.save())).toBe(merged('A1:A1048576', 'B1:XFD1', 'C2:XFD2', 'B2:B3'));
    await unmerge(book, 'A1');
    expect(beside(await book.save())).toBe(merged('B1:XFD1', 'C2:XFD2', 'B2:B3'));
  });

  it('writes no change that was taken back', async () => {
    const book = await open(`${grid(2, 2)}${merged('A1:B1')}`);
    await unmerge(book, 'A1');
    await merge(book, 'A1:B1');
    expect(beside(await book.save())).toBe(merged('A1:B1'));
    await merge(book, 'A2:B2');
    book.state.undo(book.tab);
    expect((await book.save()).changed()).toEqual([]);
  });

  it('lets what they hid be typed into once they are unmerged', async () => {
    const book = await open(`${grid(2, 2)}${merged('A1:B1')}`);
    book.type({ B1: 'hidden' }); // held a value the block hides, so it may be another
    expect(await book.losses()).toEqual(['merged: 1 at S!B1']);
    await unmerge(book, 'A1');
    expect(await book.losses()).toEqual([]);
    expect((await book.save()).cells()).toContain('<c r="B1" t="inlineStr"><is><t>hidden</t></is></c>');
  });

  it('goes by the app when rows move that the file still has merged', async () => {
    const book = await open(`${grid(4, 3)}${merged('A1:A2', 'C3:XFD3')}`);
    const { state, tab } = book;
    await unmerge(book, 'A1');
    expect(state.moveAxis(tab, 'row', 1, 1, 4)).toBe(true);
    await merge(book, 'A1:B1');
    expect(await book.losses()).toEqual([]);
    expect(beside(await book.save())).toBe(merged('C2:XFD2', 'A1:B1'));
    // Nothing shows that the last column is merged with the ones after it.
    expect(state.moveAxis(tab, 'col', 2, 1, 0)).toBe(true);
    await unmerge(book, 'B1');
    expect(await book.losses()).toEqual(['blocked', 'mergedMoved: 1 at S!A2']);
  });

  it('takes them along with rows, columns and new worksheets', async () => {
    const book = await open(`${grid(4, 4)}${merged('A1:B2', 'C4:D4')}`);
    const { state, tab, doc } = book;
    state.insertRows(tab, 1, 2);
    await merge(book, 'C1:D2');
    state.deleteCols(tab, 3, 1);
    expect(blocks(book)).toEqual(['A1:B4', 'C1:C2']);
    expect(beside(await book.save())).toBe(merged('A1:B4', 'C1:C2'));
    state.duplicateSheet(tab, doc.activeSheetId, 'T');
    const copy = await book.save();
    expect(copy.sheet(2)).toContain(merged('A1:B4', 'C1:C2'));
  });

  it('comes to the same as the app after any changes', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const next = numbers(seed);
      const book = await open(`${grid(12, 8)}${merged('A1:C1', 'B3:B5', 'D7:F9', 'H1:H12')}`);
      const { state, tab, doc } = book;
      for (let step = 0; step < 25; step++) {
        const [row, col] = [next(doc.rowCount), next(doc.columnCount)];
        const range = `${String.fromCharCode(65 + col)}${row + 1}:${String.fromCharCode(65 + Math.min(col + next(3), doc.columnCount - 1))}${Math.min(row + 1 + next(3), doc.rowCount)}`;
        switch (next(8)) {
          case 0:
            state.insertRows(tab, row, 1 + next(2));
            break;
          case 1:
            if (doc.rowCount > 3) state.deleteRows(tab, row, 1);
            break;
          case 2:
            if (doc.columnCount < 14) state.insertCols(tab, col, 1);
            break;
          case 3:
            if (doc.columnCount > 3) state.deleteCols(tab, col, 1);
            break;
          case 4:
            state.moveAxis(tab, 'row', row, 1, next(doc.rowCount + 1));
            break;
          case 5:
            await unmerge(book, range);
            break;
          case 6:
            state.undo(tab);
            break;
          default:
            await merge(book, range);
        }
      }
      expect(await book.losses()).toEqual([]);
      const file = await book.save();
      const again = await OpenXlsx.open(file.bytes);
      const inFile = [...beside(file).matchAll(/ref="([A-Z0-9:]+)"/g)].map(([, ref]) => ref);
      expect(inFile.sort(), `seed ${seed}`).toEqual(blocks(book).sort());
      expect(blocks(again).sort()).toEqual(blocks(book).sort());
      const { merges } = doc.activeSheet;
      const index = mergeIndex(merges);
      for (let r = 0; r < doc.rowCount; r++) {
        for (let c = 0; c < doc.columnCount; c++) {
          const now = r < again.doc.rowCount && c < again.doc.columnCount ? again.doc.getValue(r, c) : '';
          expect(now, `seed ${seed}, ${r},${c}, ${index.covers(r, c)}`).toBe(doc.getValue(r, c));
        }
      }
    }
  });
});
