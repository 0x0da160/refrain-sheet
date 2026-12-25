// SPDX-License-Identifier: MIT
/** The sparklines of an `.xlsx` worksheet: read, changed in the file, and written into a new one. */
import { describe, expect, it } from 'vitest';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { SheetSparklines, Sparklines } from '../../../../src/core/workbook/sparkline/rule';
import { OpenXlsx } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  importBothWays,
  opened,
  readBook,
  rowsXml,
  xlsxFile,
} from '../../../support/xlsx-files';

const one = (cell: string, source: string | null): string =>
  `<x14:sparkline>${source === null ? '' : `<xm:f>${source}</xm:f>`}<xm:sqref>${cell}</xm:sqref></x14:sparkline>`;
const group = (attrs: string, colors: string, ...cells: string[]): string =>
  `<x14:sparklineGroup ${attrs} xr2:uid="{1}">${colors}<x14:sparklines>${cells.join('')}</x14:sparklines></x14:sparklineGroup>`;
const later = (...groups: string[]): string =>
  '<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="x" xmlns:xr2="y">' +
  `<x14:sparklineGroups xmlns:xm="m">${groups.join('')}</x14:sparklineGroups></ext></extLst>`;
const BLUE = '<x14:colorSeries rgb="FF0000FF"/>';
const ROWS = rowsXml([
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]);

const read = async (...groups: string[]) => {
  const { first, losses } = await readBook({
    sheets: [
      { name: 'My S', xml: ROWS + later(...groups) },
      { name: 'T', xml: ROWS },
    ],
  });
  return { list: first.sparklines, losses, size: [first.rowCount, first.columnCount] };
};
const place = (top: number, left: number, bottom = top, right = left) => ({ top, left, bottom, right });

describe('sparklines read from a file', () => {
  it('are one entry where their values are as far from each cell, with the look of their group', async () => {
    const looks =
      `${BLUE}<x14:colorNegative theme="1"/><x14:colorAxis rgb="FF00FF00"/><x14:colorMarkers rgb="FF111111"/>` +
      '<x14:colorFirst rgb="FF222222"/><x14:colorLast rgb="FF333333"/><x14:colorHigh rgb="FF444444"/><x14:colorLow rgb="FF555555"/>';
    const attrs =
      'manualMax="9.5" lineWeight="2.25" type="line" displayEmptyCellsAs="span" markers="1" high="1" first="1" last="0" ' +
      'displayXAxis="1" displayHidden="1" minAxisType="group" maxAxisType="custom" rightToLeft="1"';
    const cells = [1, 2, 3].map((n) => one(`E${n}`, `'My S'!A${n}:C${n}`));
    const { list, losses, size } = await read(group(attrs, looks, ...cells));
    expect(list).toEqual([
      {
        ...place(0, 4, 2),
        source: '=A1:C1',
        kind: 'line',
        color: '#0000ff',
        width: 2.25,
        marks: { all: '#111111', first: '#222222', high: '#444444' },
        axis: '#00ff00',
        blanks: 'span',
        min: 'same',
        max: 9.5,
        withHidden: true,
        reverse: true,
      },
    ]);
    // The worksheet goes as far as they do.
    expect([losses, size]).toEqual([[], [3, 5]]);
  });

  it('are kept apart in groups, and where their values lie otherwise', async () => {
    const { list, losses } = await read(
      group(
        'type="column" displayEmptyCellsAs="gap"',
        BLUE,
        one('E1', 'T!A1:A3'),
        one('F1', 'T!B1:B3'),
        one('E3', 'T!C1:C3'),
      ),
      group('type="stacked"', '', one('G1', "'My S'!A1:C1")),
    );
    expect(list).toEqual([
      { ...place(0, 4, 0, 5), source: '=T!A1:A3', kind: 'bars', color: '#0000ff' },
      { ...place(2, 4), source: '=T!C1:C3', kind: 'bars', color: '#0000ff' },
      { ...place(0, 6), source: '=A1:C1', kind: 'winLoss', color: '#000000', blanks: 'zero' },
    ]);
    expect(losses).toEqual([]);
  });

  it('take the days of their values from cells that stay the same', async () => {
    const dated = group(
      'displayEmptyCellsAs="gap" dateAxis="1"',
      `${BLUE}<xm:f>T!A1:C1</xm:f>`,
      one('E2', 'T!A2:C2'),
    );
    expect((await read(dated)).list).toEqual([
      { ...place(1, 4), source: '=T!A2:C2', dates: '=T!$A$1:$C$1', kind: 'line', color: '#0000ff' },
    ]);
  });

  it('are left out without cells the app can find, which is only said when the file names some', async () => {
    const nowhere = await read(group('', BLUE, one('E1', null)));
    expect([nowhere.list, nowhere.losses]).toEqual([[], []]);
    const other = await read(group('', BLUE, one('E1', '[1]S!A1:C1'), one('E2', 'T!A1:C1')));
    expect(other.list).toHaveLength(1);
    expect(other.losses).toEqual(['sparkline: 1 at My S!E1']);
    const shared = await read(group('minAxisType="group"', BLUE, one('E1', 'T!A1:A3'), one('E2', 'T!B1:B3')));
    expect(shared.losses).toEqual(['sparkline: 1 at My S!E1']);
  });
});

