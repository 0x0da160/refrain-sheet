// SPDX-License-Identifier: MIT
/**
 * The pivot tables of an `.xlsx` file, which the app does not compute: those
 * whose source changed are marked to be refreshed when the file is opened by
 * the application they belong to, and no other part of theirs is touched.
 */
import { describe, expect, it } from 'vitest';
import { OpenXlsx } from '../../../../support/xlsx-edits';
import { REL_NS, relsXml, type TestBook, xlsxFile } from '../../../../support/xlsx-files';

const CACHE = 'xl/pivotCache/pivotCacheDefinition1.xml';
const DATA = 'xl/worksheets/sheet1.xml';

const cache = (sources: string, refresh = ''): string =>
  `<pivotCacheDefinition xmlns:r="${REL_NS}" r:id="rId1"${refresh}><cacheSource type="worksheet">${sources}</cacheSource><cacheFields count="1"><cacheField name="worksheetSource"/></cacheFields></pivotCacheDefinition>`;
const REFRESH = ' refreshOnLoad="1"';
const source = (attributes: string): string => `<worksheetSource ${attributes}/>`;

const text = (value: string): string => `<c t="str"><v>${value}</v></c>`;
const number = (value: number, formula = ''): string =>
  `<c>${formula && `<f>${formula}</f>`}<v>${value}</v></c>`;
const row = (...cells: string[]): string => `<row>${cells.join('')}</row>`;

