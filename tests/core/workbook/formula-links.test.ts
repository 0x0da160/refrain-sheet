// SPDX-License-Identifier: MIT
/** Cells that lead somewhere because their formula says so with `HYPERLINK`: in the app and in `.xlsx` files. */
import { describe, expect, it } from 'vitest';
import { exportWorkbook } from '../../../src/core/interchange/xlsx/export';
import { formulaTarget, linksOfFormulas } from '../../../src/core/workbook/formula-links';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { SheetLink } from '../../../src/core/workbook/sheet/links';
import { formulaTable, shownBy } from '../../support/workbook-values';
import { OpenXlsx, partsOf, place } from '../../support/xlsx-edits';
import { exportBothWays, importBothWays, opened, rowsXml, xlsxFile } from '../../support/xlsx-files';

const WEB = 'https://example.com/';
const workbook = (values: string[][]): RsfDocument =>
  RsfDocument.fromSheetValues('t.rsf', [{ name: 'S', rows: values, columnCount: values[0].length }]);
/** Where cells of the worksheet shown lead by their formulas. */
const targets = (doc: RsfDocument, ...cells: string[]): Array<string | null> =>
  cells.map((cell) => formulaTarget(doc, doc.activeSheet, ...place(cell)));
const shown = (links: readonly SheetLink[]): string[] =>
  links.map(({ top, left, bottom, right, target }) => `${top},${left}-${bottom},${right} ${target}`);

describe('what HYPERLINK shows', () => {
  it.each(
    formulaTable(`
    HYPERLINK("https://example.com/","x") → x
    HYPERLINK("https://example.com/") → https://example.com/
    HYPERLINK("https://example.com/",5)+1 → 6
    HYPERLINK("https://example.com/",A1) → 0
    HYPERLINK("https://example.com/",) → 0
    HYPERLINK("https://example.com/",TRUE) → TRUE
    HYPERLINK(5) → 5
    ISNUMBER(HYPERLINK("a",5)) → TRUE
    HYPERLINK(1/0,"x") → #DIV/0!
    HYPERLINK("a",1/0) → #DIV/0!
    HYPERLINK("a","x")&"y" → xy
    IFERROR(HYPERLINK("a",1/0),"none") → none
    `),
  )('%s shows %s', (formula, result) => {
    expect(shownBy(formula).join(' / ')).toBe(result);
  });
});

describe('where a formula leads', () => {
  it('is what the formula says now', () => {
    const doc = workbook([
      ['7', `=HYPERLINK("${WEB}?id="&A1, "Item "&A1)`, `=IF(A1>5, HYPERLINK("${WEB}more"), "few")`],
    ]);
    expect(targets(doc, 'A1', 'B1', 'C1')).toEqual([null, `${WEB}?id=7`, `${WEB}more`]);
    doc.setCell(0, 0, '3');
    expect(doc.getDisplayValue(0, 1)).toBe('Item 3');
    expect(targets(doc, 'B1', 'C1')).toEqual([`${WEB}?id=3`, null]);
  });

  it('is nowhere for a new text made of the link, a cell that refers to it, an error or no address', () => {
    const doc = workbook([
      [`=HYPERLINK("${WEB}","x")`, '=A1', '=A1&"!"', `=HYPERLINK("${WEB}")&"!"`, `=HYPERLINK("${WEB}",1/0)`],
      ['="HYPERLINK("', '=HYPERLINK("","x")', '=HYPERLINK(Z9,"x")', 'HYPERLINK("a","x")', '=INDEX(A1:A1,1)'],
      [`=HYPERLINK(REPT("a",9000),"long")`, '', '', '', ''],
    ]);
    expect(targets(doc, 'A1', 'B1', 'C1', 'D1', 'E1')).toEqual([WEB, null, null, null, null]);
    expect(targets(doc, 'A2', 'B2', 'C2', 'D2', 'E2', 'A3')).toEqual([null, null, null, null, null, null]);
  });

  it('is its own for each cell the formula fills', () => {
    const doc = workbook([
      ['one', `=HYPERLINK("${WEB}"&A1:A3, A1:A3)`, ''],
      ['two', '', ''],
      ['three', '', ''],
      ['', `=HYPERLINK("${WEB}"&A1:A3, A1:A3)`, ''],
      ['', 'in the way', ''],
      ['', '', ''],
    ]);
    expect(doc.getDisplayValue(2, 1)).toBe('three');
    expect(targets(doc, 'B1', 'B2', 'B3')).toEqual([`${WEB}one`, `${WEB}two`, `${WEB}three`]);
    expect(targets(doc, 'B4', 'B5')).toEqual([null, null]);
  });
});

