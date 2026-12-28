// SPDX-License-Identifier: MIT
/** Groups of rows and columns of an `.xlsx` file: read, written into a new file, and saved back. */
import { describe, expect, it } from 'vitest';
import { hideLines, showLines } from '../../../../src/app/state/hidden-lines';
import { foldGroups, groupsOf, placeButtons, regroup } from '../../../../src/app/state/line-groups';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import type { Worksheet } from '../../../../src/core/workbook/worksheet';
import { type HiddenSpans, spanToText, tidySpans } from '../../../../src/core/workbook/hidden-lines';
import {
  groupList,
  groupsWith,
  type LineGroups,
  tidyGroups,
} from '../../../../src/core/workbook/line-groups';
import { numbers, OpenXlsx, type SavedXlsx } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  importBothWays,
  opened,
  readBook,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

type Axis = 'row' | 'col';

/** Nine rows of six numbers, where the rows in `own` have attributes. */
const cells = (own: Record<number, string> = {}): string =>
  `<sheetData>${Array.from({ length: 9 }, (_, r) => {
    const row = Array.from({ length: 6 }, (__, c) => `<c r="${'ABCDEF'[c]}${r + 1}"><v>${r * 6 + c}</v></c>`);
    return `<row r="${r + 1}"${own[r + 1] ?? ''}>${row.join('')}</row>`;
  }).join('')}</sheetData>`;
const cols = (...own: string[]): string => `<cols>${own.map((attrs) => `<col ${attrs}/>`).join('')}</cols>`;
const buttons = (attrs: string): string => `<sheetPr><outlinePr ${attrs}/></sheetPr>`;
const level = (depth: number, more = ''): string => ` outlineLevel="${depth}"${more}`;

/** `1 2:4 | 2 3:3*`: each group with its level, a folded one with `*`; `<` in front for buttons before them. */
const said = (groups: LineGroups, hidden: HiddenSpans, axis: Axis): string =>
  (groups.buttonBefore ? '< ' : '') +
  groupList(groupsWith(groups, hidden))
    .map((group) => `${group.level} ${spanToText(group, axis)}${group.folded ? '*' : ''}`)
    .join(' | ');
const rowsOf = (sheet: Worksheet): string => said(sheet.rowGroups, sheet.hiddenRows, 'row');
const colsOf = (sheet: Worksheet): string => said(sheet.colGroups, sheet.hiddenCols, 'col');

const open = async (xml: string): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ sheets: [{ name: 'S', xml }], parts: { [TYPES]: typesXml(1) } }));
const at = (from: number, to = from): { from: number; to: number } => ({ from: from - 1, to: to - 1 });
const group = ({ state, tab }: OpenXlsx, axis: Axis, from: number, to?: number): boolean =>
  regroup(state, tab, axis, at(from, to), 1);
const ungroup = ({ state, tab }: OpenXlsx, axis: Axis, from: number, to?: number): boolean =>
  regroup(state, tab, axis, at(from, to), -1);
/** Fold the group of `depth` that a line, counted from 1, is in, or open it. */
const fold = ({ state, tab }: OpenXlsx, axis: Axis, depth: number, line: number, folds = true): boolean =>
  foldGroups(
    state,
    tab,
    {
      [axis]: groupList(groupsOf(tab, axis)).filter(
        ({ level: own, from, to }) => own === depth && from < line && to >= line - 1,
      ),
    },
    folds,
  );

const save = async (book: OpenXlsx): Promise<SavedXlsx> => {
  expect(await book.losses()).toEqual([]);
  return book.save();
};
const rowTags = (file: SavedXlsx): string[] =>
  [...file.cells().matchAll(/<row r="(\d+)"([^>]*?)\/?>/g)]
    .filter(([, , more]) => more !== '')
    .map(([, r, more]) => r + more);
const columnTags = (file: SavedXlsx): string[] =>
  [...(/<cols>(.*)<\/cols>/.exec(file.sheet())?.[1] ?? '').matchAll(/<col ([^>]*?)\/>/g)].map(
    ([, attrs]) => attrs,
  );

