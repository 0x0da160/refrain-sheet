// SPDX-License-Identifier: MIT
/**
 * Conditional formats changed in the app and saved back into an `.xlsx` file
 * that has some of them in the settings of later versions too. The ones in
 * the worksheet's own list are in `features.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { CellConditionalFormat } from '../../../../../src/core/workbook/conditional/rule';
import { everyRule } from '../../../../support/conditional-rules';
import { OpenXlsx, type SavedXlsx } from '../../../../support/xlsx-edits';
import { rowsXml, TYPES, typesXml, xlsxFile } from '../../../../support/xlsx-files';

const X14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"';
const XM = 'xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
const LIST = '{78C0D931-6437-407d-A8EE-F0AAD7539E65}';
const TIE = '{B025F937-C7B1-47D3-B67F-A62EFF666E3E}';

const values = rowsXml(
  Array.from({ length: 8 }, (_, r) => Array.from({ length: 5 }, (_, c) => `<c><v>${r * 5 + c}</v></c>`)),
);
const styles =
  '<cellXfs><xf/></cellXfs><dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font></dxf></dxfs>';

const block = (sqref: string, rules: string): string =>
  `<conditionalFormatting sqref="${sqref}">${rules}</conditionalFormatting>`;
const later = (sqref: string, rules: string): string =>
  `<x14:conditionalFormatting ${XM}>${rules}<xm:sqref>${sqref}</xm:sqref></x14:conditionalFormatting>`;
const settings = (blocks: string, others = ''): string =>
  `<extLst>${others}<ext uri="${LIST}" ${X14}><x14:conditionalFormattings>${blocks}</x14:conditionalFormattings></ext></extLst>`;
const OTHERS = '<ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:q="urn:q"><q:own>1</q:own></ext>';

/** A bar that is in both lists. */
const bar = (id: string, priority: number): string =>
  `<cfRule type="dataBar" priority="${priority}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar>` +
  `<extLst><ext ${X14} uri="${TIE}"><x14:id>${id}</x14:id></ext></extLst></cfRule>`;
const barDetails = (id: string): string =>
  `<x14:cfRule type="dataBar" id="${id}"><x14:dataBar minLength="0" maxLength="100"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/><x14:negativeFillColor rgb="FFFF0000"/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule>`;
const over = (priority: number, formula: string, id: string): string =>
  `<x14:cfRule type="cellIs" priority="${priority}" operator="greaterThan" id="${id}"><xm:f>${formula}</xm:f><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>`;
const twice = (priority: number): string =>
  `<cfRule type="duplicateValues" dxfId="0" priority="${priority}"/>`;

const open = async (after: string): Promise<OpenXlsx> =>
  OpenXlsx.open(
    await xlsxFile({
      sheets: [
        { name: 'S', xml: values + after },
        { name: 'Other one', xml: rowsXml([['<c><v>1</v></c>'], ['<c><v>2</v></c>']]) },
      ],
      styles,
      parts: { [TYPES]: typesXml(2) },
    }),
  );

async function saved(book: OpenXlsx): Promise<SavedXlsx> {
  expect(await book.losses()).toEqual([]);
  return book.save();
}

const beside = (file: SavedXlsx): string => /<\/sheetData>(.*)<\/worksheet>/s.exec(file.sheet())![1];

const rules = ({ doc }: OpenXlsx): readonly CellConditionalFormat[] => doc.activeSheet.conditionalFormats;
const kinds = (book: OpenXlsx): string[] => rules(book).map(({ rule }) => rule.kind);
const remove = (book: OpenXlsx, kind: string): void => {
  const own = rules(book).find(({ rule }) => rule.kind === kind)!;
  expect(book.state.removeConditionalFormat(book.tab, own)).toBe(true);
};

async function sameAgain(book: OpenXlsx, file: SavedXlsx): Promise<void> {
  const { first, losses } = await file.back();
  expect(first.conditionalFormats).toEqual(rules(book));
  expect(losses).toEqual([]);
}

const FILE =
  block('A1:A5', bar('{A}', 2) + twice(4)) +
  settings(later('A1:A5', barDetails('{A}')) + later('B1:B5', over(1, "'Other one'!$A$1", '{B}')), OTHERS);

