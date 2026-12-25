// SPDX-License-Identifier: MIT
/** The cells a protected worksheet of an `.xlsx` file lets a person fill in: read, changed in the file, and written. */
import { describe, expect, it } from 'vitest';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { cellLabel } from '../../../../src/core/formula';
import { decodeRsfWorkbook } from '../../../../src/core/rsf/codec';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { Worksheet } from '../../../../src/core/workbook/worksheet';
import { OpenXlsx, type SavedXlsx } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  importBothWays,
  opened,
  readBook,
  rowsXml,
  xlsxFile,
} from '../../../support/xlsx-files';

const xf = (inside: string, more = ''): string =>
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"${more}>${inside}</xf>`;
/** 1: open. 2: open, with its formula hidden. 3: its formula hidden. 4: locked in so many words. 5: bold. */
const STYLES =
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders>' +
  `<cellXfs count="6">${xf('')}${xf('<protection locked="0"/>', ' applyProtection="1"')}` +
  `${xf('<protection locked="false" hidden="1"/>')}${xf('<protection hidden="1"/>')}${xf('<protection locked="1"/>')}` +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/></cellXfs>';
const LOCK = '<sheetProtection sheet="1" objects="1" scenarios="1"/>';
const cells = (...styles: number[]): string[] => styles.map((s, i) => `<c s="${s}"><v>${i + 1}</v></c>`);

const unlocked = (sheet: Worksheet): string[] =>
  Array.from({ length: sheet.rowCount }, (_, row) =>
    [...(sheet.rowStyles(row) ?? [])].flatMap(([col, style]) => (style.unlocked ? cellLabel(row, col) : [])),
  )
    .flat()
    .sort();
const read = async (xml: string): Promise<string[]> => {
  const { first, losses } = await readBook({ sheets: [{ name: 'S', xml }], styles: STYLES });
  expect(losses).toEqual([]);
  return unlocked(first);
};
const formats = (saved: SavedXlsx): string[] =>
  /<cellXfs[^>]*>(.*)<\/cellXfs>/s
    .exec(saved.part('xl/styles.xml'))![1]
    .match(/<xf\s(?:[^>]*\/>|[^>]*>.*?<\/xf>)/gs)!
    .slice(6);

describe('cells to fill in on a protected worksheet', () => {
  it('are read from their formats, on a worksheet without protection too', async () => {
    const xml = rowsXml([cells(0, 1, 2, 3, 4, 5)]);
    expect(await read(xml + LOCK)).toEqual(['B1', 'C1']);
    expect(await read(xml)).toEqual(['B1', 'C1']);
  });

  it('are the blank ones of rows and columns formatted so, which take up room only with protection', async () => {
    const xml =
      '<cols><col min="2" max="2" width="9" style="1"/></cols><sheetData>' +
      '<row r="1"><c r="A1"><v>1</v></c><c r="B1" s="0"/></row>' +
      '<row r="2" s="1" customFormat="1"><c r="A2" s="5"><v>1</v></c></row>' +
      '<row r="3" s="5" customFormat="1"><c r="C3"><v>1</v></c></row><row r="4"><c r="A4"><v>1</v></c></row></sheetData>';
    const open = await read(xml + LOCK);
    expect(open.filter((cell) => !cell.startsWith('B'))).toEqual(['C2']);
    // No row can be added to a locked worksheet, so a column to fill in goes on for a while.
    expect([open.length, open.includes('B1'), open.includes('B3'), open.includes('B1000')]).toEqual([
      999,
      false,
      false,
      true,
    ]);
    expect(await read(xml)).toEqual([]);
  });

  it('are those of the ranges anyone can edit, but not of those that take a password', async () => {
    const ranges =
      '<protectedRanges><protectedRange name="a" sqref="A1:B1 D1"/><protectedRange name="b" sqref="C1" password="83AF"/>' +
      '<protectedRange name="c" sqref="E1" algorithmName="SHA-512" hashValue="x" saltValue="y" spinCount="1"/>' +
      '<protectedRange name="d" sqref="F1"><securityDescriptor>O:WDG:WD</securityDescriptor></protectedRange></protectedRanges>';
    const xml = rowsXml([cells(0, 5, 0, 0, 0, 0)]);
    expect(await read(xml + LOCK + ranges)).toEqual(['A1', 'B1', 'D1']);
    expect(await read(xml + ranges)).toEqual([]);
    const beyond = `<protectedRanges><protectedRange name="a" sqref="C3:D3"/></protectedRanges>`;
    expect(await read(rowsXml([cells(0)]) + LOCK + beyond)).toEqual(['C3', 'D3']);
    // They stay ranges in the file: the formats of their cells say nothing about it.
    const book = await OpenXlsx.open(
      await xlsxFile({ sheets: [{ name: 'S', xml: xml + LOCK + ranges }], styles: STYLES }),
    );
    const saved = await book.type({ A1: '9' }).save();
    expect(saved.changed()).toEqual(['xl/worksheets/sheet1.xml']);
    expect(saved.sheet()).toContain(LOCK + ranges);
    expect(saved.cells()).toContain('<c r="A1"><v>9</v></c>');
  });

  it('are opened and closed in the file, which keeps the formulas it hides', async () => {
    const book = await OpenXlsx.open(
      await xlsxFile({ sheets: [{ name: 'S', xml: rowsXml([cells(0, 1, 2, 3, 4, 5)]) }], styles: STYLES }),
    );
    const { state, tab, doc } = book;
    const changes = [0, 1, 2, 3, 4, 5].map((col) => {
      const before = doc.getStyle(0, col);
      const { unlocked: was, ...rest } = before ?? {};
      return { row: 0, col, before, after: was ? rest : { ...rest, unlocked: true } };
    });
    state.pushEntry(tab, { label: 'x', ops: [{ type: 'styles', changes }] });
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    // A1 and E1 look like a cell the file has, which is open already.
    expect(formats(saved)).toEqual([
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"/>',
      xf('<protection hidden="1"/>', ' applyProtection="1"'),
      xf('<protection hidden="1" locked="0"/>', ' applyProtection="1"'),
      '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="0"/></xf>',
    ]);
    expect(unlocked((await saved.back()).first)).toEqual(['A1', 'D1', 'E1', 'F1']);
  });

  it('stay so in a new file and in an .rsf file', async () => {
    const doc = RsfDocument.empty('b.rsf', 3, 3);
    const [sheet] = doc.sheets;
    sheet.locked = true;
    doc.setCell(0, 0, 'Name');
    sheet.setStyle(0, 1, { unlocked: true });
    sheet.setStyle(1, 1, { unlocked: true, bold: true });
    const made = await exportBothWays(() =>
      exportWorkbook(doc, {
        font: 'Arial',
        values: false,
        look: () => ({ wrap: false, gridlines: true, font: null }),
      }),
    );
    const { first } = opened(await importBothWays(made!.bytes, 'b.xlsx', 'ja'));
    expect([unlocked(first), first.locked]).toEqual([['B1', 'B2'], true]);
    expect(first.getStyle(1, 1)).toEqual({ unlocked: true, bold: true });
    const back = decodeRsfWorkbook(doc.toBytes());
    expect(back.ok && back.data.sheets[0].styles?.collect()).toEqual([
      [0, 1, { unlocked: true }],
      [1, 1, { bold: true, unlocked: true }],
    ]);
  });
});
