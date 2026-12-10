// SPDX-License-Identifier: MIT
/**
 * A pivot table sheet's link in `.rsf`: the `pivotTable` key round-trips every
 * setting through the codec, the first release's `pivot` key is still read
 * (and no longer written), and a hand-edited value of the wrong shape fails
 * the file.
 */
import { describe, expect, it } from 'vitest';
import { simplePivotRequest, type PivotRecord } from '../../src/core/pivot';
import {
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  packRsfJsonText,
  unpackRsfJsonText,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../src/core/workbook/rsf-codec';

const pivot: PivotRecord = {
  sourceId: 's1',
  request: {
    rows: [
      { field: 0, dateGroup: 'year' },
      { field: 0, dateGroup: 'month' },
    ],
    column: { field: 1, dateGroup: null },
    values: [
      { field: 2, aggregation: 'sum', showAs: 'value' },
      { field: 1, aggregation: 'countDistinct', showAs: 'percentOfRow' },
    ],
    filters: [{ field: 1, dateGroup: null, exclude: ['pen', null] }],
    sort: 'valueDesc',
    limit: 10,
    subtotals: false,
    totals: true,
  },
  rows: 4,
  cols: 3,
  digest: '0123456789abcdef',
};

const sourceSheet: RsfWorksheetData = {
  id: 's1',
  name: 'Sales',
  rowCount: 5,
  columnCount: 3,
  cells: [[0, 0, 'region']],
};
const pivotSheet: RsfWorksheetData = {
  id: 's2',
  name: 'Pivot Table',
  rowCount: 4,
  columnCount: 3,
  cells: [],
  pivot,
};
const book: RsfWorkbookData = { delimiter: ',', activeSheetId: 's2', sheets: [sourceSheet, pivotSheet] };

type SheetJson = { pivot?: unknown; pivotTable?: unknown; kind?: string };

/** The book's file as JSON, with the pivot table sheet's object changed by `edit`, decoded again. */
function decodeEdited(edit: (sheet: SheetJson) => void) {
  const json = JSON.parse(unpackRsfJsonText(encodeRsfWorkbook(book))!) as { sheets: SheetJson[] };
  edit(json.sheets[1]);
  return decodeRsfWorkbook(packRsfJsonText(JSON.stringify(json)));
}

/** The `pivotTable` value as written. */
function written(): { [key: string]: unknown } & { settings: { [key: string]: unknown } } {
  const json = JSON.parse(unpackRsfJsonText(encodeRsfWorkbook(book))!) as { sheets: SheetJson[] };
  return json.sheets[1].pivotTable as { [key: string]: unknown } & { settings: { [key: string]: unknown } };
}

/** The first release's `pivot` value: one row field, an optional column field, one value. */
const firstRelease = {
  source: 's1',
  request: { rowField: 0, columnField: 1, valueField: 2, aggregation: 'average' },
  rows: 4,
  cols: 3,
  digest: '0123456789abcdef',
};

describe('.rsf codec: a pivot table sheet’s link', () => {
  it('round-trips every setting under pivotTable, and leaves other sheets without one', () => {
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(book));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.sheets[1].pivot).toEqual(pivot);
    expect(decoded.data.sheets[0].pivot).toBeUndefined();
    const json = JSON.parse(unpackRsfJsonText(encodeRsfWorkbook(book))!) as { sheets: SheetJson[] };
    expect(json.sheets[1].pivot).toBeUndefined();
    expect(json.sheets[1].pivotTable).toMatchObject({ source: 's1', rows: 4, cols: 3 });
    expect(json.sheets[0].pivotTable).toBeUndefined();
  });

  it('writes a field without date grouping as just its position', () => {
    expect(written().settings.column).toEqual({ field: 1 });
    expect(written().settings.rows).toEqual([
      { field: 0, dateGroup: 'year' },
      { field: 0, dateGroup: 'month' },
    ]);
  });

  it('reads the first release’s pivot key as the same summary', () => {
    const decoded = decodeEdited((sheet) => {
      delete sheet.pivotTable;
      sheet.pivot = firstRelease;
    });
    expect(decoded.ok && decoded.data.sheets[1].pivot).toEqual({
      sourceId: 's1',
      request: simplePivotRequest(0, 1, 2, 'average'),
      rows: 4,
      cols: 3,
      digest: '0123456789abcdef',
    });
    const noColumn = decodeEdited((sheet) => {
      delete sheet.pivotTable;
      sheet.pivot = { ...firstRelease, request: { ...firstRelease.request, columnField: null } };
    });
    expect(noColumn.ok && noColumn.data.sheets[1].pivot?.request.column).toBeNull();
  });

  it('prefers pivotTable when a file holds both keys', () => {
    const decoded = decodeEdited((sheet) => {
      sheet.pivot = firstRelease;
    });
    expect(decoded.ok && decoded.data.sheets[1].pivot).toEqual(pivot);
  });

  it('gives the settings a file leaves out their defaults', () => {
    const decoded = decodeEdited((sheet) => {
      sheet.pivotTable = {
        ...written(),
        settings: { rows: [{ field: 0 }], values: [{ field: 2, aggregation: 'sum' }] },
      };
    });
    expect(decoded.ok && decoded.data.sheets[1].pivot?.request).toEqual(
      simplePivotRequest(0, null, 2, 'sum'),
    );
  });

  it('fails the file for a pivotTable value of the wrong shape', () => {
    const settings = written().settings;
    const cases: Array<[string, unknown]> = [
      ['an unknown aggregation', { ...settings, values: [{ field: 2, aggregation: 'mode' }] }],
      ['no values', { ...settings, values: [] }],
      [
        'six values',
        { ...settings, values: Array.from({ length: 6 }, () => ({ field: 2, aggregation: 'sum' })) },
      ],
      ['four row fields', { ...settings, rows: [{ field: 0 }, { field: 1 }, { field: 2 }, { field: 3 }] }],
      ['an unknown date grouping', { ...settings, rows: [{ field: 0, dateGroup: 'week' }] }],
      ['the same grouping twice', { ...settings, rows: [{ field: 1 }] }],
      ['a negative field', { ...settings, column: { field: -1 } }],
      ['an unknown share', { ...settings, values: [{ field: 2, aggregation: 'sum', showAs: 'percent' }] }],
      ['a filter label that is a number', { ...settings, filters: [{ field: 1, exclude: [7] }] }],
      ['a filter without labels', { ...settings, filters: [{ field: 1 }] }],
      ['an unknown sort', { ...settings, sort: 'random' }],
      ['a limit of zero', { ...settings, limit: 0 }],
      ['totals that are not true or false', { ...settings, totals: 'yes' }],
      ['settings that are not an object', 'sum'],
    ];
    for (const [label, value] of cases) {
      const decoded = decodeEdited((sheet) => {
        sheet.pivotTable = { ...written(), settings: value };
      });
      expect(decoded, label).toMatchObject({ ok: false, error: 'bad-shape' });
    }
    const links: Array<[string, unknown]> = [
      ['a digest that is not 16 hex digits', { ...written(), digest: 'xyz' }],
      ['a summary with no rows', { ...written(), rows: 0 }],
      ['a source that is not text', { ...written(), source: 7 }],
      ['a value that is not an object', 'pivot'],
    ];
    for (const [label, value] of links) {
      const decoded = decodeEdited((sheet) => {
        sheet.pivotTable = value;
      });
      expect(decoded, label).toMatchObject({ ok: false, error: 'bad-shape' });
    }
  });

  it('fails the file for a first-release pivot value of the wrong shape, as it always did', () => {
    const cases: Array<[string, unknown]> = [
      [
        'an aggregation the first release did not have',
        { ...firstRelease, request: { ...firstRelease.request, aggregation: 'median' } },
      ],
      [
        'a column field equal to the row field',
        { ...firstRelease, request: { ...firstRelease.request, columnField: 0 } },
      ],
      ['a digest that is not 16 hex digits', { ...firstRelease, digest: 'xyz' }],
      ['a summary with no rows', { ...firstRelease, rows: 0 }],
      ['a source that is not text', { ...firstRelease, source: 7 }],
      ['a value that is not an object', 'pivot'],
    ];
    for (const [label, value] of cases) {
      const decoded = decodeEdited((sheet) => {
        delete sheet.pivotTable;
        sheet.pivot = value;
      });
      expect(decoded, label).toMatchObject({ ok: false, error: 'bad-shape' });
    }
  });
});
