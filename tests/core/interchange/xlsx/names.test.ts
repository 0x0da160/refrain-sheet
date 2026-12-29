// SPDX-License-Identifier: MIT
/** The defined names of an `.xlsx` file: read, and written to a new one. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { exportWorkbook, type XlsxExport } from '../../../../src/core/interchange/xlsx/export';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { WorkbookName } from '../../../../src/core/workbook/names';
import { partsOf } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  importBothWays,
  opened,
  type ReadBook,
  readBook,
  rowsXml,
} from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const n = (value: number): string => `<c><v>${value}</v></c>`;
const f = (text: string, value: number | string): string =>
  `<c${typeof value === 'number' ? '' : ' t="e"'}><f>${text}</f><v>${value}</v></c>`;

/** Each name as `name [worksheet] =formula`, with what else it has. */
const told = ({ doc }: Pick<ReadBook, 'doc'>): string[] =>
  doc.names.list.map(({ name, sheetId, formula, comment, hidden }) =>
    [
      name,
      sheetId === null ? '' : ` [${doc.sheetById(sheetId)?.name}]`,
      ` ${formula}`,
      comment === undefined ? '' : ` "${comment}"`,
      hidden ? ' hidden' : '',
    ].join(''),
  );

describe('the defined names of a file', () => {
  /** What becomes of `<definedName>` elements, and of cells that use them. */
  const read = (names: string, ...cells: string[]): Promise<ReadBook> =>
    readBook({
      sheets: [
        { name: 'Data', xml: rowsXml([[n(1), n(10), ...cells], [n(2)], [n(3)]]) },
        { name: "Bob's", xml: rowsXml([[n(7), f('Own', 7), f('Total', 6)]]) },
      ],
      after: `<definedNames>${names}</definedNames>`,
    });
  const own = (name: string, text: string, attrs = ''): string =>
    `<definedName name="${name}"${attrs}>${text}</definedName>`;

  it('are kept with what they stand for, their worksheet, their comment and whether they are hidden', async () => {
    const book = await read(
      own('_xlnm.Print_Area', 'Data!$A$1:$B$2', ' localSheetId="0"') +
        own('Total', 'SUM(Amounts)', ' comment="All of them&#10;together"') +
        own('Amounts', 'Data!$A$1:$A$3') +
        own('Own', "'Bob''s'!$A$1", ' localSheetId="1" hidden="1"') +
        own('Both', 'Data!$A$1:$A$2,Data!$B$1') +
        own('Rate', '0.5') +
        own('Greeting', '"a, b"') +
        own('Left', '!XFD1') +
        own('Kinds', '{1,2;3,4}'),
      f('Total*Rate', 3),
      f('SUM(Both)', 13),
      f('SUM(Kinds)', 10),
      f('Left', 10),
    );
    expect(told(book)).toEqual([
      'Total =SUM(Amounts) "All of them\ntogether"',
      'Amounts =Data!$A$1:$A$3',
      "Own [Bob's] ='Bob''s'!$A$1 hidden",
      'Both =Data!$A$1:$A$2,Data!$B$1',
      'Rate =0.5',
      'Greeting ="a, b"',
      'Left =XFD1',
      'Kinds ={1,2;3,4}',
    ]);
    expect(['C1', 'D1', 'E1', 'F1'].map(book.input)).toEqual([
      '=Total*Rate',
      '=SUM(Both)',
      '=SUM(Kinds)',
      '=Left',
    ]);
    expect(book.doc.sheets[1].getValue(0, 1)).toBe('=Own');
    expect(book.losses).toEqual([]);
  });

  it('are left out, and told of, where the app has nothing for them', async () => {
    const book = await read(
      own('Elsewhere', '[1]Data!$A$1') +
        own('Macro', '#N/A', ' function="1" vbProcedure="1"') +
        own('Rate', '2') +
        own('rate', '3') +
        own('Gone', '#REF!'),
      f('Elsewhere', 5),
      f('Rate+1', 3),
    );
    expect(told(book)).toEqual(['Rate =2', 'Gone =#REF!']);
    expect(['C1', 'D1'].map(book.input)).toEqual(['5', '=Rate+1']);
    expect(book.losses.filter((loss) => loss.startsWith('definedName'))).toEqual(['definedName: 3']);
  });

  it('give one value where a formula is not marked as an array formula', async () => {
    const book = await read(
      own('Amounts', 'Data!$A$1:$A$3') + own('Total', 'SUM(Amounts)') + own('Own', "'Bob''s'!A1"),
      f('Amounts*2', 2),
      f('SUM(Amounts*1)', 1),
    );
    expect(['C1', 'D1'].map(book.input)).toEqual(['=@Amounts*2', '=SUM(@Amounts*1)']);
    expect(['C1', 'D1'].map(book.shown)).toEqual(['2', '1']);
    expect(book.losses).toEqual([]);
  });
});

