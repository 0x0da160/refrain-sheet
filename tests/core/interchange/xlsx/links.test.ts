// SPDX-License-Identifier: MIT
/** Links of cells in an `.xlsx` file: read, written into a new file, and saved back. */
import { describe, expect, it } from 'vitest';
import { linkOps } from '../../../../src/app/state/links';
import { exportWorkbook, type XlsxExport } from '../../../../src/core/interchange/xlsx/export';
import { parsePrintArea, printAreaToText } from '../../../../src/core/workbook/print-area';
import type { RsfDocument } from '../../../../src/core/rsf/document';
import {
  type LinkGoal,
  type SheetLinks,
  tidyLinks,
  withLinks,
  withoutLinks,
} from '../../../../src/core/workbook/sheet/links';
import { numbers, OpenXlsx, type SavedXlsx } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  importBothWays,
  opened,
  readBook,
  rowsXml,
  type TestBook,
  type TestSheet,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

const RELS = 'xl/worksheets/_rels/sheet1.xml.rels';
const PART = 'xl/worksheets/sheet1.xml';
const grid = (rows: number, cols: number): string =>
  rowsXml(
    Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => `<c><v>${r * cols + c + 1}</v></c>`),
    ),
  );
const list = (...links: string[]): string =>
  `<hyperlinks>${links.map((own) => `<hyperlink ${own}/>`).join('')}</hyperlinks>`;
const web = (id: string, target: string): NonNullable<TestSheet['rels']>[number] => [
  id,
  'hyperlink',
  target,
  true,
];
/** Two worksheets, the first with links. */
const book = (links: string, rels: TestSheet['rels'] = [], more: Partial<TestBook> = {}): TestBook => ({
  sheets: [
    { name: 'S', xml: grid(5, 4) + links, rels },
    { name: '明細 1', xml: grid(6, 3) },
  ],
  ...more,
});

/** `A1:A1=#S!B2 (a note)`: the links of a worksheet as text. */
const text = (links: SheetLinks): string[] =>
  links.map(
    (link) =>
      `${printAreaToText(link).replace(/^(\w+):\1$/, '$1')}=${link.target}${link.tip ? ` (${link.tip})` : ''}`,
  );

const open = async (made: TestBook): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ ...made, parts: { [TYPES]: typesXml(made.sheets.length), ...made.parts } }));
const change = ({ state, tab, doc }: OpenXlsx, after: SheetLinks): boolean =>
  state.pushEntry(tab, { label: 'links', ops: linkOps(doc.activeSheet, after) });
const range = (cells: string) => {
  const { top, left, bottom, right } = parsePrintArea(cells)!;
  return { top, left, bottom, right };
};
const set = (file: OpenXlsx, cells: string, goal: LinkGoal | string): boolean =>
  change(
    file,
    withLinks(file.doc.activeSheet.links, [
      { ...range(cells), ...(typeof goal === 'string' ? { target: goal } : goal) },
    ]),
  );
const remove = (file: OpenXlsx, cells: string): boolean =>
  change(file, withoutLinks(file.doc.activeSheet.links, range(cells)));
const save = async (file: OpenXlsx): Promise<SavedXlsx> => {
  expect(await file.losses()).toEqual([]);
  return file.save();
};
const linksIn = (file: SavedXlsx): string => /<hyperlinks.*<\/hyperlinks>/.exec(file.sheet())?.[0] ?? '';
const relsIn = (file: SavedXlsx): string[] =>
  [...(file.part(RELS) ?? '').matchAll(/Id="(\w+)"[^>]*Target="([^"]*)"/g)].map(
    ([, id, to]) => `${id}=${to}`,
  );

