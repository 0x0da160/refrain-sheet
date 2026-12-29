// SPDX-License-Identifier: MIT
/** What only the `.xlsx` file itself keeps is found when it is opened, to be told when it becomes another file. */
import { describe, expect, it } from 'vitest';
import type { XlsxImportResult } from '../../../../src/core/interchange/xlsx/import';
import { importBothWays, relsXml, rowsXml, type TestBook, xlsxFile } from '../../../support/xlsx-files';

const CELL = rowsXml([['<c><v>1</v></c>']]);

async function read(book: Partial<TestBook>): Promise<Extract<XlsxImportResult, { ok: true }>> {
  const result = await importBothWays(await xlsxFile({ sheets: [{ name: 'S', xml: CELL }], ...book }));
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result;
}
const fileOnly = async (book: Partial<TestBook>) => {
  const { fileOnly, losses } = await read(book);
  expect(losses).toEqual([]);
  return fileOnly.map(({ kind, count, sheet, cell }) => [kind, count, sheet, cell]);
};

describe('what only the file keeps', () => {
  it('is nothing in a plain file', async () => {
    const styles =
      '<cellXfs count="1"><xf xfId="0"/></cellXfs><cellStyles><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>';
    expect(await fileOnly({ styles })).toEqual([]);
  });

  it('is the names of the cell styles that cells use', async () => {
    const styles =
      '<cellStyleXfs count="4"><xf/><xf/><xf/><xf/></cellStyleXfs>' +
      '<cellXfs count="3"><xf xfId="0"/><xf xfId="2"/><xf xfId="1"/></cellXfs>' +
      '<cellStyles><cellStyle name="Normal" xfId="0" builtinId="0"/><cellStyle name="Total" xfId="1" builtinId="25"/>' +
      '<cellStyle name="Mine" xfId="2"/><cellStyle name="Unused" xfId="3"/></cellStyles>';
    expect(await fileOnly({ styles })).toEqual([['styleName', 2, null, null]]);
  });

  it('is the properties that a person gave the document', async () => {
    const parts = {
      '_rels/.rels': relsXml([
        ['rId1', 'officeDocument', 'xl/workbook.xml'],
        ['rId2', 'metadata/core-properties', 'docProps/core.xml'],
        ['rId3', 'custom-properties', 'docProps/custom.xml'],
      ]),
      'docProps/core.xml':
        '<cp:coreProperties xmlns:cp="urn:c" xmlns:dc="urn:d"><dc:title>Plan</dc:title><dc:subject> </dc:subject>' +
        '<dc:creator>Ann</dc:creator><cp:keywords>a, b</cp:keywords></cp:coreProperties>',
      'docProps/custom.xml': '<Properties><property name="Department"><vt>Sales</vt></property></Properties>',
    };
    expect(await fileOnly({ parts })).toEqual([['property', 3, null, null]]);
  });

  it('is the replies to a comment, counted by what they answer', async () => {
    const said = (ref: string, id: string, parent = '') =>
      `<threadedComment ref="${ref}" personId="p" id="${id}"${parent}><text>x</text></threadedComment>`;
    const parts = {
      'xl/threadedComments/threadedComment1.xml': `<ThreadedComments>${said('B3', '1')}${said('B3', '2', ' parentId="1"')}${said('A2', '3')}</ThreadedComments>`,
    };
    const rels: [string, string, string][] = [
      ['rId3', 'threadedComment', '../threadedComments/threadedComment1.xml'],
    ];
    expect(await fileOnly({ sheets: [{ name: 'S', xml: CELL, rels }], parts })).toEqual([
      ['thread', 2, 'S', 'A2'],
    ]);
  });
});
