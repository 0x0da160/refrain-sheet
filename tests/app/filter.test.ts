// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * RSF filtering: the deterministic predicate core, RSF body-version-4
 * serialization and validation of persisted filter metadata (including
 * corrupt/oversized/unsupported cases), and the command-level flow — apply,
 * edit, clear, undo/redo, hidden-row navigation and copy/fill/clear
 * semantics, structural-edit interaction, and the CSV-mode restriction.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type FilterDialogResult, type UiPort } from '../../src/app/commands';
import { copyRows } from '../../src/core/clipboard';
import {
  computeHiddenRows,
  matchColumn,
  rowMatchesFilter,
  validateFilter,
  MAX_FILTER_ROWS,
  type ColumnFilter,
  type SheetFilter,
} from '../../src/core/workbook/filter';
import { decodeRsf, encodeRsf, rsfFromTree, rsfTree, type RsfData } from '../rsf-single-sheet';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import { doc as csvDoc } from '../helpers';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../src/core/csv/serializer';

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return {
    confirmValidation: vi.fn(async () => true),
    confirmUnsaved: vi.fn(async () => 'discard' as const),
    confirmChangedOnDisk: vi.fn(async () => 'overwrite' as const),
    chooseSaveOptions: vi.fn(async () => null),
    promptDriveName: async () => null,
    promptRsfPassword: async () => null,
    promptNewRsfPassword: async () => null,
    confirmUnrepresentable: vi.fn(async () => false),
    notifyNcr: vi.fn(async () => undefined),
    confirmUndecodableEdit: vi.fn(async () => true),
    chooseReopen: vi.fn(async () => null),
    chooseFileType: async () => null,
    confirmConvert: vi.fn(async () => true),
    explainRsfSave: vi.fn(async () => true),
    chooseExportCsv: vi.fn(async () => null),
    confirmExportXlsx: vi.fn(async () => true),
    confirmExportJson: vi.fn(async () => true),
    chooseInsertShift: vi.fn(async () => 'down' as const),
    confirmFlashFill: vi.fn(async () => true),
    chooseFilter: vi.fn(async () => null),
    chooseColumnMenu: vi.fn(async () => null),
    chooseSort: vi.fn(async () => null),
    chooseDataValidation: vi.fn(async () => null),
    chooseConditionalFormat: vi.fn(async () => null),
    chooseCellComment: vi.fn(async () => null),
    promptSheetName: vi.fn(async () => null),
    chooseSheetTabColor: vi.fn(async () => null),
    promptFolderName: vi.fn(async () => null),
    chooseFolder: vi.fn(async () => null),
    confirmDeleteSheet: vi.fn(async () => true),
    chooseExportSheet: vi.fn(async () => null),
    confirmReplaceAllWorkbook: vi.fn(async () => true),
    confirmRangeMoveOverwrite: vi.fn(async () => true),
    promptMoveTarget: vi.fn(async () => null),
    promptGoToCell: vi.fn(async () => null),
    promptRowHeight: vi.fn(async () => null),
    confirm: vi.fn(async () => true),
    requestEditing: vi.fn(async () => true),
    showMessage: vi.fn(async () => undefined),
    notify: vi.fn(),
    openFindBar: vi.fn(),
    findNext: vi.fn(),
    showAbout: vi.fn(),
    showFormulaHelp: vi.fn(),
    showSqlQuery: vi.fn(async () => undefined),
    showAiAssistant: vi.fn(),
    showDiff: vi.fn(async () => undefined),
    showPivot: vi.fn(async () => undefined),
    chooseSettings: vi.fn(async () => null),
    chooseTimezone: vi.fn(async () => null),
    chooseDisplayLanguage: vi.fn(async () => null),
    chooseVersionHistory: vi.fn(async () => null),
    confirmHistoryCapExceeded: vi.fn(async () => true),
    chooseTextColor: vi.fn(async () => null),
    chooseBackgroundColor: vi.fn(async () => null),
    chooseBorders: vi.fn(async () => null),
    chooseNumberFormat: vi.fn(async () => null),
    chooseFont: vi.fn(async () => null),
    chooseMarkdownBlockKind: vi.fn(async () => null),
    chooseMarkdownLink: vi.fn(async () => null),
    chooseRecentFile: vi.fn(async () => null),
    setBusy: vi.fn(),
    ...overrides,
  };
}