describe('defined names in a new file', () => {
  const NAMES: ReadonlyArray<Omit<WorkbookName, 'sheetId'> & { on?: number }> = [
    { name: 'Amounts', formula: '=Data!$A$1:$A$3', comment: 'a < "b"' },
    { name: 'Above', formula: '=A1048576' },
    { name: 'Own', formula: "='Bob''s'!$A$1", on: 1, hidden: true },
    { name: 'Twice', formula: '=LAMBDA(x,x*2)' },
    { name: 'Newest', formula: '=UNIQUE(Amounts)' },
    { name: 'Picture', formula: '=PICTURE("a")' },
    { name: 'OfIt', formula: '=Picture' },
  ];
  const make = (): RsfDocument => {
    const doc = RsfDocument.fromValues(
      'Book.rsf',
      ',',
      [
        ['1', '=SUM(Amounts)', '=OfIt'],
        ['2', '=Above', ''],
        ['3', '=Twice(A3)', ''],
      ],
      3,
      'Data',
    );
    doc.insertSheetAt(1, doc.createWorksheetFromValues("Bob's", [['5', '=Own+1']], 2));
    doc.setNames(
      NAMES.map(({ on, ...name }) => ({ ...name, sheetId: on === undefined ? null : doc.sheets[on].id })),
    );
    return doc;
  };
  const write = async (doc: RsfDocument): Promise<XlsxExport> =>
    (await exportBothWays(() =>
      exportWorkbook(doc, {
        font: 'BIZ UDGothic',
        values: false,
        look: () => ({
          wrap: false,
          gridlines: true,
          zeros: true,
          zoom: 100,
          font: null,
          colWidths: [],
          freeze: { rows: 0, cols: 0 },
        }),
      }),
    ))!;

  it('are written, and formulas use them', async () => {
    const { bytes, losses } = await write(make());
    const parts = partsOf(bytes);
    expect(parts['xl/workbook.xml']).toContain(
      '<definedNames><definedName name="Amounts" comment="a &lt; &quot;b&quot;">\'Data\'!$A$1:$A$3</definedName>' +
        '<definedName name="Above">!A1048576</definedName>' +
        `<definedName name="Own" localSheetId="1" hidden="1">'Bob''s'!$A$1</definedName>` +
        '<definedName name="Twice">_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2)</definedName>' +
        '<definedName name="Newest">_xlfn.UNIQUE(Amounts)</definedName></definedNames>',
    );
    const formulas = [...parts['xl/worksheets/sheet1.xml'].matchAll(/<f[^>]*>([^<]*)<\/f>/g)].map(
      ([, own]) => own,
    );
    expect(formulas).toEqual(['SUM(Amounts)', 'Above', 'Twice(A3)']);
    expect(losses.map(({ kind, count }) => `${kind}: ${count}`)).toEqual(['formula: 1', 'definedName: 2']);

    const back = opened(await importBothWays(bytes));
    expect(told(back)).toEqual([
      'Amounts =Data!$A$1:$A$3 "a < "b""',
      'Above =A1048576',
      "Own [Bob's] ='Bob''s'!$A$1 hidden",
      'Twice =LAMBDA(x,x*2)',
      'Newest =UNIQUE(Amounts)',
    ]);
    expect(['B1', 'B2', 'B3'].map(back.shown)).toEqual(['6', '6', '6']);
    expect(back.doc.sheets[1].getValue(0, 1)).toBe('=Own+1');
    expect(back.losses).toEqual([]);
  });

  it('go by the names the worksheets have in the file', async () => {
    const doc = make();
    const longName = 'A worksheet whose name is longer than a file has';
    doc.renameSheet(doc.sheets[0].id, longName);
    doc.setNames([{ name: 'Amounts', formula: `='${longName}'!$A$1:$A$3`, sheetId: null }]);
    const back = opened(await importBothWays((await write(doc)).bytes));
    expect(told(back)).toEqual([`Amounts ='${back.first.name}'!$A$1:$A$3`]);
    expect(back.shown('B1')).toBe('6');
  });
});
