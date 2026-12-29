// @vitest-environment jsdom
// SPDX-License-Identifier: MIT
/** `GETPIVOTDATA` on the app's own pivot table sheets, and on those of a file while its cells move. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type PivotDialogInput, type UiPort } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { PivotRequest } from '../../../src/core/pivot';
import type { PivotBlock } from '../../../src/core/pivot/block';
import { RsfDocument } from '../../../src/core/rsf/document';

const SALES = [
  ['region', 'item', 'day', 'amount'],
  ['East', 'pen', '2026-01-05', '1200'],
  ['West', 'pen', '2026-01-09', '50'],
  ['East', 'ink', '2026-02-01', '25'],
  ['West', '', '2026-02-11', '75'],
];

const FULL: PivotRequest = {
  rows: [
    { field: 0, dateGroup: null },
    { field: 1, dateGroup: null },
  ],
  column: { field: 2, dateGroup: 'month' },
  values: [
    { field: 3, aggregation: 'sum', showAs: 'value' },
    { field: 3, aggregation: 'count', showAs: 'value' },
  ],
  filters: [],
  sort: 'labelAsc',
  limit: null,
  subtotals: true,
  totals: true,
};

/** A workbook with a pivot table sheet, and what a formula beside it gives. */
async function pivotOf(
  request: PivotRequest,
): Promise<{ doc: RsfDocument; asks: (formula: string) => string }> {
  const state = new AppState();
  const doc = RsfDocument.blank('sales.rsf');
  SALES.forEach((row, r) => row.forEach((value, c) => doc.setCell(r, c, value)));
  const source = doc.activeSheet;
  state.addTab('sales.rsf', doc, null);
  let panel: PivotDialogInput | null = null;
  const ui = {
    showPivot: vi.fn(async (input: PivotDialogInput) => {
      panel = input;
    }),
    notify: vi.fn(),
  } as unknown as UiPort;
  await new Commands(state, ui, document).run('data.pivotTable');
  panel!.create(request);
  const name = doc.activeSheet.name;
  doc.setActiveSheetId(source.id);
  const asks = (formula: string): string => {
    doc.setCell(20, 0, formula.replaceAll('HERE', `'${name}'!A1`));
    return doc.getDisplayValue(20, 0);
  };
  return { doc, asks };
}

describe.each(['en', 'ja'] as const)('a pivot table sheet of the app in %s', (locale) => {
  beforeEach(() => setLocale(locale));

  it('gives groups, subtotals and totals by the names in its cells and in its source', async () => {
    const { doc, asks } = await pivotOf(FULL);
    const pivot = doc.sheets.find(({ pivot }) => pivot)!;
    const [sum, count] = [2, 3].map((col) => pivot.getValue(2, col));
    expect([
      asks('=GETPIVOTDATA("amount",HERE)'),
      asks(`=GETPIVOTDATA("${count}",HERE)`),
      asks(`=GETPIVOTDATA("${sum}",HERE,"region","East")`),
      asks('=GETPIVOTDATA("amount",HERE,"region","East","item","ink")'),
      asks(`=GETPIVOTDATA("amount",HERE,"region","West","item","${pivot.getValue(7, 1)}")`),
      asks('=GETPIVOTDATA("amount",HERE,"region","West","item","pen","day","2026-01")'),
      asks('=GETPIVOTDATA("amount",HERE,"day","2026-02")'),
      asks('=GETPIVOTDATA("amount",HERE,"region","West","item","pen","day","2026-02")'),
      asks('=GETPIVOTDATA("amount",HERE,"region","North")'),
      asks('=GETPIVOTDATA("amount",A1)'),
    ]).toEqual(['1350', '4', '1225', '25', '75', '50', '100', '0', '#REF!', '#REF!']);
  });

  it('names a single value by the title or the header', async () => {
    const { doc, asks } = await pivotOf({ ...FULL, column: null, values: [FULL.values[0]], totals: false });
    const title = doc.sheets.find(({ pivot }) => pivot)!.getValue(0, 0);
    expect(asks(`=GETPIVOTDATA("${title}",HERE,"region","East")`)).toBe('1225');
    expect(asks('=GETPIVOTDATA("amount",HERE)')).toBe('#REF!');
  });

  it('has none once its cells were changed', async () => {
    const { doc, asks } = await pivotOf(FULL);
    const pivot = doc.sheets.find(({ pivot }) => pivot)!;
    expect(asks('=GETPIVOTDATA("amount",HERE)')).toBe('1350');
    const home = doc.activeSheetId;
    doc.setActiveSheetId(pivot.id);
    doc.setCell(3, 0, 'South');
    doc.setActiveSheetId(home);
    expect(asks('=GETPIVOTDATA("amount",HERE)')).toBe('#REF!');
  });
});

describe('a pivot table of a file', () => {
  beforeAll(() => setLocale('en'));

  const BLOCK: PivotBlock = {
    ...{ top: 2, left: 0, bottom: 4, right: 1 },
    values: [['Sum of n', 'n']],
    rowFields: [['k']],
    columnFields: [],
    rows: [null, { items: ['a'] }, { items: [] }],
    columns: [null, { items: [] }],
  };

  it('is found where its cells are after each edit, and again when that is undone', () => {
    const state = new AppState();
    const doc = RsfDocument.empty('a.rsf', 12, 6);
    const tab = state.addTab('a.rsf', doc, null);
    [
      ['k', 'n'],
      ['a', '7'],
      ['Total', '8'],
    ].forEach((row, r) => row.forEach((value, c) => doc.setCell(r + 2, c, value)));
    doc.setCell(0, 0, '=GETPIVOTDATA("n",A3,"k","a")&"/"&GETPIVOTDATA("n",A3)');
    doc.setPivotBlocksOn(undefined, [BLOCK]);
    const shown = (): string => doc.getDisplayValue(0, doc.activeSheet.getValue(0, 0) === '' ? 1 : 0);
    expect(shown()).toBe('7/8');

    const steps: ReadonlyArray<readonly [edit: () => boolean, after: string]> = [
      [() => state.insertRows(tab, 1, 2), '7/8'],
      [() => state.insertCols(tab, 0, 1), '7/8'],
      [() => state.moveAxis(tab, 'row', 4, 3, 9), '7/8'],
      [() => state.deleteRows(tab, 7, 1), '#REF!'],
    ];
    for (const [edit, after] of steps) {
      const before = [shown(), doc.activeSheet.pivotBlocks];
      expect(edit()).toBe(true);
      expect(shown()).toBe(after);
      state.undo(tab);
      expect([shown(), doc.activeSheet.pivotBlocks]).toEqual(before);
      state.redo(tab);
      expect(shown()).toBe(after);
    }
  });
});