describe('formulas that lead somewhere in a new .xlsx file', () => {
  const doc = workbook([
    [
      `=HYPERLINK("${WEB}"&A2, "web")`,
      '=HYPERLINK("#S!B2", "here")',
      '=HYPERLINK("file:///C:/a.exe", "file")',
    ],
    ['x', `=HYPERLINK("${WEB}", {"p","q"})`, ''],
    [`=HYPERLINK("${WEB}same", "a")`, `=HYPERLINK("${WEB}formula", "own")`, ''],
    [`=HYPERLINK("${WEB}same", "b")`, '', ''],
  ]);
  doc.setLinksOn(undefined, [{ top: 2, left: 1, bottom: 2, right: 1, target: `${WEB}own` }]);

  it('are links the app follows, on cells without one of their own', () => {
    expect(shown(linksOfFormulas(doc, doc.activeSheet))).toEqual([
      `0,0-0,0 ${WEB}x`,
      '0,1-0,1 #S!B2',
      `1,1-1,2 ${WEB}`,
      `2,0-3,0 ${WEB}same`,
    ]);
  });

  it('become their results and links that stay as they are', async () => {
    const made = await exportBothWays(() =>
      exportWorkbook(doc, {
        font: 'Arial',
        values: false,
        look: () => ({ wrap: false, gridlines: true, font: null }),
      }),
    );
    expect(partsOf(made!.bytes)['xl/worksheets/sheet1.xml']).not.toContain('<f');
    expect(made!.losses.map(({ kind, count }) => `${kind}: ${count}`)).toEqual(['formula: 7']);
    const { first } = opened(await importBothWays(made!.bytes, 'book.xlsx', 'ja'));
    expect([first.getValue(0, 0), first.getValue(0, 2), first.getValue(1, 2)]).toEqual(['web', 'file', 'q']);
    expect(shown(first.links)).toEqual([
      `0,0-0,0 ${WEB}x`,
      '0,1-0,1 #S!B2',
      `1,1-1,2 ${WEB}`,
      `2,0-3,0 ${WEB}same`,
      `2,1-2,1 ${WEB}own`,
    ]);
  });
});

describe('formulas that lead somewhere in an opened .xlsx file', () => {
  const link = (row: number): string =>
    `<c t="str"><f>HYPERLINK("${WEB}?id="&amp;A${row},"Item "&amp;A${row})</f><v>Item ${row}</v></c>`;
  const open = async (): Promise<OpenXlsx> =>
    OpenXlsx.open(
      await xlsxFile({
        sheets: [{ name: 'S', xml: rowsXml([1, 2].map((row) => [`<c><v>${row}</v></c>`, link(row)])) }],
      }),
    );

  it('are read as formulas, and written as formulas when they are changed or copied', async () => {
    const file = await open();
    const { doc } = file;
    expect(doc.getValue(1, 1)).toBe(`=HYPERLINK("${WEB}?id="&A2,"Item "&A2)`);
    expect(targets(doc, 'B1', 'B2')).toEqual([`${WEB}?id=1`, `${WEB}?id=2`]);
    file.type({ A2: '5', B3: '=HYPERLINK("C:\\docs\\"&A2&".pdf", "File "&A2)' });
    expect(await file.losses()).toEqual([]);
    const saved = await file.save();
    expect(saved.cells()).toContain(`<f>HYPERLINK("${WEB}?id="&amp;A2,"Item "&amp;A2)</f><v>Item 5</v>`);
    expect(saved.cells().replace(/&quot;/g, '"')).toContain(
      '<f>HYPERLINK("C:\\docs\\"&amp;A2&amp;".pdf", "File "&amp;A2)</f><v>File 5</v>',
    );
    expect(saved.sheet()).not.toContain('<hyperlink');
    const { first } = await saved.back();
    expect(first.getValue(2, 1)).toBe('=HYPERLINK("C:\\docs\\"&A2&".pdf", "File "&A2)');
  });

  it('still leave out the functions that connect or start a program', async () => {
    const file = await open();
    file.type({ B1: `=IF(A1>0,HYPERLINK(WEBSERVICE("${WEB}")),1)` });
    expect(await file.losses()).toEqual(['formula: 1 at S!B1']);
  });
});
