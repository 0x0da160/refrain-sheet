// SPDX-License-Identifier: MIT
/** How the pages of a worksheet are made: read from `.xlsx` files, written into new ones, and changed in one. */
import { beforeAll, describe, expect, it } from 'vitest';
import { setPageSetup } from '../../../../src/app/state/page-setup';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { PageSetup } from '../../../../src/core/workbook/page-setup';
import { OpenXlsx, partsOf } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  opened,
  readBook,
  rowsXml,
  type TestBook,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const CELLS = rowsXml(
  Array.from({ length: 30 }, (_, r) => Array.from({ length: 6 }, (_, c) => `<c><v>${r * 6 + c}</v></c>`)),
);
/** The height of a row in a file that says none, which every setup read has. */
const ROW = { rowHeight: 20 };

const book = (after: string, { before = '', ...more }: Partial<TestBook> = {}): TestBook => ({
  sheets: [{ name: 'S', xml: before + CELLS + after }],
  ...more,
});
const setupIn = async (after: string, more: Partial<TestBook> = {}): Promise<PageSetup | null> => {
  const { first, losses } = await readBook(book(after, more));
  expect(losses).toEqual([]);
  return first.pageSetup;
};
/** The names of a workbook for the columns and rows repeated on every page. */
const titles = (formula: string): string =>
  `<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">${formula}</definedName></definedNames>`;

describe('the page settings of an .xlsx file', () => {
  it('are the usual ones where it says nothing', async () => {
    expect(await setupIn('')).toEqual(ROW);
    expect(
      await setupIn(
        '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>',
      ),
    ).toEqual(ROW);
    // The number of the paper is Letter's when an element says everything but that.
    expect(await setupIn('<pageSetup orientation="portrait"/>')).toEqual({ ...ROW, paper: 'Letter' });
    expect(await setupIn('<pageSetup paperSize="9" scale="0"/>')).toEqual({ ...ROW, paper: 'A4' });
    expect(await setupIn('<pageSetup paperSize="256" scale="100"/>')).toEqual(ROW);
  });

  it('are read with every kind of setting', async () => {
    const after =
      '<printOptions horizontalCentered="1" verticalCentered="1" headings="1" gridLines="1"/>' +
      '<pageMargins left="0.5" right="0" top="1" bottom="1" header="0.3" footer="0.5"/>' +
      '<pageSetup paperSize="8" scale="70" firstPageNumber="5" pageOrder="overThenDown" orientation="landscape" useFirstPageNumber="1"/>' +
      '<headerFooter differentOddEven="1" differentFirst="1" scaleWithDoc="0" alignWithMargins="0">' +
      '<oddHeader>&amp;L&amp;F&amp;R_x0041_</oddHeader><oddFooter>&amp;P</oddFooter><evenHeader>even</evenHeader><firstFooter>first</firstFooter></headerFooter>' +
      '<rowBreaks count="3" manualBreakCount="2"><brk id="4" max="16383" man="1"/><brk id="9" max="16383"/><brk id="12" max="16383" man="1"/></rowBreaks>' +
      '<colBreaks count="1" manualBreakCount="1"><brk id="2" max="1048575" man="1"/></colBreaks>';
    expect(await setupIn(after, { after: titles('S!$A:$B,S!$1:$2') })).toEqual({
      ...ROW,
      ...{ paper: 'A3', landscape: true, scale: 70 },
      margins: { left: 12.7, right: 0, top: 25.4, bottom: 25.4, footer: 12.7 },
      ...{ gridlines: true, headings: true, centerAcross: true, centerDown: true, acrossFirst: true },
      titleRows: { from: 0, to: 1 },
      titleCols: { from: 0, to: 1 },
      rowBreaks: [4, 12],
      colBreaks: [2],
      ...{ header: '&L&F&RA', footer: '&P' },
      first: { header: '', footer: 'first' },
      even: { header: 'even', footer: '' },
      ...{ textsKeepSize: true, textsKeepPlace: true, firstPage: 5 },
    });
  });

  it('do not take what the file keeps but does not use', async () => {
    const after =
      '<printOptions gridLines="1" gridLinesSet="0"/><pageSetup paperSize="9" fitToWidth="3" fitToHeight="0" firstPageNumber="5"/>' +
      '<headerFooter><evenHeader>even</evenHeader><firstHeader>first</firstHeader></headerFooter>';
    expect(await setupIn(after)).toEqual({ ...ROW, paper: 'A4' });
  });

  it('fit the cells to pages, of which a direction can be free', async () => {
    const fitted = { before: '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' };
    const fit = async (attrs: string) => (await setupIn(`<pageSetup scale="50" ${attrs}/>`, fitted))?.fit;
    expect(await fit('')).toEqual({ across: 1, down: 1 });
    expect(await fit('fitToHeight="0"')).toEqual({ across: 1 });
    expect(await fit('fitToWidth="0" fitToHeight="4"')).toEqual({ down: 4 });
  });

  it('have the height of its rows, and the colors of its theme as they are', async () => {
    expect(await setupIn('', { before: '<sheetFormatPr defaultRowHeight="12"/>' })).toEqual({
      rowHeight: 16,
    });
    const colored = await setupIn(
      '<headerFooter><oddHeader>&amp;K01+000A&amp;&amp;K01&amp;KFF0000B</oddHeader></headerFooter>',
    );
    expect(colored?.header).toBe('&K000000A&&K01&KFF0000B');
  });

  it('repeat the rows and columns of any way to name them', async () => {
    const both = async (formula: string) => {
      const { titleRows, titleCols } = (await setupIn('', { after: titles(formula) }))!;
      return [titleRows, titleCols];
    };
    expect(await both("'S'!$3:$3")).toEqual([{ from: 2, to: 2 }, undefined]);
    expect(await both('S!$1:$1,S!$C:$D')).toEqual([
      { from: 0, to: 0 },
      { from: 2, to: 3 },
    ]);
    expect(await both('S!$A$1:$B$2')).toEqual([undefined, undefined]);
    expect(await both('#REF!')).toEqual([undefined, undefined]);
  });
});