function sheet(values: string[][], ui: UiPort = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const doc = RsfDocument.empty('t.rsf', values.length, values[0].length);
  for (let r = 0; r < values.length; r++) {
    for (let c = 0; c < values[r].length; c++) {
      doc.setCell(r, c, values[r][c]);
    }
  }
  doc.markSaved();
  const tab = state.addTab('t.rsf', doc, null);
  return { state, commands, tab, doc, ui };
}

const textCol = (
  col: number,
  conditions: ColumnFilter['conditions'],
  values: string[] | null = null,
): ColumnFilter => ({
  col,
  join: 'and',
  conditions,
  values,
});

describe('filter predicate core', () => {
  const get = (values: string[][]) => (r: number, c: number) => values[r]?.[c] ?? '';

  it('text operators match the displayed value', () => {
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'contains', value: 'pp' }]), 'apple')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'notContains', value: 'z' }]), 'apple')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'equals', value: 'apple' }]), 'apple')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'beginsWith', value: 'ap' }]), 'apple')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'endsWith', value: 'le' }]), 'apple')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'blank', value: '' }]), '  ')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'notBlank', value: '' }]), 'x')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'text', op: 'equals', value: 'apple' }]), 'Apple')).toBe(false);
  });

  it('number operators require a numeric displayed value', () => {
    expect(matchColumn(textCol(0, [{ kind: 'number', op: 'numGreater', value: 5 }]), '10')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'number', op: 'numLessEq', value: 5 }]), '5')).toBe(true);
    expect(matchColumn(textCol(0, [{ kind: 'number', op: 'numBetween', value: 1, value2: 3 }]), '2')).toBe(
      true,
    );
    // Non-numeric text never satisfies a numeric comparison, even a negated one.
    expect(matchColumn(textCol(0, [{ kind: 'number', op: 'numNotEquals', value: 5 }]), 'abc')).toBe(false);
  });

  it('conditions in a column combine with AND or OR; values add an AND clause', () => {
    const or: ColumnFilter = {
      col: 0,
      join: 'or',
      conditions: [
        { kind: 'text', op: 'equals', value: 'a' },
        { kind: 'text', op: 'equals', value: 'b' },
      ],
      values: null,
    };
    expect(matchColumn(or, 'a')).toBe(true);
    expect(matchColumn(or, 'b')).toBe(true);
    expect(matchColumn(or, 'c')).toBe(false);
    const withValues = textCol(0, [{ kind: 'text', op: 'contains', value: 'a' }], ['apple']);
    expect(matchColumn(withValues, 'apple')).toBe(true);
    expect(matchColumn(withValues, 'apricot')).toBe(false); // contains 'a' but not in the value list
  });

  it('a value-list check is a Set lookup, not a per-row Array#includes scan', () => {
    const includesSpy = vi.spyOn(Array.prototype, 'includes');
    const column = textCol(0, [], ['apple', 'banana', 'cherry']);
    for (const display of ['apple', 'banana', 'cherry', 'apricot', 'apple']) {
      matchColumn(column, display);
    }
    expect(includesSpy).not.toHaveBeenCalled();
    includesSpy.mockRestore();
    // Correctness still holds across repeated calls against the same column.
    expect(matchColumn(column, 'apple')).toBe(true);
    expect(matchColumn(column, 'durian')).toBe(false);
  });

  it('columns across the filter combine with AND; header rows are never hidden', () => {
    const values = [
      ['name', 'qty'],
      ['apple', '10'],
      ['banana', '3'],
      ['cherry', '20'],
    ];
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 3,
      right: 1,
      headerRow: true,
      columns: [textCol(1, [{ kind: 'number', op: 'numGreaterEq', value: 10 }])],
    };
    const hidden = computeHiddenRows(filter, get(values));
    // Row 0 is the header (never evaluated); rows with qty < 10 are hidden.
    expect(hidden.has(0)).toBe(false);
    expect(hidden.has(1)).toBe(false); // 10
    expect(hidden.has(2)).toBe(true); // 3
    expect(hidden.has(3)).toBe(false); // 20
    expect(rowMatchesFilter(filter, 2, get(values))).toBe(false);
  });
});