describe('rules in the list of later versions', () => {
  it('stay as they are while another one is added or goes', async () => {
    const book = await open(FILE);
    expect(kinds(book)).toEqual(['repeat', 'dataBar', 'compare']);
    remove(book, 'repeat');
    expect(beside(await saved(book))).toBe(FILE.replace(twice(4), ''));
    const bold = { textColor: '#00ff00' };
    book.state.setConditionalFormat(book.tab, {
      ...{ top: 0, left: 2, bottom: 4, right: 2 },
      rule: { kind: 'formula', formula: "=C1='Other one'!$A$1", style: bold },
    });
    const file = await saved(book);
    // The new one counts first, so the others get other numbers.
    expect(beside(file)).toBe(
      block('A1:A5', bar('{A}', 3)) +
        settings(
          later('A1:A5', barDetails('{A}')) +
            later('B1:B5', over(2, "'Other one'!$A$1", '{B}')) +
            `<x14:conditionalFormatting ${X14} ${XM}><x14:cfRule type="expression" priority="1" id="{5EF7A1E5-0000-4000-8000-000000000001}"><xm:f>C1='Other one'!$A$1</xm:f><x14:dxf><font><color rgb="FF00FF00"/></font></x14:dxf></x14:cfRule><xm:sqref>C1:C5</xm:sqref></x14:conditionalFormatting>`,
          OTHERS,
        ),
    );
    await sameAgain(book, file);
  });

  it('go with what the first list has of them, and take their list with them', async () => {
    const book = await open(FILE);
    remove(book, 'dataBar');
    expect(beside(await saved(book))).toBe(
      block('A1:A5', twice(4)) + settings(later('B1:B5', over(1, "'Other one'!$A$1", '{B}')), OTHERS),
    );
    remove(book, 'compare');
    expect(beside(await saved(book))).toBe(block('A1:A5', twice(4)) + `<extLst>${OTHERS}</extLst>`);
  });

  it('trade their numbers with rules of the first list', async () => {
    const book = await open(FILE);
    const { state, tab } = book;
    expect(state.moveConditionalFormat(tab, rules(book)[0], 1)).toBe(true);
    expect(state.moveConditionalFormat(tab, rules(book)[1], 1)).toBe(true);
    expect(kinds(book)).toEqual(['dataBar', 'compare', 'repeat']);
    const file = await saved(book);
    expect(beside(file)).toBe(
      block('A1:A5', bar('{A}', 4) + twice(1)) +
        settings(
          later('A1:A5', barDetails('{A}')) + later('B1:B5', over(2, "'Other one'!$A$1", '{B}')),
          OTHERS,
        ),
    );
    await sameAgain(book, file);
  });

  it('follow rows, columns and the names of worksheets', async () => {
    const book = await open(FILE);
    const { state, tab, doc } = book;
    state.insertRows(tab, 0, 2);
    state.insertCols(tab, 1, 1);
    expect(state.renameSheet(tab, doc.sheets[1].id, 'New')).toBe(true);
    const file = await saved(book);
    expect(beside(file)).toBe(
      FILE.replaceAll('A1:A5', 'A3:A7').replace('B1:B5', 'C3:C7').replace("'Other one'!$A$1", 'New!$A$1'),
    );
    await sameAgain(book, file);
    // The rule is still known to be the one in the file.
    remove(book, 'compare');
    expect(beside(await saved(book))).not.toContain('cellIs');
  });

  it('are made with everything around them in a file without any', async () => {
    const book = await open('');
    const { state, tab } = book;
    for (const cf of everyRule()) {
      expect(state.setConditionalFormat(tab, cf, null)).toBe(true);
    }
    const file = await saved(book);
    await sameAgain(book, file);
    // Known again one by one, whatever words they were written in.
    for (let left = everyRule().length; left > 0; left -= 7) {
      for (const cf of rules(book).filter((_, i) => i % 3 === 0)) {
        state.removeConditionalFormat(tab, cf);
      }
      await sameAgain(book, await saved(book));
    }
  });
});

describe('rules of a file whose elements have a prefix', () => {
  it('get it too, but not what has one of its own', async () => {
    const plain = await xlsxFile({
      sheets: [
        { name: 'S', xml: `${values}${block('A1:A5', twice(1))}` },
        { name: 'Other one', xml: values },
      ],
      styles,
      parts: { [TYPES]: typesXml(2) },
    });
    const { partsOf } = await import('../../../../support/xlsx-edits');
    const parts = partsOf(plain);
    const sheet = 'xl/worksheets/sheet1.xml';
    const prefixed = parts[sheet]
      .replace(/<(\/?)(?=[a-zA-Z])/g, '<$1p:')
      .replace('<p:worksheet xmlns=', '<p:worksheet xmlns:p=');
    const book = await OpenXlsx.open(await xlsxFile({ sheets: [], parts: { ...parts, [sheet]: prefixed } }));
    expect(kinds(book)).toEqual(['repeat']);
    book.state.setConditionalFormat(book.tab, {
      ...{ top: 0, left: 1, bottom: 4, right: 1 },
      rule: { kind: 'dataBar', min: { type: 'auto' }, max: { type: 'auto' }, color: '#638ec6' },
    });
    const file = await saved(book);
    const xml = file.sheet();
    expect(xml).toContain(
      '<p:conditionalFormatting sqref="B1:B5"><p:cfRule type="dataBar" priority="1"><p:dataBar>',
    );
    expect(xml).toMatch(/<p:extLst><p:ext [^>]*><x14:conditionalFormattings>/);
    await sameAgain(book, file);
  });
});