describe('the links of an .xlsx file', () => {
  const read = async (made: TestBook): Promise<{ links: string[]; losses: string[] }> => {
    const { first, losses } = await readBook(made);
    return { links: text(first.links), losses };
  };

  it('lead to addresses, with their notes, and to places in the file', async () => {
    const links = list(
      'ref="A1" r:id="r1" tooltip="A &amp; B"',
      'ref="B1:C2" r:id="r2"',
      'ref="A2" r:id="r1" location="part"',
      'ref="A3" location="S!B2"',
      `ref="B3" location="'明細 1'!A1:B2" tooltip="Go"`,
      'ref="C3" location="#C4"',
      'ref="A4" location="rate"',
      'ref="B4" location="Gone!A1"',
      'ref="C4" r:id="r3"',
    );
    const rels = [
      web('r1', 'https://example.com/a?b=1&amp;c=2'),
      web('r2', 'mailto:a@example.com'),
      web('r3', '#S!D4'),
    ];
    const names = {
      after: `<definedNames><definedName name="rate">'明細 1'!$B$2</definedName></definedNames>`,
    };
    expect(await read(book(links, rels, names))).toEqual({
      links: [
        'A1=https://example.com/a?b=1&c=2 (A & B)',
        'B1:C2=mailto:a@example.com',
        'A2=https://example.com/a?b=1&c=2#part',
        'A3=#S!B2',
        "B3=#'明細 1'!A1:B2 (Go)",
        'C3=#S!C4',
        "A4=#'明細 1'!B2",
        'B4=#Gone!A1',
        'C4=#S!D4',
      ],
      // The name itself is told of; the link has the cells it stands for.
      losses: ['definedName: 1'],
    });
  });

  it('are kept as they are where a press will not follow them', async () => {
    const targets = ['javascript:alert(1)', 'file:///C:/a.xlsx', '../b.xlsx', 'ftp://example.com/'];
    const rels = targets.map((to, i) => web(`r${i}`, to));
    const links = list(...targets.map((_, i) => `ref="A${i + 1}" r:id="r${i}"`));
    expect(await read(book(links, rels))).toEqual({
      links: targets.map((to, i) => `A${i + 1}=${to}`),
      losses: [],
    });
  });

  it('give an empty cell past the others its place on the sheet', async () => {
    const { first } = await readBook(book(list('ref="F9" location="S!A1"')));
    expect([first.rowCount, first.columnCount, text(first.links)]).toEqual([9, 6, ['F9=#S!A1']]);
  });

  it('are reported when they lead nowhere, or when the cell has one already', async () => {
    const links = list(
      'ref="A1" location="S!B2"',
      'ref="A1:B1" location="S!B3"',
      'ref="A2"',
      'ref="A3" r:id="gone"',
      `ref="A4" r:id="r1"`,
      'ref="nowhere" location="S!A1"',
    );
    expect(await read(book(links, [web('r1', `https://example.com/${'a'.repeat(9000)}`)]))).toEqual({
      links: ['A1=#S!B2'],
      losses: ['hyperlink: 4 at S!A1'],
    });
  });
});

describe('links in a new .xlsx file', () => {
  const written = async (
    doc: RsfDocument,
  ): Promise<{ made: XlsxExport; back: ReturnType<typeof opened> }> => {
    const made = await exportBothWays(() =>
      exportWorkbook(doc, {
        font: 'Arial',
        values: false,
        look: () => ({ wrap: false, gridlines: true, font: null }),
      }),
    );
    return { made: made!, back: opened(await importBothWays(made!.bytes, 'book.rsf', 'ja')) };
  };

  it('lead where they do in the app', async () => {
    const links = list(
      'ref="A1" r:id="r1" tooltip="A &quot;note&quot;"',
      'ref="B1:C2" r:id="r1"',
      `ref="B3" location="'明細 1'!A1:B2"`,
      'ref="C3" r:id="r2" location="part"',
    );
    const { doc } = await readBook(
      book(links, [
        web('r1', 'mailto:a@example.com?subject=x&amp;body=y'),
        web('r2', 'https://例え.jp/あ b'),
      ]),
    );
    const { made, back } = await written(doc);
    expect(made.losses).toEqual([]);
    expect(text(back.first.links)).toEqual([
      'A1=mailto:a@example.com?subject=x&body=y (A "note")',
      'B1:C2=mailto:a@example.com?subject=x&body=y',
      "B3=#'明細 1'!A1:B2",
      // A blank has no place in an address of the format.
      'C3=https://例え.jp/あ%20b#part',
    ]);
  });

  it('are reported when the format has no room for them', async () => {
    const { doc, first } = await readBook(book(''));
    const long = 'a'.repeat(2100);
    first.links = tidyLinks(
      [
        { ...range('A1'), target: `https://example.com/${long}` },
        { ...range('B1'), target: `#${long}` },
        { ...range('C1'), target: 'https://example.com/', tip: 'n'.repeat(400) },
      ],
      first.rowCount,
      first.columnCount,
    );
    const { made, back } = await written(doc);
    expect(made.losses).toMatchObject([{ kind: 'hyperlink', count: 2, sheet: 'S', cell: 'A1' }]);
    expect(text(back.first.links)).toEqual([`C1=https://example.com/ (${'n'.repeat(255)})`]);
  });
});