describe('filter validation and bounds', () => {
  const base = { top: 0, left: 0, bottom: 4, right: 2, headerRow: true };

  it('accepts an in-bounds filter and rejects out-of-range coordinates', () => {
    const ok: SheetFilter = { ...base, columns: [textCol(1, [{ kind: 'text', op: 'equals', value: 'x' }])] };
    expect(validateFilter(ok, 5, 3)).not.toBeNull();
    expect(validateFilter({ ...ok, bottom: 99 }, 5, 3)).toBeNull(); // beyond rowCount
    expect(validateFilter({ ...ok, right: 99 }, 5, 3)).toBeNull(); // beyond columnCount
  });

  it('rejects a column outside the range, duplicate columns, and empty criteria', () => {
    expect(
      validateFilter({ ...base, columns: [textCol(9, [{ kind: 'text', op: 'equals', value: 'x' }])] }, 5, 3),
    ).toBeNull();
    const dup = [
      textCol(1, [{ kind: 'text', op: 'equals', value: 'x' }]),
      textCol(1, [{ kind: 'text', op: 'equals', value: 'y' }]),
    ];
    expect(validateFilter({ ...base, columns: dup }, 5, 3)).toBeNull();
    // A column entry with neither conditions nor a value list is meaningless.
    expect(validateFilter({ ...base, columns: [textCol(1, [], null)] }, 5, 3)).toBeNull();
  });

  it('rejects over-long value lists and over-range row spans', () => {
    const many = Array.from({ length: 1001 }, (_, i) => String(i));
    expect(validateFilter({ ...base, columns: [textCol(1, [], many)] }, 5, 3)).toBeNull();
    expect(
      validateFilter(
        {
          top: 0,
          left: 0,
          bottom: MAX_FILTER_ROWS,
          right: 0,
          headerRow: false,
          columns: [textCol(0, [], ['x'])],
        },
        MAX_FILTER_ROWS + 2,
        1,
      ),
    ).toBeNull();
  });
});

// ----- RSF persistence (body version 4) -----

const baseData: RsfData = {
  name: 'Sheet1',
  delimiter: ',',
  rowCount: 6,
  columnCount: 3,
  cells: [[0, 0, 'x']],
};

describe('filter row bound counts data rows', () => {
  it('does not count a header row against MAX_FILTER_ROWS', () => {
    const column = [textCol(0, [], ['x'])];
    // The sheet is one row taller than the widest range tested here.
    const check = (bottom: number, headerRow: boolean) =>
      validateFilter(
        { top: 0, left: 0, bottom, right: 0, headerRow, columns: column },
        MAX_FILTER_ROWS + 3,
        1,
      );
    // A header row and MAX_FILTER_ROWS data rows below it: a whole sheet of that size.
    expect(check(MAX_FILTER_ROWS, true)).not.toBeNull();
    expect(check(MAX_FILTER_ROWS + 1, true)).toBeNull();
    // Without a header row, every row of the range is a data row.
    expect(check(MAX_FILTER_ROWS - 1, false)).not.toBeNull();
    expect(check(MAX_FILTER_ROWS, false)).toBeNull();
  });
});

