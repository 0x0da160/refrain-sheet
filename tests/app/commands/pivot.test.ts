// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Pivot Table…: the panel reads the active table, and Create in New
 * Sheet puts the summary into a new worksheet (one undoable step) or, for a CSV
 * tab, a new spreadsheet tab. The source is never changed.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import {
  Commands,
  type PivotCreateOutcome,
  type PivotDialogInput,
  type UiPort,
} from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { simplePivotRequest, type PivotRequest } from '../../../src/core/pivot';
import { RsfDocument } from '../../../src/core/rsf/document';
import { utf8 } from '../../support/helpers';

beforeAll(() => {
  setLocale('en');
});

/** Opens the pivot table panel on the active tab and hands back what the panel would get. */
async function openPanel(state: AppState): Promise<PivotDialogInput> {
  let captured: PivotDialogInput | null = null;
  const ui = {
    showPivot: vi.fn(async (input: PivotDialogInput) => {
      captured = input;
    }),
    notify: vi.fn(),
  } as unknown as UiPort;
  await new Commands(state, ui, document).run('data.pivotTable');
  return captured!;
}

/** A workbook: a header row, then four sales. The first amount is formatted with a thousands separator. */
function salesBook(): { state: AppState; doc: RsfDocument } {
  const state = new AppState();
  const doc = RsfDocument.blank('sales.rsf');
  const rows = [
    ['region', 'item', 'amount'],
    ['East', 'pen', '1200'],
    ['West', 'pen', '50'],
    ['East', 'ink', '25'],
    ['West', 'ink', 'n/a'],
  ];
  rows.forEach((row, r) => row.forEach((value, c) => doc.setCell(r, c, value)));
  doc.setCellStyleOn(undefined, 1, 2, { numberFormat: { kind: 'number', decimals: 0, thousands: true } });
  state.addTab('sales.rsf', doc, null);
  return { state, doc };
}

/** The displayed text of a cell on the active sheet of `doc`. */
function readActive(doc: RsfDocument, r: number, c: number): string {
  return doc.getSheetDisplayValue(doc.activeSheetId, r, c);
}

describe('Data > Pivot Table…', () => {
  it('lists the active table’s field names for the pickers', async () => {
    const { state } = salesBook();
    const input = await openPanel(state);
    expect(input.columns).toEqual(['region', 'item', 'amount']);
  });

  it('gives a blank header its column letter', async () => {
    const state = new AppState();
    const doc = RsfDocument.blank('letters.rsf');
    doc.setCell(0, 0, 'name');
    doc.setCell(0, 2, 'score');
    state.addTab('letters.rsf', doc, null);
    const input = await openPanel(state);
    expect(input.columns).toEqual(['name', 'B', 'score']);
  });

  it('puts the summary in a new worksheet, reading a formatted amount as its number', async () => {
    const { state, doc } = salesBook();
    const input = await openPanel(state);
    const sourceId = doc.activeSheetId;
    // The first amount is shown with a separator, so the source reads "1,200".
    expect(doc.getSheetDisplayValue(sourceId, 1, 2)).toBe('1,200');

    const outcome: PivotCreateOutcome = input.create(simplePivotRequest(0, 1, 2, 'sum'));
    expect(outcome).toEqual({ ok: true, sheetName: 'Pivot Table', ignored: 1 });
    expect(doc.sheetCount).toBe(2);
    expect(doc.activeSheet.name).toBe('Pivot Table');
    expect([0, 1, 2, 3, 4].map((r) => [0, 1, 2, 3].map((c) => readActive(doc, r, c)))).toEqual([
      ['Sum of amount by item', '', '', ''],
      ['region', 'ink', 'pen', 'Total'],
      ['East', '25', '1,200', '1,225'],
      ['West', '', '50', '50'],
      ['Total', '25', '1,250', '1,275'],
    ]);
    // The source sheet is untouched, formatting and all.
    expect(doc.getSheetDisplayValue(sourceId, 1, 2)).toBe('1,200');
    expect(doc.getSheetDisplayValue(sourceId, 4, 2)).toBe('n/a');
  });

  it('is one undoable step, and a second summary gets its own sheet name', async () => {
    const { state, doc } = salesBook();
    const input = await openPanel(state);
    const request = simplePivotRequest(0, null, 2, 'count');
    expect(input.create(request)).toMatchObject({ ok: true, sheetName: 'Pivot Table' });
    expect(input.create(request)).toMatchObject({ ok: true, sheetName: 'Pivot Table (2)' });
    expect(doc.sheetCount).toBe(3);

    state.undo(state.activeTab!);
    state.undo(state.activeTab!);
    expect(doc.sheetCount).toBe(1);
  });

  it('opens a new unsaved spreadsheet tab for a CSV source', async () => {
    const state = new AppState();
    state.addTab(
      'people.csv',
      LosslessDocument.fromBytes(utf8('region,amount\nEast,10\nWest,5\nEast,2.5\n')),
      null,
    );
    const input = await openPanel(state);
    const outcome = input.create(simplePivotRequest(0, null, 1, 'sum'));
    expect(outcome).toEqual({ ok: true, sheetName: 'Pivot Table', ignored: 0 });

    expect(state.tabs).toHaveLength(2);
    const tab = state.activeTab!;
    expect(tab.name).toBe('people-Pivot Table.rsf');
    const book = tab.doc as RsfDocument;
    expect(book.isDirty).toBe(true);
    expect(book.getSheetDisplayValue(book.activeSheetId, 0, 0)).toBe('Sum of amount');
    expect(book.getSheetDisplayValue(book.activeSheetId, 2, 0)).toBe('East');
    expect(book.getSheetDisplayValue(book.activeSheetId, 2, 1)).toBe('12.5');
    // The amounts were written with one decimal place, so the sums show one.
    expect(book.getSheetDisplayValue(book.activeSheetId, 3, 1)).toBe('5.0');
    expect(book.getSheetDisplayValue(book.activeSheetId, 4, 1)).toBe('17.5');
    expect(book.activeSheet.getStyle(4, 0)).toMatchObject({ bold: true });
  });

  it('reports the chosen fields as an error, and adds no sheet, when they clash', async () => {
    const { state, doc } = salesBook();
    const input = await openPanel(state);
    expect(input.create(simplePivotRequest(0, 0, 2, 'sum'))).toEqual({
      ok: false,
      error: { code: 'sameField', params: {} },
    });
    expect(doc.sheetCount).toBe(1);
  });

  it('reports an empty sheet as having no columns', async () => {
    const state = new AppState();
    state.addTab('empty.rsf', RsfDocument.blank('empty.rsf'), null);
    const input = await openPanel(state);
    expect(input.columns).toEqual([]);
    expect(input.create(simplePivotRequest(0, null, 0, 'sum'))).toEqual({
      ok: false,
      error: { code: 'noColumns', params: {} },
    });
  });
});