describe('the groups an .xlsx file has', () => {
  const read = async (xml: string): Promise<{ rows: string; cols: string; losses: string[] }> => {
    const { first, losses } = await readBook({ sheets: [{ name: 'S', xml }] });
    return { rows: rowsOf(first), cols: colsOf(first), losses };
  };

  it('are groups in the app, inside one another and folded as they were', async () => {
    const xml =
      cols('min="2" max="3" width="9" outlineLevel="1"', 'min="5" max="5" width="9" outlineLevel="2"') +
      cells({
        2: level(1),
        3: level(2, ' hidden="1"'),
        4: level(2, ' hidden="1"'),
        5: level(1, ' collapsed="1"'),
        7: level(1, ' hidden="true"'),
        8: ' collapsed="true"',
      });
    expect(await read(xml)).toEqual({
      rows: '1 2:5 | 2 3:4* | 1 7:7*',
      cols: '1 B:C | 1 E:E | 2 E:E',
      losses: [],
    });
  });

  it('have their buttons before them where the file says so', async () => {
    const own = { 3: ' collapsed="1"', 4: level(1, ' hidden="1"'), 5: level(1, ' hidden="1"') };
    const grouped = cols('min="2" max="3" outlineLevel="1"') + cells(own);
    expect(await read(buttons('summaryBelow="0"') + grouped)).toMatchObject({
      rows: '< 1 4:5*',
      cols: '1 B:C',
    });
    expect(await read(buttons('summaryRight="false"') + grouped)).toMatchObject({
      rows: '1 4:5*',
      cols: '< 1 B:C',
    });
  });

  it('are open when some of their rows are to be seen, whatever the file says', async () => {
    expect(
      await read(
        cells({ 2: level(1), 3: level(1, ' hidden="1"'), 4: ' collapsed="1"', 6: ' collapsed="1"' }),
      ),
    ).toMatchObject({ rows: '1 2:3', losses: [] });
  });

  it('keep which of the groups in a folded one are open', async () => {
    const hidden = ' hidden="1"';
    const xml = cells({
      2: level(2, hidden),
      3: level(1, hidden + ' collapsed="1"'),
      4: level(2, hidden),
      5: level(1, hidden),
      6: ' collapsed="1"',
    });
    const { first } = await readBook({ sheets: [{ name: 'S', xml }] });
    expect(rowsOf(first)).toBe('1 2:5* | 2 2:2* | 2 4:4');
  });

  it('are cut to the cells of the worksheet, and to seven levels', async () => {
    const xml = cols('min="5" max="16384" outlineLevel="1"') + cells({ 8: level(9), 9: level(1) });
    const { rows, cols: columns } = await read(xml);
    expect(rows.split(' | ')).toEqual(['1 8:9', ...[2, 3, 4, 5, 6, 7].map((depth) => `${depth} 8:8`)]);
    expect(columns).toBe('1 E:F');
  });
});

describe('groups, in a new .xlsx file', () => {
  it('are there too', async () => {
    const { doc, first } = await readBook({
      sheets: [
        {
          name: 'One',
          xml:
            buttons('summaryRight="0"') +
            cols('min="2" max="3" outlineLevel="1"', 'min="4" max="4" outlineLevel="2" hidden="1"') +
            cells({ 2: level(1), 3: level(2, ' hidden="1"'), 4: level(1, ' collapsed="1"'), 9: level(3) }),
        },
      ],
    });
    const made = await exportBothWays(() =>
      exportWorkbook(doc, {
        font: 'Arial',
        values: false,
        look: () => ({ wrap: false, gridlines: true, font: null }),
      }),
    );
    expect(made!.losses).toEqual([]);
    const again = opened(await importBothWays(made!.bytes, 'book.rsf', 'ja'));
    expect([rowsOf(again.first), colsOf(again.first)]).toEqual([rowsOf(first), colsOf(first)]);
    expect(rowsOf(first)).toBe('1 2:4 | 2 3:3* | 1 9:9 | 2 9:9 | 3 9:9');
    expect(colsOf(first)).toBe('< 1 B:D | 2 D:D*');
  });
});