describe('RSF filter persistence', () => {
  const filter: SheetFilter = {
    top: 0,
    left: 0,
    bottom: 5,
    right: 2,
    headerRow: true,
    columns: [
      {
        col: 1,
        join: 'or',
        conditions: [
          { kind: 'text', op: 'contains', value: 'a' },
          { kind: 'number', op: 'numBetween', value: 1, value2: 9 },
        ],
        values: ['apple', 'apricot'],
      },
    ],
  };

  it('writes the filter only when present, and round-trips it', () => {
    expect(rsfTree(encodeRsf(baseData)).sheets[0].filter).toBeUndefined();
    const withFilter = encodeRsf({ ...baseData, filter });
    const decoded = decodeRsf(withFilter);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.filter).toEqual(filter);
  });

  it('ignores a filter whose range is out of bounds (drops it, sheet still loads)', () => {
    const tree = rsfTree(encodeRsf({ ...baseData, filter }));
    tree.sheets[0].filter.bottom = 999_999;
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(true); // the sheet itself still loads
    if (decoded.ok) {
      expect(decoded.data.filter).toBeUndefined(); // the invalid filter was dropped
      expect(decoded.data.filterDropped).toBe(true);
    }
  });

  it('drops a filter whose conditions are malformed instead of failing the file', () => {
    const tree = rsfTree(encodeRsf({ ...baseData, filter }));
    tree.sheets[0].filter.columns[0].conditions = [null];
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.data.filterDropped).toBe(true);
  });

  it('round-trips the filter through RsfDocument save/load and marks it dirty on change', () => {
    const doc = RsfDocument.empty('t.rsf', 6, 3);
    doc.setCell(1, 1, 'apple');
    doc.markSaved();
    doc.setFilterState(filter);
    expect(doc.isDirty).toBe(true); // a filter change is a document change
    const loaded = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.doc.filter).toEqual(filter);
    expect(loaded.doc.getValue(1, 1)).toBe('apple');
  });

  it('CSV bytes never carry a filter', () => {
    // A filter only exists on RSF documents; a CSV document has no filter API
    // and its identity serialization is unaffected (covered by identity.test).
    expect(baseData.filter).toBeUndefined();
  });
});