describe('Data > Pivot Table… on a pivot table sheet', () => {
  const byRegion = simplePivotRequest(0, null, 2, 'sum');

  /** The displayed text of the top-left `rows` by `cols` cells of the active sheet. */
  function block(doc: RsfDocument, rows: number, cols: number): string[][] {
    return Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => readActive(doc, r, c)),
    );
  }

  it('reopens on the pivot table sheet with the settings it was made with', async () => {
    const { state, doc } = salesBook();
    const created = await openPanel(state);
    expect(created.initial).toBeNull();
    expect(created.update).toBeNull();
    created.create(byRegion);
    const pivotId = doc.activeSheetId;

    const reopened = await openPanel(state);
    expect(doc.activeSheetId).toBe(pivotId);
    expect(reopened.initial).toEqual(byRegion);
    expect(reopened.columns).toEqual(['region', 'item', 'amount']);
    expect(reopened.update).not.toBeNull();
  });

  it('rebuilds the sheet from the current data, and one undo brings back its values and settings', async () => {
    const { state, doc } = salesBook();
    const sourceId = doc.activeSheetId;
    (await openPanel(state)).create(byRegion);
    // After the summary was made, the second West pen changes from 50 to 500.
    doc.setCellOn(sourceId, 2, 2, '500');

    const panel = await openPanel(state);
    const average = simplePivotRequest(0, null, 2, 'average');
    expect(panel.update!(average)).toEqual({
      ok: true,
      sheetName: 'Pivot Table',
      ignored: 1,
      mode: 'updated',
    });
    const averaged = [
      ['Average of amount', ''],
      ['region', 'amount'],
      ['East', '612.50'],
      ['West', '500.00'],
      ['Total', '575.00'],
    ];
    expect(block(doc, 5, 2)).toEqual(averaged);

    state.undo(state.activeTab!);
    expect(block(doc, 5, 2)).toEqual([
      ['Sum of amount', ''],
      ['region', 'amount'],
      ['East', '1,225'],
      ['West', '50'],
      ['Total', '1,275'],
    ]);
    expect((await openPanel(state)).initial).toEqual(byRegion);

    state.redo(state.activeTab!);
    expect(block(doc, 5, 2)).toEqual(averaged);
    expect((await openPanel(state)).initial).toEqual(average);

    // The same settings over the same data change nothing, and the panel says so.
    expect(panel.update!(average)).toEqual({
      ok: true,
      sheetName: 'Pivot Table',
      ignored: 1,
      mode: 'unchanged',
    });
  });

  it('grows the sheet for a larger summary, and clears what a smaller one no longer needs', async () => {
    const { state, doc } = salesBook();
    const sourceId = doc.activeSheetId;
    (await openPanel(state)).create(byRegion);
    const pivotId = doc.activeSheetId;
    // Thirty more items, each once in the East: more columns than a new sheet starts with.
    for (let i = 1; i <= 30; i++) {
      doc.setCellOn(sourceId, 4 + i, 0, 'East');
      doc.setCellOn(sourceId, 4 + i, 1, `item ${i}`);
      doc.setCellOn(sourceId, 4 + i, 2, '1');
    }

    const panel = await openPanel(state);
    const byItem = simplePivotRequest(0, 1, 2, 'sum');
    expect(panel.update!(byItem)).toEqual({
      ok: true,
      sheetName: 'Pivot Table',
      ignored: 1,
      mode: 'updated',
    });
    expect(doc.activeSheetId).toBe(pivotId);
    expect(doc.sheetById(pivotId)!.columnCount).toBe(34);
    expect(readActive(doc, 1, 0)).toBe('region');
    expect(readActive(doc, 1, 2)).toBe('item 1');
    expect(readActive(doc, 1, 33)).toBe('Total');
    expect(readActive(doc, 2, 33)).toBe('1,255');
    expect(readActive(doc, 4, 33)).toBe('1,305');

    expect(panel.update!(byRegion)).toEqual({
      ok: true,
      sheetName: 'Pivot Table',
      ignored: 1,
      mode: 'updated',
    });
    expect(block(doc, 5, 3)).toEqual([
      ['Sum of amount', '', ''],
      ['region', 'amount', ''],
      ['East', '1,255', ''],
      ['West', '50', ''],
      ['Total', '1,305', ''],
    ]);
    expect(readActive(doc, 4, 33)).toBe('');
    // The formatting of the wider summary goes with it.
    expect(doc.activeSheet.getStyle(4, 33)).toBeNull();
    expect(doc.activeSheet.getStyle(4, 1)).toMatchObject({ bold: true });
  });

  it('says so when the source sheet is gone, and leaves the pivot table as it was', async () => {
    const { state, doc } = salesBook();
    const sourceId = doc.activeSheetId;
    (await openPanel(state)).create(byRegion);
    const panel = await openPanel(state);

    expect(state.deleteSheet(state.activeTab!, sourceId)).toBe(true);
    expect(panel.update!(byRegion)).toEqual({ ok: false, error: { code: 'sourceMissing', params: {} } });
    expect(block(doc, 5, 2)).toEqual([
      ['Sum of amount', ''],
      ['region', 'amount'],
      ['East', '1,225'],
      ['West', '50'],
      ['Total', '1,275'],
    ]);
    expect((await openPanel(state)).update).toBeNull();
  });

  it('rebuilds a summary of a CSV tab on its spreadsheet tab, and leaves the CSV tab alone', async () => {
    const state = new AppState();
    const csvTab = state.addTab(
      'people.csv',
      LosslessDocument.fromBytes(utf8('region,amount\nEast,10\nWest,5\nEast,2.5\n')),
      null,
    );
    (await openPanel(state)).create(simplePivotRequest(0, null, 1, 'sum'));
    const book = state.activeTab!.doc as RsfDocument;
    // After the summary was made, the West amount changes from 5 to 50.
    state.editCell(csvTab, 2, 1, '50');

    const panel = await openPanel(state);
    expect(panel.update).not.toBeNull();
    expect(panel.update!(simplePivotRequest(0, null, 1, 'sum'))).toEqual({
      ok: true,
      sheetName: 'Pivot Table',
      ignored: 0,
      mode: 'updated',
    });
    expect([0, 1, 2, 3, 4].map((r) => [0, 1].map((c) => readActive(book, r, c)))).toEqual([
      ['Sum of amount', ''],
      ['region', 'amount'],
      ['East', '12.5'],
      ['West', '50.0'],
      ['Total', '62.5'],
    ]);
    expect(state.tabs).toHaveLength(2);
    expect(csvTab.doc.rowCount).toBe(4);
  });
});

