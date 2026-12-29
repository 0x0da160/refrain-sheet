// SPDX-License-Identifier: MIT
/** What the pivot tables of a file show, found by `GETPIVOTDATA`. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine } from '../../../../src/core/csv/engine';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import { RsfDocument } from '../../../../src/core/rsf/document';
import {
  opened,
  type ReadBook,
  readBook,
  rowsXml,
  SHEET_NS,
  type TestBook,
  writtenAnew,
} from '../../../support/xlsx-files';

const cells = (rows: ReadonlyArray<ReadonlyArray<string | number>>): string =>
  rowsXml(
    rows.map((row) =>
      row.map((value) =>
        typeof value === 'number' ? `<c><v>${value}</v></c>` : `<c t="str"><v>${value}</v></c>`,
      ),
    ),
  );

const items = (...list: string[]): string =>
  `<items>${list.map((attrs) => `<item ${attrs}/>`).join('')}</items>`;

/**
 * The regions with their items below them and their subtotals above, West
 * folded, a count beside the sum; and months across with a day below the total.
 */
const OUTLINE = cells([
  ['Row Labels', 'Sum of Sales', 'Orders'],
  ['East', 30, 2],
  ['pen', 10, 1],
  ['Ink', 20, 1],
  ['West', 5, 1],
  ['Grand Total', 35, 3],
]);
const OUTLINE_PIVOT =
  '<location ref="A1:C6" firstHeaderRow="0" firstDataRow="1" firstDataCol="1"/>' +
  `<pivotFields><pivotField axis="axisRow">${items('x="1"', 'x="0" sd="0"', 't="default"')}</pivotField>` +
  `<pivotField axis="axisRow" name="Item">${items('x="0"', 'x="1" n="Ink"', 't="default"')}</pivotField>` +
  '<pivotField dataField="1"/><pivotField/><pivotField/></pivotFields>' +
  '<rowFields><field x="0"/><field x="1"/></rowFields>' +
  '<rowItems><i><x/></i><i r="1"><x/></i><i r="1"><x v="1"/></i><i><x v="1"/></i><i t="grand"><x/></i></rowItems>' +
  '<colFields><field x="-2"/></colFields><colItems><i><x/></i><i i="1"><x v="1"/></i></colItems>' +
  '<dataFields><dataField name="Sum of Sales" fld="2"/><dataField name="Orders" fld="2" subtotal="count"/></dataFields>';

const TABULAR = cells([
  ['Sum of Sales', '', 'Date', '', ''],
  ['Region', 'Day', 'Jan', 'Feb', 'Grand Total'],
  ['East', 45292, 1, 2, 3],
  ['', 45293, 4, 5, 9],
  ['East Total', '', 5, 7, 12],
]);
const TABULAR_PIVOT =
  '<location ref="A1:E5" firstHeaderRow="1" firstDataRow="2" firstDataCol="2"/>' +
  `<pivotFields><pivotField axis="axisRow" outline="0">${items('x="1"', 't="default"')}</pivotField>` +
  `<pivotField/><pivotField dataField="1"/><pivotField axis="axisRow" outline="0">${items('x="0"', 'x="1"', 't="default"')}</pivotField>` +
  `<pivotField axis="axisCol">${items('x="1"', 'x="2"', 't="default"')}</pivotField></pivotFields>` +
  '<rowFields><field x="0"/><field x="3"/></rowFields>' +
  '<rowItems><i><x/><x/></i><i r="1"><x v="1"/></i><i t="default"><x/></i></rowItems>' +
  '<colFields><field x="4"/></colFields><colItems><i><x/></i><i><x v="1"/></i><i t="grand"><x/></i></colItems>' +
  '<dataFields><dataField name="Sum of Sales" fld="2"/></dataFields>';

const CACHE =
  '<cacheFields><cacheField name="Region"><sharedItems><s v="West"/><s v="East"/></sharedItems></cacheField>' +
  '<cacheField name="Article"><sharedItems><s v="pen"/><s v="ink"/></sharedItems></cacheField>' +
  '<cacheField name="Sales"><sharedItems/></cacheField>' +
  '<cacheField name="Day"><sharedItems><d v="2024-01-01T00:00:00"/><d v="2024-01-02T00:00:00"/></sharedItems></cacheField>' +
  '<cacheField name="Date"><sharedItems/><fieldGroup base="4"><rangePr groupBy="months"/>' +
  '<groupItems><s v="&lt;1/1/2024"/><s v="Jan"/><s v="Feb"/></groupItems></fieldGroup></cacheField></cacheFields>';