/** A list of three columns, A1:C4, the last of which is twice the second, with E1 beside it; and an empty worksheet. */
const list = (
  sources: string,
  more: Partial<TestBook> = {},
  parts: Record<string, string> = {},
): TestBook => ({
  sheets: [
    {
      name: 'Data',
      xml: `<sheetData>${[
        row(text('Name'), text('Count'), text('Twice'), text(''), number(1)),
        row(text('a'), number(1), number(2, 'B2*2')),
        row(text('b'), number(2), number(4, 'B3*2')),
        row(text('c'), number(3), number(6, 'B4*E1*2')),
      ].join('')}</sheetData>`,
    },
    { name: 'Other', xml: `<sheetData>${row(number(1), number(1, 'A1'))}</sheetData>` },
  ],
  parts: {
    'xl/_rels/workbook.xml.rels': relsXml([
      ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
      ['rId2', 'worksheet', 'worksheets/sheet2.xml'],
      ['rId3', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'],
    ]),
    [CACHE]: cache(sources),
    ...parts,
  },
  ...more,
});

/** What becomes of the pivot cache of `book` by `change`, or `untouched`. */
async function after(book: TestBook, change: (open: OpenXlsx) => unknown): Promise<string> {
  const open = await OpenXlsx.open(await xlsxFile(book));
  change(open);
  const file = await open.save();
  return file.part(CACHE) === book.parts![CACHE] ? 'untouched' : file.part(CACHE);
}

const type =
  (cells: Record<string, string>, sheet = 0) =>
  (open: OpenXlsx): unknown =>
    open.select(sheet).type(cells);

const OWN = source('ref="A1:C4" sheet="Data"');

describe('a pivot table whose source is a range', () => {
  it('is refreshed once a cell of it has another value', async () => {
    const open = await OpenXlsx.open(await xlsxFile(list(OWN)));
    open.type({ A3: 'x' });
    const file = await open.save();
    expect(file.changed()).toEqual(['xl/workbook.xml', DATA, CACHE]);
    expect(file.part(CACHE)).toBe(cache(OWN, REFRESH));
  });

  it('is refreshed once a formula in it comes to something else', async () => {
    expect(await after(list(OWN), type({ E1: '2' }))).toBe(cache(OWN, REFRESH));
  });

  it('stays as it is when nothing in the source changed', async () => {
    const book = list(OWN);
    expect(await after(book, type({ E3: 'x' }))).toBe('untouched');
    expect(await after(book, type({ A1: '5' }, 1))).toBe('untouched');
    // Another formula with the same result, and another look.
    expect(await after(book, type({ C2: '=B2+B2' }))).toBe('untouched');
    expect(
      await after(book, ({ state, tab }) =>
        state.pushEntry(tab, {
          label: 'x',
          ops: [{ type: 'styles', changes: [{ row: 1, col: 1, before: null, after: { bold: true } }] }],
        }),
      ),
    ).toBe('untouched');
  });

  it('is found on a worksheet of any case, and with a namespace before its elements', async () => {
    const own = source('ref="A1:C4" sheet="DATA"');
    expect(await after(list(own), type({ B2: '9' }))).toBe(cache(own, REFRESH));
    const prefixed = cache(OWN).replace(/<(\/?)(?=[a-z])/g, '<$1x:');
    expect(await after(list('', {}, { [CACHE]: prefixed }), type({ B2: '9' }))).toBe(
      prefixed.replace('"rId1">', `"rId1"${REFRESH}>`),
    );
  });

  it('goes with the cells, and is refreshed only when it has other ones', async () => {
    const to = (ref: string, sheet = 'Data', refresh = REFRESH): string =>
      cache(source(`ref="${ref}" sheet="${sheet}"`), refresh);
    const book = list(OWN);
    expect(await after(book, ({ state, tab }) => state.insertRows(tab, 0, 2))).toBe(to('A3:C6', 'Data', ''));
    expect(await after(book, ({ state, tab, doc }) => state.renameSheet(tab, doc.sheets[0].id, 'Raw'))).toBe(
      to('A1:C4', 'Raw', ''),
    );
    expect(await after(book, ({ state, tab }) => state.deleteRows(tab, 2, 1))).toBe(to('A1:C3'));
    expect(await after(book, ({ state, tab }) => state.deleteCols(tab, 0, 1))).toBe(to('A1:B4'));
    expect(await after(book, ({ state, tab }) => state.moveAxis(tab, 'row', 1, 1, 3))).toBe(to('A1:C4'));
  });

  it('is not refreshed when that would fail: a column without a name, no rows, or no source', async () => {
    const book = list(OWN);
    expect(await after(book, type({ B1: '', B2: '9' }))).toBe('untouched');
    expect(await after(book, ({ state, tab }) => state.insertCols(tab, 1, 1))).toBe(
      cache(source('ref="A1:D4" sheet="Data"')),
    );
    expect(await after(book, ({ state, tab }) => state.deleteRows(tab, 1, 3))).toBe(
      cache(source('ref="A1:C1" sheet="Data"')),
    );
    const gone = await after(book, (open) => {
      open.state.deleteCols(open.tab, 0, 3);
      open.type({ A2: 'x' });
    });
    expect(gone).toBe('untouched');
    expect(
      await after(book, (open) => {
        open.state.deleteSheet(open.tab, open.doc.sheets[0].id);
        open.type({ A1: '7' });
      }),
    ).toBe('untouched');
  });

  it('is not refreshed when it is in another file', async () => {
    const elsewhere = source('ref="A1:C4" sheet="Data" r:id="rId2"');
    expect(await after(list(elsewhere), type({ B2: '9' }))).toBe('untouched');
    expect(await after(list(elsewhere), ({ state, tab }) => state.insertRows(tab, 2, 1))).toBe('untouched');
    expect(await after(list(''), type({ B2: '9' }))).toBe('untouched');
  });
});

describe('a pivot table over several ranges', () => {
  it('follows each, and is refreshed when one changed', async () => {
    const sources = (first: string): string =>
      `<consolidation><rangeSets count="2"><rangeSet ref="${first}" sheet="Data"/><rangeSet ref="A1:B2" sheet="Other"/></rangeSets></consolidation>`;
    const book = list(sources('A1:C4'));
    expect(await after(book, ({ state, tab }) => state.insertRows(tab, 0, 1))).toBe(cache(sources('A2:C5')));
    const wide = list(sources('A1:C4'), {
      sheets: [
        list('').sheets[0],
        {
          name: 'Other',
          xml: `<sheetData>${row(text('p'), text('q')) + row(number(1), number(2))}</sheetData>`,
        },
      ],
    });
    expect(await after(wide, type({ A2: '5' }, 1))).toBe(cache(sources('A1:C4'), REFRESH));
  });
});

describe('a pivot table whose source has a name', () => {
  const NAMED = source('name="Sales"');
  const TABLE =
    '<table id="1" name="Sales" displayName="Sales" ref="A1:C4"><tableColumns count="3"><tableColumn id="1" name="Name"/><tableColumn id="2" name="Count"/><tableColumn id="3" name="Twice"/></tableColumns></table>';
  const withTable = (own = NAMED): TestBook => {
    const book = list(own, {}, { 'xl/tables/table1.xml': TABLE });
    const [data, other] = book.sheets;
    return {
      ...book,
      sheets: [
        {
          ...data,
          xml: `${data.xml}<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
          rels: [['rId1', 'table', '../tables/table1.xml']],
        },
        other,
      ],
    };
  };

  it('is refreshed when the table has another value, or other rows', async () => {
    const refreshed = cache(NAMED, REFRESH);
    expect(await after(withTable(), type({ B2: '9' }))).toBe(refreshed);
    expect(await after(withTable(), type({ E3: 'x' }))).toBe('untouched');
    expect(await after(withTable(), ({ state, tab }) => state.insertRows(tab, 0, 1))).toBe('untouched');
    expect(await after(withTable(), ({ state, tab }) => state.insertRows(tab, 2, 1))).toBe(refreshed);
  });

  it('is found by the columns of a table', async () => {
    const own = source('name="Sales[[Name]:[Count]]"');
    expect(await after(withTable(own), type({ B2: '9' }))).toBe(cache(own, REFRESH));
    expect(await after(withTable(own), type({ E1: '9' }))).toBe('untouched');
    expect(await after(withTable(source('name="Sales[Gone]"')), type({ B2: '9' }))).toBe('untouched');
  });

  it('is found through a name of the workbook', async () => {
    const names = (formula: string): Partial<TestBook> => ({
      after: `<definedNames><definedName name="Sales">${formula}</definedName></definedNames>`,
    });
    const refreshed = cache(NAMED, REFRESH);
    const plain = list(NAMED, names('Data!$A$1:$C$4'));
    expect(await after(plain, type({ B2: '9' }))).toBe(refreshed);
    expect(await after(plain, type({ E3: 'x' }))).toBe('untouched');
    // One that is worked out may take any cell into it.
    const computed = list(NAMED, names('OFFSET(Data!$A$1,0,0,4,3)'));
    expect(await after(computed, type({ B2: '9' }))).toBe(refreshed);
    expect(await after(list(NAMED, names('Data!#REF!')), type({ B2: '9' }))).toBe('untouched');
    expect(await after(list(NAMED), type({ B2: '9' }))).toBe('untouched');
  });
});