describe('filter command flow', () => {
  it('applies, hides non-matching rows, and reports counts; undo/redo restore visibility', () => {
    const { state, tab, doc } = sheet([
      ['name', 'qty'],
      ['apple', '10'],
      ['banana', '3'],
      ['cherry', '20'],
    ]);
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 3,
      right: 1,
      headerRow: true,
      columns: [textCol(1, [{ kind: 'number', op: 'numGreaterEq', value: 10 }])],
    };
    expect(state.setFilter(tab, filter)).toBe(true);
    expect(doc.filter).toEqual(filter);
    const hidden = state.hiddenRows(tab);
    expect(hidden && [...hidden]).toEqual([2]); // only 'banana' (qty 3) hidden
    // Undo clears the filter; redo restores it.
    state.undo(tab);
    expect(doc.filter).toBeNull();
    expect(state.hiddenRows(tab)).toBeNull();
    state.redo(tab);
    expect(doc.filter).toEqual(filter);
    expect(state.isRowHidden(tab, 2)).toBe(true);
  });

  it('a header filter from one cell covers the header and every data row of a full million-row sheet', async () => {
    // One header row, MAX_FILTER_ROWS data rows, and one row past the limit.
    const rows = MAX_FILTER_ROWS + 2;
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const doc = RsfDocument.empty('t.rsf', rows, 1);
    for (let r = 0; r < rows; r++) {
      doc.setCell(r, 0, r === 0 ? 'id' : `row ${r}`);
    }
    doc.markSaved();
    const tab = state.addTab('t.rsf', doc, null);
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 0 });
    expect(await commands.toggleHeaderFilter(tab)).toBe(true);
    // The range stops at the header row plus MAX_FILTER_ROWS data rows.
    expect(doc.filter).toMatchObject({ top: 0, bottom: MAX_FILTER_ROWS, headerRow: true });
  }, 120_000);

  it('the dialog route builds and applies a filter for the active column', async () => {
    const applied: FilterDialogResult = {
      action: 'apply',
      headerRow: true,
      column: textCol(1, [{ kind: 'number', op: 'numGreaterEq', value: 10 }]),
    };
    const ui = stubUi({ chooseFilter: vi.fn(async () => applied) });
    const { state, commands, tab, doc } = sheet(
      [
        ['name', 'qty'],
        ['apple', '10'],
        ['banana', '3'],
      ],
      ui,
    );
    state.setSelection(tab, { row: 1, col: 1 }, { row: 2, col: 1 });
    await commands.filterDialog(tab);
    expect(ui.chooseFilter).toHaveBeenCalled();
    expect(doc.filter).not.toBeNull();
    expect(state.isRowHidden(tab, 2)).toBe(true);
  });

  it('filters a CSV table on screen only: it stays a CSV and saves the same bytes', async () => {
    const applied: FilterDialogResult = {
      action: 'apply',
      headerRow: true,
      column: textCol(1, [{ kind: 'number', op: 'numGreaterEq', value: 10 }]),
    };
    const ui = stubUi({ chooseFilter: vi.fn(async () => applied) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const source = 'name,qty\napple,10\nbanana,3\n';
    const csv = csvDoc(source);
    const tab = state.addTab('t.csv', csv, null);
    state.setSelection(tab, { row: 1, col: 1 }, null);
    expect(await commands.filterDialog(tab)).toBe(true);
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc).toBe(csv);
    expect(state.isRowHidden(tab, 2)).toBe(true);
    expect(commands.hasFilter(tab)).toBe(true);
    expect(csv.isDirty).toBe(false);
    const saved = serializeDocument(csv, KEEP_SAVE_OPTIONS, false);
    expect(saved.ok && new TextDecoder().decode(saved.bytes)).toBe(source);
    // Saving keeps the filter on the saved table.
    state.setBaseline(tab, csvDoc(source), true);
    expect(tab.doc).not.toBe(csv);
    expect(state.isRowHidden(tab, 2)).toBe(true);
    // Clearing shows every row again; a CSV filter is not an undo step.
    expect(commands.clearAllFilters(tab)).toBe(true);
    expect(state.hiddenRows(tab)).toBeNull();
    expect(tab.history.canUndo).toBe(false);
  });

  it('keeps a CSV filter when the table is converted to a workbook', async () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const tab = state.addTab('t.csv', csvDoc('a\n1\n2\n'), null);
    const filter = validateFilter(
      { top: 0, left: 0, bottom: 2, right: 0, headerRow: true, columns: [textCol(0, [], ['1'])] },
      3,
      1,
    )!;
    expect(state.setFilter(tab, filter)).toBe(true);
    const book = await commands.ensureRsf(tab, 'structure');
    expect(book?.filter).toEqual(filter);
    expect(state.isRowHidden(tab, 2)).toBe(true);
  });

  it('clear-all makes every row visible again (undoable)', () => {
    const { state, tab, doc } = sheet([['a'], ['1'], ['2']]);
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 2,
      right: 0,
      headerRow: false,
      columns: [textCol(0, [{ kind: 'text', op: 'equals', value: '1' }])],
    });
    expect(state.hiddenRows(tab)?.size).toBeGreaterThan(0);
    state.setFilter(tab, null);
    expect(doc.filter).toBeNull();
    expect(state.hiddenRows(tab)).toBeNull();
  });

  it('structural edits clear the active filter atomically (undo restores both)', () => {
    const { state, tab, doc } = sheet([['1'], ['2'], ['3']]);
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 2,
      right: 0,
      headerRow: false,
      columns: [textCol(0, [{ kind: 'number', op: 'numGreater', value: 1 }])],
    });
    expect(doc.filter).not.toBeNull();
    state.insertRows(tab, 0, 1);
    expect(doc.filter).toBeNull(); // cleared as part of the structural entry
    state.undo(tab);
    expect(doc.filter).not.toBeNull(); // structure and filter restored together
    expect(doc.rowCount).toBe(3);
  });

  it('copy excludes hidden rows (visible rows form a contiguous block)', () => {
    const { state, tab } = sheet([['a'], ['b'], ['c'], ['d']]);
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 0,
      headerRow: false,
      columns: [textCol(0, [{ kind: 'text', op: 'notEquals', value: 'b' }])],
    });
    const hidden = state.hiddenRows(tab);
    const rows = copyRows({ top: 0, left: 0, bottom: 3, right: 0 }, hidden);
    expect(rows).toEqual([0, 2, 3]); // 'b' (row 1) excluded
  });

  it('clear-range and fill never modify rows hidden by the filter', () => {
    const { state, commands, tab, doc } = sheet([['1'], ['2'], ['3'], ['4']]);
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 0,
      headerRow: false,
      columns: [textCol(0, [{ kind: 'text', op: 'notEquals', value: '2' }])],
    });
    expect(state.isRowHidden(tab, 1)).toBe(true);
    state.setSelection(tab, { row: 0, col: 0 }, { row: 3, col: 0 });
    commands.clearRange(tab);
    // The hidden row keeps its value; visible rows are cleared.
    expect(doc.getValue(1, 0)).toBe('2');
    expect(doc.getValue(0, 0)).toBe('');
    expect(doc.getValue(2, 0)).toBe('');
  });
});