/** The settings of `every` are all others than the usual ones. */
const every: PageSetup = {
  ...{ paper: 'B5', landscape: true, fit: { across: 2 } },
  margins: { top: 10, left: 12.7, header: 0 },
  ...{ gridlines: true, headings: true, centerAcross: true, centerDown: true, acrossFirst: true },
  titleRows: { from: 0, to: 1 },
  titleCols: { from: 1, to: 1 },
  rowBreaks: [5, 12],
  colBreaks: [2],
  ...{ header: '&L&"Arial,Bold"A & <B>&R&D', footer: '&P / &N' },
  first: { header: '', footer: 'cover' },
  even: { header: 'even', footer: '' },
  ...{ textsKeepSize: true, textsKeepPlace: true, firstPage: 0 },
};

describe('a new .xlsx file', () => {
  const made = async (setup: PageSetup | null, rows = 30) => {
    const doc = RsfDocument.empty('b.rsf', rows, 6, "It's");
    doc.setCell(rows - 1, 5, 'end');
    doc.setPageSetupOn(undefined, setup);
    const written = await exportBothWays(() =>
      exportWorkbook(doc, {
        font: 'Arial',
        values: false,
        look: () => ({ wrap: false, gridlines: true, font: null }),
      }),
    );
    const parts = partsOf(written!.bytes);
    const back = opened(await importXlsx(written!.bytes, 'b.xlsx', 'ja'));
    return {
      xml: parts['xl/worksheets/sheet1.xml'],
      workbook: parts['xl/workbook.xml'],
      losses: written!.losses,
      setup: back.first.pageSetup,
    };
  };

  it('has every setting, which comes back', async () => {
    const { setup, workbook, xml, losses } = await made(every);
    expect(losses).toEqual([]);
    expect({ ...setup, rowHeight: undefined }).toEqual({ ...every, rowHeight: undefined });
    expect(workbook).toContain("'It''s'!$B:$B,'It''s'!$1:$2</definedName>");
    // In the order the format has them.
    const order = [
      ...xml.matchAll(/<(printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks)\b/g),
    ];
    expect(order.map(([, name]) => name)).toEqual([
      ...['printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks'],
    ]);
  });

  it('says a scale, and nothing where a sheet has no settings', async () => {
    expect((await made({ paper: 'A4', scale: 65 })).setup).toMatchObject({ paper: 'A4', scale: 65 });
    // An element that names no paper would mean Letter.
    expect((await made({ landscape: true })).setup).toEqual({ landscape: true, rowHeight: 24 });
    const { xml } = await made(null);
    expect(xml).not.toMatch(/<(printOptions|pageSetup|headerFooter|rowBreaks|colBreaks)\b/);
  });

  it('ends its pages where a number of rows for each does', async () => {
    expect((await made({ rowsPerPage: 10 })).setup?.rowBreaks).toEqual([10, 20]);
    // The repeated row counts on every page.
    expect((await made({ rowsPerPage: 10, titleRows: { from: 0, to: 0 } })).setup?.rowBreaks).toEqual([
      10, 19, 28,
    ]);
  });

  it('has as many breaks as the format allows, and says where the others would begin', async () => {
    const { setup, losses } = await made({ rowBreaks: Array.from({ length: 1100 }, (_, i) => i + 1) }, 1200);
    expect(setup?.rowBreaks).toHaveLength(1026);
    expect(losses).toEqual([{ kind: 'pageBreaks', count: 1, sheet: "It's", cell: 'A1028' }]);
  });
});