describe('links changed in an .xlsx file', () => {
  const FILE = book(
    list(
      'ref="A1" r:id="r1" display="one" tooltip="Note"',
      'ref="A2:B3" r:id="r2"',
      'ref="C1" r:id="r1"',
      'ref="D1" location="S!B2" display="here"',
      'ref="D9999" location="S!B2"',
    ).replace('D9999', 'D5'),
    [web('r1', 'https://example.com/1'), web('r2', 'https://example.com/2')],
  );

  it('stay as they are when something else is saved', async () => {
    const file = await open(FILE);
    const before = file.type({ B5: '9' });
    const saved = await save(before);
    expect(saved.changed()).toEqual([PART]);
    expect(linksIn(saved)).toBe(/<hyperlinks.*<\/hyperlinks>/.exec(FILE.sheets[0].xml)![0]);
  });

  it('are the only ones written anew', async () => {
    const file = await open(FILE);
    set(file, 'D2', { target: 'https://example.com/new', tip: 'A < B' });
    set(file, 'D3', "#'明細 1'!A1");
    set(file, 'D4', 'https://example.com/1');
    // The same address with another note, and another place: the elements keep the rest of what they say.
    set(file, 'A1', 'https://example.com/1');
    set(file, 'D1', '#S!B4');
    const saved = await save(file);
    expect(linksIn(saved)).toBe(
      list(
        'ref="A1" r:id="r1" display="one"',
        'ref="A2:B3" r:id="r2"',
        'ref="C1" r:id="r1"',
        'ref="D1" location="S!B4" display="here"',
        'ref="D5" location="S!B2"',
        'ref="D2" r:id="rId3" tooltip="A &lt; B"',
        `ref="D3" location="'明細 1'!A1"`,
        'ref="D4" r:id="rId4"',
      ),
    );
    expect(relsIn(saved)).toEqual([
      'r1=https://example.com/1',
      'r2=https://example.com/2',
      'rId3=https://example.com/new',
      'rId4=https://example.com/1',
    ]);
    expect(text((await saved.back()).first.links)).toEqual(text(file.doc.activeSheet.links));
  });

  it('take along the relationships only they had', async () => {
    const file = await open(FILE);
    remove(file, 'A1');
    remove(file, 'A2:B3');
    const saved = await save(file);
    expect(linksIn(saved)).toBe(
      list('ref="C1" r:id="r1"', 'ref="D1" location="S!B2" display="here"', 'ref="D5" location="S!B2"'),
    );
    expect(relsIn(saved)).toEqual(['r1=https://example.com/1']);
    remove(file, 'A1:D5');
    const none = await save(file);
    expect([linksIn(none), relsIn(none)]).toEqual(['', []]);
  });

  it('leave no address behind in the file when their row is deleted', async () => {
    const file = await open(FILE);
    file.state.deleteRows(file.tab, 1, 2);
    const saved = await save(file);
    expect(linksIn(saved)).toBe(
      list(
        'ref="A1" r:id="r1" display="one" tooltip="Note"',
        'ref="C1" r:id="r1"',
        // The place is gone too: the link keeps saying where it led.
        'ref="D1" location="S!B2" display="here"',
        'ref="D3" location="S!B2"',
      ),
    );
    expect(relsIn(saved)).toEqual(['r1=https://example.com/1']);
  });

  it('come off some cells of a block, and leave the others', async () => {
    const file = await open(FILE);
    remove(file, 'B2');
    const saved = await save(file);
    expect(text((await saved.back()).first.links)).toEqual([
      'A1=https://example.com/1 (Note)',
      'C1=https://example.com/1',
      'D1=#S!B2',
      'A2=https://example.com/2',
      'A3:B3=https://example.com/2',
      'D5=#S!B2',
    ]);
  });

  it('are put into a file without any, where the format wants them', async () => {
    const plain = book('<conditionalFormatting sqref="A1"/><pageMargins left="1"/>');
    delete plain.sheets[0].rels;
    const file = await open(plain);
    set(file, 'B2', 'https://example.com/');
    set(file, 'B3', { target: '#S!A1', tip: 'top' });
    const saved = await save(file);
    // The look of a link is a style of its own.
    expect(saved.changed().sort()).toEqual(['xl/styles.xml', RELS, PART].sort());
    expect(saved.sheet()).toContain(
      '<conditionalFormatting sqref="A1"/>' +
        list('ref="B2" r:id="rId1"', 'ref="B3" location="S!A1" tooltip="top"') +
        '<pageMargins left="1"/>',
    );
    const back = await saved.back();
    expect(back.first.getStyle(1, 1)).toMatchObject({ textColor: '#006ae5', underline: true });
    expect(back.losses).toEqual([]);
  });

  it('follow the rows, columns and names of the sheets', async () => {
    const file = await open(FILE);
    file.state.insertRows(file.tab, 1, 2);
    file.state.insertCols(file.tab, 0, 1);
    file.state.renameSheet(file.tab, file.doc.sheets[0].id, 'My Sheet');
    const saved = await save(file);
    const back = await saved.back();
    expect(text(back.first.links)).toEqual([
      'B1=https://example.com/1 (Note)',
      'D1=https://example.com/1',
      "E1=#'My Sheet'!C4",
      'B4:C5=https://example.com/2',
      "E7=#'My Sheet'!C4",
    ]);
    expect(text(back.first.links)).toEqual(text(file.doc.activeSheet.links));
  });

  it('are written with the names the file has for them', async () => {
    const made = book('', []);
    const file = await xlsxFile({
      ...made,
      parts: {
        [TYPES]: typesXml(2),
        [PART]:
          '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          '<x:sheetData><x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c></x:row></x:sheetData></x:worksheet>',
      },
    });
    const opened1 = await OpenXlsx.open(file);
    set(opened1, 'A1', 'https://example.com/');
    const saved = await save(opened1);
    expect(saved.sheet()).toMatch(
      /<x:hyperlinks><x:hyperlink xmlns:r="[^"]+\/relationships" ref="A1" r:id="rId1"\/><\/x:hyperlinks>/,
    );
    expect(text((await saved.back()).first.links)).toEqual(['A1=https://example.com/']);
  });

  it('are asked about before saving when the format has no room for them', async () => {
    const file = await open(FILE);
    set(file, 'B5', `https://example.com/${'a'.repeat(2100)}`);
    expect(await file.losses()).toEqual(['hyperlink: 1 at S!B5']);
  });

  it('are in the file what they are in the app, whatever is done to them', async () => {
    const roll = numbers(20261224);
    const targets = [
      'https://example.com/1',
      'https://example.com/3',
      'mailto:a@example.com',
      '#S!B2',
      "#'明細 1'!C3",
    ];
    const file = await open(FILE);
    for (let round = 0; round < 12; round++) {
      for (let i = roll(5); i >= 0; i--) {
        const [top, left] = [roll(5), roll(4)];
        const cells = { top, left, bottom: top + roll(2), right: Math.min(3, left + roll(2)) };
        const links = file.doc.activeSheet.links;
        const tip = roll(3) === 0 ? { tip: `note ${roll(4)}` } : {};
        const what = roll(6);
        if (what === 0) file.state.insertRows(file.tab, roll(4), 1);
        else if (what === 1 && file.doc.rowCount > 6) file.state.deleteRows(file.tab, roll(5), 1);
        else if (what < 4) change(file, withLinks(links, [{ ...cells, target: targets[roll(5)], ...tip }]));
        else change(file, withoutLinks(links, cells));
      }
      const saved = await save(file);
      const back = (await saved.back()).first.links;
      const cellsOf = (all: SheetLinks): string[] =>
        all
          .flatMap(({ top, left, bottom, right, target, tip }) => {
            const cells: string[] = [];
            for (let r = top; r <= bottom; r++) {
              for (let c = left; c <= right; c++) cells.push(`${r},${c}=${target} ${tip ?? ''}`);
            }
            return cells;
          })
          .sort();
      expect(cellsOf(back), `round ${round}`).toEqual(cellsOf(file.doc.activeSheet.links));
      const ids = relsIn(saved).map((rel) => rel.split('=')[0]);
      for (const id of ids) expect(linksIn(saved)).toContain(`r:id="${id}"`);
    }
  });
});