/** A worksheet with `formulas`, each with the result the file stores, and one for each pivot table. */
function bookOf(formulas: ReadonlyArray<readonly [formula: string, stored: string]>): TestBook {
  const own = formulas.map(([formula, stored]) => {
    const text = formula.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const isError = stored.startsWith('#');
    return [`<c${isError ? ' t="e"' : ''}><f>${text}</f><v>${stored}</v></c>`];
  });
  const pivot = (n: number): Array<[string, string, string]> => [
    ['rId1', 'pivotTable', `../pivotTables/pivotTable${n}.xml`],
  ];
  const table = (inside: string): string =>
    `<pivotTableDefinition xmlns="${SHEET_NS}" name="P" cacheId="1">${inside}</pivotTableDefinition>`;
  const rels =
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition" ' +
    'Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>';
  return {
    sheets: [
      { name: 'Report', xml: rowsXml(own) },
      { name: 'Outline', xml: OUTLINE, rels: pivot(1) },
      { name: 'Tabular', xml: TABULAR, rels: pivot(2) },
    ],
    parts: {
      'xl/pivotTables/pivotTable1.xml': table(OUTLINE_PIVOT),
      'xl/pivotTables/pivotTable2.xml': table(TABULAR_PIVOT),
      'xl/pivotTables/_rels/pivotTable1.xml.rels': rels,
      'xl/pivotTables/_rels/pivotTable2.xml.rels': rels,
      'xl/pivotCache/pivotCacheDefinition1.xml': `<pivotCacheDefinition xmlns="${SHEET_NS}">${CACHE}</pivotCacheDefinition>`,
    },
  };
}

const FORMULAS = [
  ['GETPIVOTDATA("Sales",Outline!$A$1)', '35'],
  ['GETPIVOTDATA("Orders",Outline!$A$1)', '3'],
  ['GETPIVOTDATA("Sum of Sales",Outline!$A$1,"Region","East")', '30'],
  ['GETPIVOTDATA("Orders",Outline!$A$1,"Region","West")', '1'],
  ['GETPIVOTDATA("Sales",Outline!$B$3,"Region","East","Item","ink")', '20'],
  ['GETPIVOTDATA("Sales",Outline!$A$1,"Region","East","Article","pen")', '10'],
  ['GETPIVOTDATA("Sales",Outline!$A$1,"Region","West","Item","pen")', '#REF!'],
  ['GETPIVOTDATA("Sales",Outline!$A$1,"Region")', '#REF!'],
  ['GETPIVOTDATA("Sales",Outline!$E$1)', '#REF!'],
  ['GETPIVOTDATA("Sales",Tabular!$A$1,"Region","East","Day",DATE(2024,1,2),"Date",2)', '5'],
  ['GETPIVOTDATA("Sales",Tabular!$A$1,"Region","East","Day","2024-01-01")', '3'],
  ['GETPIVOTDATA("Sales",Tabular!$A$1,"Region","East","Date","Jan")', '5'],
  ['GETPIVOTDATA("Sales",Tabular!$A$1,"Region","East")', '12'],
  ['GETPIVOTDATA("Sales",Tabular!$A$1)', '#REF!'],
  ['SUM(GETPIVOTDATA("Sales",Tabular!$A$1,"Region","East","Date",{1,2}))', '12'],
  ['GETPIVOTDATA(1/0,Tabular!$A$1)', '#DIV/0!'],
  ['GETPIVOTDATA("Sales",Tabular!$A$1,"Region",1/0)', '#DIV/0!'],
] as const;

const results = (doc: RsfDocument): string[] =>
  FORMULAS.map((_formula, row) => doc.getSheetDisplayValue(doc.sheets[0].id, row, 0));

describe('the pivot tables of a file', () => {
  beforeAll(() => initCsvEngine());
  const wanted = FORMULAS.map(([, stored]) => stored);
  const read = (): Promise<ReadBook> => readBook(bookOf(FORMULAS));

  it('are what formulas take values from', async () => {
    const { doc, first, losses } = await read();
    expect(results(doc)).toEqual(wanted);
    expect(first.getValue(0, 0)).toBe('=GETPIVOTDATA("Sales",Outline!$A$1)');
    expect(losses.filter((loss) => loss.startsWith('formula'))).toEqual([]);
  });

  it('still are after rows are put above them, and in a .rsf file', async () => {
    const { doc } = await read();
    const [, outline] = doc.sheets;
    outline.insertRows(0, [[], []]);
    doc.recalculate();
    doc.setCell(0, 0, '=GETPIVOTDATA("Sales",Outline!A3)');
    const loaded = RsfDocument.fromBytes(doc.toBytes(), 'a.rsf');
    expect(loaded.ok && loaded.doc.getSheetDisplayValue(loaded.doc.sheets[0].id, 0, 0)).toBe('35');
  });

  it('are plain cells in a new file, so its formulas are their results', async () => {
    const { doc } = await read();
    const made = await writtenAnew(doc);
    expect(made.losses.find(({ kind }) => kind === 'formula')?.count).toBe(FORMULAS.length);
    const { first } = opened(await importXlsx(made.bytes, 'a'));
    expect([first.getValue(0, 0), first.getValue(6, 0)]).toEqual(['35', '=#REF!']);
  });

  it('are left out when what they say of themselves cannot be read', async () => {
    const book = bookOf(FORMULAS.slice(0, 1));
    delete book.parts!['xl/pivotCache/pivotCacheDefinition1.xml'];
    const { doc } = await readBook(book);
    expect(doc.sheets.map(({ pivotBlocks }) => pivotBlocks)).toEqual([[], [], []]);
  });
});
