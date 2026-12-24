// SPDX-License-Identifier: MIT
/** `LET`, `LAMBDA`, blocks of worksheets, `@`, `#` and defined names in the formulas of an `.xlsx` file. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { OpenXlsx, partsOf } from '../../../support/xlsx-edits';
import {
  importBothWays,
  opened,
  type ReadBook,
  rowsXml,
  type TestBook,
  xlsxFile,
} from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const n = (value: number): string => `<c><v>${value}</v></c>`;
const f = (text: string, value: number | string, attrs = ''): string =>
  `<c${typeof value === 'number' ? '' : ' t="e"'}><f${attrs}>${text}</f><v>${value}</v></c>`;
const readBook = async (book: TestBook): Promise<ReadBook> =>
  opened(await importBothWays(await xlsxFile(book)));

describe('formulas with names of their own', () => {
  const FORMULAS: ReadonlyArray<[stored: string, input: string, value: number]> = [
    ['_xlfn.LET(_xlpm.x,A1+1,_xlpm.x*10)', '=LET(x,A1+1,x*10)', 20],
    ['_xlfn.LAMBDA(_xlpm.a,_xlop.b,_xlpm.a*2)(A2)', '=LAMBDA(a,[b],a*2)(A2)', 4],
    ['SUM(_xlfn.BYROW(A1:B3,_xleta.SUM))', '=SUM(BYROW(A1:B3,SUM))', 12],
    ["SUM('One:Three'!A1)", '=SUM(One:Three!A1)', 111],
    ['SUM(A1:B2 A2:B3)', '=SUM(A1:B2 A2:B3)', 4],
    ['SUM(OFFSET(A1,1,0,2))', '=SUM(OFFSET(A1,1,0,2))', 5],
  ];
  const withFormula = (stored: string, value: number): TestBook => ({
    sheets: [
      {
        name: 'One',
        xml: rowsXml([
          [n(1), n(2)],
          [n(2), n(2)],
          [n(3), n(2)],
          ['', '', '', f(stored, value)],
        ]),
      },
      { name: 'Two', xml: rowsXml([[n(10)]]) },
      { name: 'Three', xml: rowsXml([[n(100)]]) },
    ],
  });

  it.each(FORMULAS)('reads %s as %s', async (stored, input, value) => {
    const read = await readBook(withFormula(stored, value));
    expect([read.input('D4'), read.shown('D4'), read.losses]).toEqual([input, String(value), []]);
  });

  it.each(FORMULAS)('writes %s for %s', async (stored, input, value) => {
    const open = await OpenXlsx.open(await xlsxFile(withFormula('A1', 1)));
    const saved = await open.type({ D4: input }).save();
    expect(saved.cells().replace(' t="array" ref="D4"', '')).toContain(`<f>${stored}</f><v>${value}</v>`);
  });

  it('keeps a block of worksheets when one of its ends is renamed', async () => {
    const open = await OpenXlsx.open(await xlsxFile(withFormula('SUM(One:Three!A1)+Two!A1', 121)));
    expect(open.doc.renameSheet(open.doc.sheets[2].id, 'Last one')).toBeTruthy();
    const saved = await open.save();
    expect(saved.cells()).toContain("<f>SUM('One:Last one'!A1)+Two!A1</f>");
    expect((await saved.back()).shown('D4')).toBe('121');
  });
});

describe('a formula that is no array formula of its file', () => {
  it('takes one value of what gives several', async () => {
    const read = await readBook({
      sheets: [
        {
          name: 'S',
          xml: rowsXml([
            [n(4), f('_xlfn.UNIQUE(A1:A3)', 4), f('INDEX(A1:A3,0)*2', 8)],
            [n(5), f('_xlfn.UNIQUE(A1:A3)', 4)],
            [n(6), f('A5:B9*2', '#VALUE!')],
          ]),
        },
      ],
    });
    expect(['B1', 'C1', 'B2', 'B3'].map(read.shown)).toEqual(['4', '8', '4', '#VALUE!']);
    expect(read.input('B1')).toBe('=@UNIQUE(A1:A3)');
    expect(read.input('B3')).toBe('=@A5:B9*2');
    expect(read.losses).toEqual([]);
  });
});

describe('defined names', () => {
  const names = (list: Record<string, string>): string =>
    `<definedNames>${Object.entries(list)
      .map(([name, text]) => `<definedName name="${name}">${text}</definedName>`)
      .join('')}</definedNames>`;

  it('move with the cell when they are relative, and can be functions and several ranges', async () => {
    const read = await readBook({
      sheets: [
        {
          name: 'S',
          xml: rowsXml([
            [n(1), n(10), f('Left+1', 11), f('SUM(Both)', 33)],
            [n(2), n(20), f('Left+1', 21), f('Twice(A2)', 4)],
          ]),
        },
      ],
      after: names({
        // As it reads in A1: the last column of all is the one to the left.
        Left: 'S!XFD1',
        Both: 'S!$A$1:$A$2,S!$B$1:$B$2',
        Twice: '_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2)',
      }),
    });
    expect(['C1', 'C2', 'D1', 'D2'].map(read.shown)).toEqual(['11', '21', '33', '4']);
    expect(['C1', 'C2'].map(read.input)).toEqual(['=S!B1+1', '=S!B2+1']);
    expect(read.losses.filter((loss) => loss.startsWith('formula'))).toEqual([]);
  });
});

describe('worksheets in another encoding', () => {
  it('are read, and saved as UTF-8', async () => {
    const sheets = [{ name: 'S', xml: rowsXml([[n(1), '<c t="inlineStr"><is><t>é</t></is></c>']]) }];
    const text = partsOf(await xlsxFile({ sheets }))['xl/worksheets/sheet1.xml'];
    const latin = new Uint8Array(
      [...`<?xml version="1.0" encoding="ISO-8859-1"?>${text.replace(/^<\?xml[^>]*>/, '')}`].map((c) =>
        c.charCodeAt(0),
      ),
    );
    const file = await xlsxFile({ sheets, parts: { 'xl/worksheets/sheet1.xml': latin } });
    expect(opened(await importBothWays(file)).shown('B1')).toBe('é');
    const saved = await (await OpenXlsx.open(file)).type({ A1: '2' }).save();
    expect(saved.sheet()).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect((await saved.back()).shown('B1')).toBe('é');
    expect((await saved.back()).shown('A1')).toBe('2');
  });
});