describe('groups made, folded and undone in an .xlsx file', () => {
  it('changes only the rows and columns it is about', async () => {
    const book = await open(
      cols('min="1" max="4" width="12" customWidth="1"') + cells({ 3: ' spans="1:6"' }),
    );
    group(book, 'row', 2, 5);
    group(book, 'row', 3, 4);
    group(book, 'col', 2, 3);
    fold(book, 'row', 2, 4);
    fold(book, 'col', 1, 3);
    const file = await save(book);
    expect(file.changed()).toEqual(['xl/worksheets/sheet1.xml']);
    expect(rowTags(file)).toEqual([
      '2 outlineLevel="1"',
      '3 spans="1:6" hidden="1" outlineLevel="2"',
      '4 hidden="1" outlineLevel="2"',
      '5 collapsed="1" outlineLevel="1"',
    ]);
    expect(columnTags(file)).toEqual([
      'min="1" max="1" width="12" customWidth="1"',
      'min="2" max="3" width="12" customWidth="1" hidden="1" outlineLevel="1"',
      'min="4" max="4" width="12" customWidth="1" collapsed="1"',
    ]);
    expect(/<sheetFormatPr[^>]*>/.exec(file.sheet())![0]).toMatch(/outlineLevelRow="2" outlineLevelCol="1"/);
    const back = await file.back();
    expect([rowsOf(back.first), colsOf(back.first)]).toEqual(['1 2:5 | 2 3:4*', '1 B:C*']);

    fold(book, 'row', 2, 4, false);
    ungroup(book, 'row', 2, 5);
    ungroup(book, 'row', 3, 4);
    ungroup(book, 'col', 2, 3);
    const plain = await save(book);
    expect(plain.sheet()).not.toMatch(/outline|collapsed/);
    // Columns that are in no folded group any more are shown.
    expect(columnTags(plain)[1]).toBe('min="2" max="3" width="12" customWidth="1"');
  });

  it('writes nothing for what was taken back', async () => {
    const book = await open(cells({ 3: level(1), 4: level(1) }));
    fold(book, 'row', 1, 4);
    group(book, 'col', 2);
    book.state.undo(book.tab);
    book.state.undo(book.tab);
    expect((await save(book)).changed()).toEqual([]);
  });

  it('says on which side the buttons are', async () => {
    const book = await open(cells({ 3: level(1, ' hidden="1"'), 4: ' collapsed="1"' }));
    const { state, tab } = book;
    placeButtons(state, tab, 'row', true);
    const file = await save(book);
    expect(file.sheet()).toContain('<sheetPr><outlinePr summaryBelow="0"/></sheetPr>');
    expect(rowTags(file)).toEqual(['2 collapsed="1"', '3 outlineLevel="1" hidden="1"']);
    placeButtons(state, tab, 'row', false);
    const again = await save(book);
    expect(again.sheet()).not.toContain('summaryBelow="0"');
    expect(rowTags(again)).toEqual(['3 outlineLevel="1" hidden="1"', '4 collapsed="1"']);
  });

  it('puts the mark of a group at the end on a row and a column of its own', async () => {
    const book = await open(cells());
    group(book, 'row', 8, 9);
    group(book, 'col', 5, 6);
    fold(book, 'row', 1, 9);
    fold(book, 'col', 1, 6);
    const file = await save(book);
    expect(rowTags(file)[2]).toBe('10 collapsed="1"');
    expect(columnTags(file)[1]).toMatch(/^min="7" max="7" collapsed="1"/);
    const back = await file.back();
    expect([rowsOf(back.first), colsOf(back.first)]).toEqual(['1 8:9*', '1 E:F*']);
  });

  it('has the mark only for the outer one of two groups that end together', async () => {
    const book = await open(cells());
    group(book, 'row', 2, 5);
    group(book, 'row', 4, 5);
    fold(book, 'row', 2, 5);
    const inner = await save(book);
    // The mark on row 6 would say that rows 2 to 5 are folded.
    expect(rowTags(inner)).toEqual([
      '2 outlineLevel="1"',
      '3 outlineLevel="1"',
      '4 hidden="1" outlineLevel="2"',
      '5 hidden="1" outlineLevel="2"',
    ]);
    expect(rowsOf((await inner.back()).first)).toBe('1 2:5 | 2 4:5*');
    fold(book, 'row', 1, 3);
    expect(rowTags(await save(book)).slice(-1)).toEqual(['6 collapsed="1"']);
  });

  it('goes with rows and columns that are inserted, deleted and moved', async () => {
    const book = await open(
      cols('min="2" max="4" width="9" outlineLevel="1"') + cells({ 3: level(1), 4: level(2), 5: level(1) }),
    );
    const { state, tab, doc } = book;
    state.insertRows(tab, 3, 2);
    state.deleteRows(tab, 0, 1);
    state.insertCols(tab, 0, 1);
    state.deleteCols(tab, 2, 1);
    const sheet = doc.activeSheet;
    expect([rowsOf(sheet), colsOf(sheet)]).toEqual(['1 2:6 | 2 5:5', '1 C:D']);
    const back = await (await save(book)).back();
    expect([rowsOf(back.first), colsOf(back.first)]).toEqual([rowsOf(sheet), colsOf(sheet)]);
  });

  it('comes to the same in the file as in the app after any changes', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const next = numbers(seed);
      const book = await open(
        (seed % 4 === 0 ? buttons('summaryBelow="0" summaryRight="0"') : '') +
          cols('min="2" max="3" outlineLevel="1"', 'min="5" max="5" outlineLevel="2" hidden="1"') +
          cells({ 2: level(1), 3: level(2, ' hidden="1"'), 4: level(1, ' collapsed="1"'), 8: level(1) }),
      );
      const { state, tab, doc } = book;
      for (let round = 0; round < 3; round++) {
        for (let step = 0; step < 8; step++) {
          const axis = next(2) === 0 ? 'row' : 'col';
          const count = axis === 'row' ? doc.rowCount : doc.columnCount;
          const from = next(count);
          const to = Math.min(count - 1, from + next(3));
          const groups = groupList(groupsOf(tab, axis));
          [
            () => regroup(state, tab, axis, { from, to }, 1),
            () => regroup(state, tab, axis, { from, to }, 1),
            () => regroup(state, tab, axis, { from, to }, -1),
            () =>
              groups.length > 0 && foldGroups(state, tab, { [axis]: [groups[next(groups.length)]] }, true),
            () =>
              groups.length > 0 && foldGroups(state, tab, { [axis]: [groups[next(groups.length)]] }, false),
            () => (next(2) ? hideLines : showLines)(state, tab, axis, [{ from, to }]),
            () => (axis === 'row' ? state.insertRows(tab, from, 1) : state.insertCols(tab, from, 1)),
            () =>
              count > 4 && (axis === 'row' ? state.deleteRows(tab, from, 1) : state.deleteCols(tab, from, 1)),
            () => placeButtons(state, tab, axis, next(2) === 0),
          ][next(9)]();
        }
        const { hiddenRows, hiddenCols, rowGroups, colGroups } = doc.activeSheet;
        const { first, losses } = await (await save(book)).back();
        const note = `seed ${seed} round ${round}`;
        // Rows and columns at the end that are blank are not read, nor which of
        // two groups that end together is folded inside the other.
        const lines = (own: LineGroups, size: number): unknown =>
          tidyGroups(own, size).levels.map((depth) => depth.lines);
        const { rowCount, columnCount } = first;
        expect([losses, first.hiddenRows, first.hiddenCols], note).toEqual([
          [],
          tidySpans(hiddenRows, rowCount),
          tidySpans(hiddenCols, columnCount),
        ]);
        expect([lines(first.rowGroups, rowCount), lines(first.colGroups, columnCount)], note).toEqual([
          lines(rowGroups, rowCount),
          lines(colGroups, columnCount),
        ]);
      }
    }
  });
});