describe('page settings changed in an .xlsx file', () => {
  const PAGES =
    '<printOptions horizontalCentered="1"/>' +
    '<pageMargins left="0.7480314960629921" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
    '<pageSetup paperSize="9" scale="80" fitToHeight="0" copies="3" orientation="portrait" r:id="rId7"/>' +
    '<headerFooter><oddHeader>&amp;C&amp;A</oddHeader></headerFooter>' +
    '<rowBreaks count="2" manualBreakCount="1"><brk id="4" min="1" max="16383" man="1"/><brk id="9" max="16383"/></rowBreaks>';
  const open = async (after = PAGES, more: Partial<TestBook> = {}): Promise<OpenXlsx> =>
    OpenXlsx.open(await xlsxFile(book(after, { ...more, parts: { [TYPES]: typesXml(1) } })));
  const change = (file: OpenXlsx, now: PageSetup): void => {
    expect(setPageSetup(file.state, file.tab, { ...file.doc.activeSheet.pageSetup, ...now })).toBe(true);
  };
  /** What stands behind the cells of the file. */
  const tail = (xml: string): string =>
    xml.slice(xml.indexOf('</sheetData>') + 12, xml.indexOf('</worksheet>'));

  it('change what a person changed and leave the rest as it is written', async () => {
    const file = await open();
    change(file, { landscape: true, footer: '&P', margins: { left: 19, top: 25.4 } });
    const saved = await file.save();
    expect(saved.changed()).toEqual(['xl/worksheets/sheet1.xml']);
    expect(tail(saved.sheet())).toBe(
      PAGES.replace('"portrait"', '"landscape"')
        .replace('top="0.75"', 'top="1"')
        .replace('</oddHeader>', '</oddHeader><oddFooter>&amp;P</oddFooter>'),
    );
    expect((await saved.back()).first.pageSetup).toEqual(file.doc.activeSheet.pageSetup);
  });

  it('go from a scale to a number of pages and back', async () => {
    const file = await open();
    change(file, { scale: undefined, fit: { across: 1 } });
    const fitted = await file.save();
    expect(fitted.sheet()).toContain('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
    expect((await fitted.back()).first.pageSetup).toMatchObject({ fit: { across: 1 } });
    change(file, { fit: undefined, scale: 55 });
    const scaled = await file.save();
    expect(scaled.sheet()).not.toContain('fitToPage="1"');
    const { pageSetup } = (await scaled.back()).first;
    expect(pageSetup).toMatchObject({ scale: 55 });
    expect(pageSetup?.fit).toBeUndefined();
  });

  it('add the places a page ends and take them away', async () => {
    const file = await open();
    change(file, { rowBreaks: [9, 20], colBreaks: [3] });
    const saved = await file.save();
    expect(tail(saved.sheet())).toContain(
      '<rowBreaks count="2" manualBreakCount="2"><brk id="9" max="16383" man="1"/><brk id="20" max="16383" man="1"/></rowBreaks>' +
        '<colBreaks count="1" manualBreakCount="1"><brk id="3" max="1048575" man="1"/></colBreaks>',
    );
    change(file, { rowBreaks: undefined, colBreaks: undefined });
    expect(tail((await file.save()).sheet())).not.toContain('Breaks');
  });

  it('go along with the rows and columns above and beside them', async () => {
    const file = await open(PAGES, { after: titles('S!$A:$A,S!$2:$2') });
    file.state.insertRows(file.tab, 0, 2);
    file.state.insertCols(file.tab, 0, 1);
    const saved = await file.save();
    expect(saved.part('xl/workbook.xml')).toMatch(/>'?S'?!\$B:\$B,'?S'?!\$4:\$4</);
    expect(tail(saved.sheet())).toContain('<brk id="6" min="1" max="16383" man="1"/>');
    expect((await saved.back()).first.pageSetup).toMatchObject({
      titleRows: { from: 3, to: 3 },
      titleCols: { from: 1, to: 1 },
      rowBreaks: [6],
    });
  });

  it('repeat other rows, and none', async () => {
    const file = await open();
    change(file, { titleRows: { from: 0, to: 2 } });
    expect((await file.save()).part('xl/workbook.xml')).toContain("'S'!$1:$3</definedName>");
    change(file, { titleRows: undefined });
    expect((await file.save()).part('xl/workbook.xml')).not.toContain('Print_Titles');
  });

  it('start a file that has none', async () => {
    const file = await open('');
    change(file, every);
    const saved = await file.save();
    expect((await saved.back()).first.pageSetup).toEqual({ ...every, ...ROW });
  });

  it('do not choose a paper with the other settings of its element', async () => {
    const file = await open('');
    change(file, { landscape: true });
    const saved = await file.save();
    expect(tail(saved.sheet())).toBe('<pageSetup paperSize="0" orientation="landscape"/>');
    expect((await saved.back()).first.pageSetup).toEqual({ ...ROW, landscape: true });
  });

  it('are left alone when they come back to what they were', async () => {
    const file = await open();
    change(file, { landscape: true });
    change(file, { landscape: undefined });
    file.type({ A1: 'x' });
    expect(tail((await file.save()).sheet())).toBe(PAGES);
  });
});