describe('sparklines changed in the file', () => {
  const GROUP = group(
    'displayEmptyCellsAs="gap"',
    BLUE,
    ...[1, 2, 3].map((n) => one(`E${n}`, `S!A${n}:C${n}`)),
    one('F1', null),
  );
  const open = async (): Promise<OpenXlsx> =>
    OpenXlsx.open(await xlsxFile({ sheets: [{ name: 'S', xml: ROWS + later(GROUP) }] }));
  const set = ({ state, tab, doc }: OpenXlsx, after: SheetSparklines): void => {
    const { sparklines: before, id: sheetId } = doc.activeSheet;
    state.pushEntry(tab, { label: 'x', ops: [{ type: 'sparklines', before, after, sheetId }] });
  };

  it('leave the others in their group with all the file says of them', async () => {
    const book = await open();
    const [own] = book.doc.activeSheet.sparklines;
    const red: Sparklines = { ...own, ...place(1, 4), source: '=A2:C2', color: '#ff0000' };
    set(book, [own, red]);
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    expect(saved.changed()).toEqual(['xl/worksheets/sheet1.xml']);
    const text = saved.sheet();
    expect(text).toContain(GROUP.replace(one('E2', 'S!A2:C2'), ''));
    expect(text).toContain(`<x14:sparklines>${one('E2', 'S!A2:C2')}</x14:sparklines>`);
    expect((await saved.back()).first.sparklines).toEqual([
      { ...own, areas: [place(0, 4), place(2, 4)] },
      red,
    ]);
  });

  it('go from the file, with the settings that held them', async () => {
    const book = await open();
    set(book, []);
    expect((await book.save()).sheet()).toContain(`<x14:sparklines>${one('F1', null)}</x14:sparklines>`);
    const other = await OpenXlsx.open(
      await xlsxFile({ sheets: [{ name: 'S', xml: ROWS + later(group('', BLUE, one('E1', 'S!A1:C1'))) }] }),
    );
    set(other, []);
    expect((await other.save()).sheet()).not.toContain('extLst');
  });

  it('are written into a worksheet that has none, and where one stood without values', async () => {
    const book = await OpenXlsx.open(await xlsxFile({ sheets: [{ name: 'S', xml: ROWS }] }));
    const own: Sparklines = { ...place(0, 2), source: '=A1:B1', kind: 'bars', color: '#0000ff' };
    set(book, [own]);
    const saved = await book.save();
    expect(saved.sheet()).toMatch(
      /<extLst><ext uri="\{05C60535-[^>]*><x14:sparklineGroups>.*<\/extLst><\/worksheet>$/s,
    );
    expect((await saved.back()).first.sparklines).toEqual([own]);
    const full = await open();
    const [known] = full.doc.activeSheet.sparklines;
    set(full, [known, { ...own, ...place(0, 5) }]);
    const back = await (await full.save()).back();
    expect(back.first.sparklines).toEqual([known, { ...own, ...place(0, 5) }]);
  });

  it('follow rows and names, and are written anew as a whole where they share a limit', async () => {
    const book = await open();
    const { state, tab, doc } = book;
    state.insertRows(tab, 1, 1);
    const [own] = doc.activeSheet.sparklines;
    expect(own).toMatchObject({ ...place(0, 4, 3), source: '=A1:C1' });
    const saved = await book.save();
    expect(saved.sheet()).toContain(one('E3', 'S!A3:C3'));
    // The group itself is as it was: nothing of the look changed.
    expect(saved.sheet()).toContain('xr2:uid="{1}"');
    set(book, [{ ...own, max: 'same' }]);
    expect((await (await book.save()).back()).first.sparklines).toEqual([{ ...own, max: 'same' }]);
  });
});

it('sparklines are in a new file as they are here', async () => {
  const doc = RsfDocument.empty('b.rsf', 5, 9);
  const [sheet] = doc.sheets;
  doc.renameSheet(sheet.id, "It's");
  const list: Sparklines[] = [
    {
      ...place(0, 5, 4, 6),
      source: '=A1:C1',
      kind: 'line',
      color: '#0000ff',
      marks: { low: '#ff0000' },
      min: 'same',
    },
    {
      ...place(1, 7),
      source: '=B1:B5',
      dates: '=$A$1:$A$5',
      kind: 'bars',
      color: '#00ff00',
      max: -2,
      blanks: 'zero',
    },
    { ...place(2, 7), source: '=#REF!', kind: 'winLoss', color: '#00ff00' },
  ];
  sheet.sparklines = list;
  const made = await exportBothWays(() =>
    exportWorkbook(doc, {
      font: 'Arial',
      values: false,
      look: () => ({ wrap: false, gridlines: true, font: null }),
    }),
  );
  expect(made!.losses).toEqual([{ kind: 'sparkline', count: 1, sheet: "It's", cell: 'H3' }]);
  const { first } = opened(await importBothWays(made!.bytes, 'b.xlsx', 'ja'));
  expect(first.sparklines).toEqual(list.slice(0, 2));
});