describe('Data > Pivot Table…: richer summaries', () => {
  /** Sales with a date, a region, an item and an amount. */
  function datedBook(): { state: AppState; doc: RsfDocument } {
    const state = new AppState();
    const doc = RsfDocument.blank('dated.rsf');
    const rows = [
      ['date', 'region', 'item', 'amount'],
      ['2025-01-10', 'East', 'pen', '1000'],
      ['2025-01-20', 'East', 'ink', '200'],
      ['2025-02-05', 'West', 'pen', '300'],
      ['2025-02-06', 'East', 'pen', '4000'],
      ['2025-03-01', 'West', 'ink', '50'],
    ];
    rows.forEach((row, r) => row.forEach((value, c) => doc.setCell(r, c, value)));
    state.addTab('dated.rsf', doc, null);
    return { state, doc };
  }

  it('tells the panel which fields hold dates or numbers and how many data rows there are', async () => {
    const { state } = datedBook();
    const input = await openPanel(state);
    expect(input.dateFields).toEqual([true, false, false, false]);
    expect(input.numberFields).toEqual([false, false, false, true]);
    expect(input.sourceRows).toBe(5);
  });

  it('lists a field’s labels for a filter, grouped as asked', async () => {
    const { state } = datedBook();
    const input = await openPanel(state);
    expect(input.filterLabels(1, null)).toEqual({ labels: ['East', 'West'], truncated: false });
    expect(input.filterLabels(0, 'month')).toEqual({
      labels: ['2025-01', '2025-02', '2025-03'],
      truncated: false,
    });
  });

  it('previews the summary as the sheet would show it, and writes nothing', async () => {
    const { state, doc } = datedBook();
    const input = await openPanel(state);
    const preview = input.preview({
      ...simplePivotRequest(1, null, 3, 'sum'),
      filters: [{ field: 2, dateGroup: null, exclude: ['ink'] }],
    });
    expect(preview).toEqual({
      ok: true,
      rows: [
        ['Sum of amount'],
        ['Filtered by item.'],
        ['region', 'amount'],
        ['East', '5,000'],
        ['West', '300'],
        ['Total', '5,300'],
      ],
      kinds: ['title', 'note', 'header', 'body', 'body', 'total'],
      labelCols: 1,
      totalRows: 6,
      totalCols: 2,
      summarizedRows: 3,
      sourceRows: 5,
      ignored: 0,
    });
    expect(doc.sheetCount).toBe(1);
    expect(input.preview(simplePivotRequest(1, 1, 3, 'sum'))).toEqual({
      ok: false,
      error: { code: 'sameField', params: {} },
    });
  });

  it('nests row fields with subtotals, groups dates, and lays several values out under each column', async () => {
    const { state, doc } = datedBook();
    const input = await openPanel(state);
    const request: PivotRequest = {
      ...simplePivotRequest(1, null, 3, 'sum'),
      rows: [
        { field: 1, dateGroup: null },
        { field: 2, dateGroup: null },
      ],
      column: { field: 0, dateGroup: 'quarter' },
      values: [
        { field: 3, aggregation: 'sum', showAs: 'value' },
        { field: 3, aggregation: 'count', showAs: 'value' },
      ],
    };
    expect(input.create(request)).toMatchObject({ ok: true });
    expect(
      Array.from({ length: 10 }, (_, r) => Array.from({ length: 6 }, (_, c) => readActive(doc, r, c))),
    ).toEqual([
      ['Sum of amount, Count of amount by date (Quarter)', '', '', '', '', ''],
      ['', '', '2025-Q1', '', 'Total', ''],
      ['region', 'item', 'Sum of amount', 'Count of amount', 'Sum of amount', 'Count of amount'],
      ['East', 'ink', '200', '1', '200', '1'],
      ['', 'pen', '5,000', '2', '5,000', '2'],
      ['East Total', '', '5,200', '3', '5,200', '3'],
      ['West', 'ink', '50', '1', '50', '1'],
      ['', 'pen', '300', '1', '300', '1'],
      ['West Total', '', '350', '2', '350', '2'],
      ['Total', '', '5,550', '5', '5,550', '5'],
    ]);
  });

  it('formats the new sheet: bold headings and totals, rules, number formats, and frozen headers', async () => {
    const { state, doc } = datedBook();
    const input = await openPanel(state);
    input.create({
      ...simplePivotRequest(1, null, 3, 'sum'),
      values: [
        { field: 3, aggregation: 'sum', showAs: 'value' },
        { field: 3, aggregation: 'sum', showAs: 'percentOfTotal' },
      ],
    });
    const sheet = doc.activeSheet;
    expect(sheet.getStyle(0, 0)).toEqual({ bold: true });
    expect(sheet.getStyle(1, 1)).toMatchObject({
      bold: true,
      horizontalAlign: 'right',
      borderBottom: '#8c8c8c',
    });
    expect(sheet.getStyle(2, 1)).toEqual({ numberFormat: { kind: 'number', decimals: 0, thousands: true } });
    expect(sheet.getStyle(2, 2)).toEqual({
      numberFormat: { kind: 'percent', decimals: 1, thousands: false },
    });
    expect(sheet.getStyle(4, 0)).toMatchObject({ bold: true, borderTop: '#8c8c8c' });
    expect(readActive(doc, 2, 2)).toBe('93.7%');
    expect(state.activeTab!.freeze).toEqual({ rows: 2, cols: 1 });
    // Undoing the new sheet takes its formatting with it.
    state.undo(state.activeTab!);
    expect(doc.sheetCount).toBe(1);
  });
});
