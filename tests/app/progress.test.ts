// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Non-blocking large operations: heavy read/prepare phases run in cooperative
 * time slices (never one long unbroken main-thread loop) and the loading UI
 * reports a numeric percentage, with 100% never shown while work remains.
 * Large paste / insertion progress lives in insert-cells.test.ts; Replace All
 * progress in search tests; multi-column auto-fit in autofit.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, LARGE_OP_CELLS, type FilterDialogResult, type UiPort } from '../../src/app/commands';
import { t } from '../../src/app/i18n';
import { DEFAULT_CSV_EXPORT_OPTIONS } from '../../src/core/interchange/csv-export';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import { compileQuery } from '../../src/core/search';
import { KEEP_SAVE_OPTIONS } from '../../src/core/csv/serializer';
import { doc } from '../helpers';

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
    chooseInsertShift: vi.fn(async () => null),
    confirmFlashFill: vi.fn(async () => false),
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

function busyLabels(ui: UiPort): Array<string | null> {
  return (ui.setBusy as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as string | null);
}

function percentValues(labels: Array<string | null>): number[] {
  return labels
    .filter((l): l is string => typeof l === 'string')
    .map((l) => /\((\d+)%/.exec(l) ?? /(\d+)%/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]));
}

/** Numeric progress argument passed alongside the label, when present. */
function progressValues(ui: UiPort): number[] {
  return (ui.setBusy as ReturnType<typeof vi.fn>).mock.calls
    .map((c) => c[1])
    .filter((p): p is number => typeof p === 'number');
}

/** A CSV document large enough to cross the large-operation threshold. */
function largeCsv(): string {
  // 5,000 rows × 6 columns = 30,000 cells > LARGE_OP_CELLS.
  expect(5_000 * 6).toBeGreaterThan(LARGE_OP_CELLS);
  return Array.from({ length: 5_000 }, (_, r) => `r${r},b,c,d,e,f`).join('\n') + '\n';
}

describe('CSV → RSF conversion progress', () => {
  it('the explicit Convert command scans in slices with a percentage label', async () => {
    const ui = stubUi();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('big.csv', doc(largeCsv()), null);
    await commands.run('sheet.convert');
    // A new RSF tab with identical values; the source CSV tab is untouched.
    expect(state.tabs).toHaveLength(2);
    expect(state.tabs[1].doc.kind).toBe('rsf');
    expect(state.tabs[1].doc.getValue(4_999, 0)).toBe('r4999');
    expect(tab.doc.kind).toBe('csv');
    const labels = busyLabels(ui);
    const percents = percentValues(labels);
    expect(percents.length).toBeGreaterThan(0);
    for (const p of percents) {
      expect(p).toBeLessThan(100); // 100% never shows while work remains
    }
    expect(labels[labels.length - 1]).toBeNull();
    // The determinate progress bar's numeric value matches the labels' text.
    expect(progressValues(ui)).toEqual(percents);
  });

  it('an implicit (in-place) conversion of a large document also reports progress', async () => {
    const ui = stubUi();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('big.csv', doc(largeCsv()), null);
    const converted = await commands.ensureRsf(tab, 'structure');
    expect(converted).not.toBeNull();
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.doc.getValue(123, 0)).toBe('r123');
    const percents = percentValues(busyLabels(ui));
    expect(percents.length).toBeGreaterThan(0);
    expect(busyLabels(ui)[busyLabels(ui).length - 1]).toBeNull();
    expect(progressValues(ui)).toEqual(percents);
  });

  it('declining the conversion shows no loading UI and changes nothing', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('big.csv', doc(largeCsv()), null);
    expect(await commands.ensureRsf(tab, 'structure')).toBeNull();
    expect(tab.doc.kind).toBe('csv');
    expect(busyLabels(ui)).toHaveLength(0);
  });
});

describe('RSF save and compression progress', () => {
  function largeRsfTab(state: AppState) {
    const rcsv = RsfDocument.empty('big.rsf', 5_000, 6);
    for (let r = 0; r < 5_000; r += 7) {
      rcsv.setCell(r, 2, `value ${r}`);
    }
    const tab = state.addTab('big.rsf', rcsv, null);
    tab.rsfSaveExplained = true;
    return tab;
  }

  it('saving shows a sliced serialization percentage, then a distinct compression phase', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    const ui = stubUi();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = largeRsfTab(state);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    const labels = busyLabels(ui);
    // Phase 1: percentage progress while collecting cells.
    const serializePrefix = t('loading.savingSerialize', { name: 'big.rsf', pct: 999 }).split('999')[0];
    const serialize = labels.filter((l) => typeof l === 'string' && l.startsWith(serializePrefix));
    expect(percentValues(labels).length).toBeGreaterThan(0);
    expect(serialize.length).toBeGreaterThan(0);
    // Phase 2: the labeled compression step (honestly indeterminate).
    expect(labels).toContain(t('loading.savingCompress', { name: 'big.rsf' }));
    // The indicator is dismissed only at the end.
    expect(labels[labels.length - 1]).toBeNull();
    expect(tab.doc.isDirty).toBe(false);
    // Phase 1 reports a determinate progress bar value; phase 2 (compression)
    // has no honest percentage, so it carries no numeric progress argument.
    expect(progressValues(ui)).toEqual(percentValues(labels));
    const compressCall = (ui.setBusy as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === t('loading.savingCompress', { name: 'big.rsf' }),
    );
    expect(compressCall?.[1]).toBeUndefined();
  });
});

describe('progress percentages never reach 100% early', () => {
  it('CSV export of a large RSF document floors its percentage below 100', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    const ui = stubUi({ chooseExportCsv: vi.fn(async () => DEFAULT_CSV_EXPORT_OPTIONS) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const rsf = RsfDocument.empty('big.rsf', 5_000, 6);
    for (let r = 0; r < 5_000; r += 3) {
      rsf.setCell(r, 1, `text ${r}`);
    }
    const tab = state.addTab('big.rsf', rsf, null);
    tab.rsfSaveExplained = true;
    expect(await commands.exportCsv(tab)).toBe(true);
    const percents = percentValues(busyLabels(ui));
    expect(percents.length).toBeGreaterThan(0);
    for (const p of percents) {
      expect(p).toBeLessThan(100);
    }
    expect(progressValues(ui)).toEqual(percents);
  });

  it('Replace All floors its scan percentage below 100', async () => {
    const ui = stubUi();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    state.addTab('big.csv', doc(largeCsv()), null);
    const query = compileQuery({ text: 'r49', matchCase: true, regex: false });
    const { count } = await commands.replaceAll(query, 'z49');
    expect(count).toBeGreaterThan(0);
    const percents = percentValues(busyLabels(ui));
    expect(percents.length).toBeGreaterThan(0);
    for (const p of percents) {
      expect(p).toBeLessThan(100);
    }
    expect(progressValues(ui)).toEqual(percents);
  });

  it('Replace All across the whole workbook reports determinate progress', async () => {
    const ui = stubUi();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const rows = 6_000; // above the scheduler's per-slice cap, so a mid-scan yield occurs
    const rsf = RsfDocument.empty('big.rsf', rows, 2);
    for (let r = 0; r < rows; r += 1) {
      rsf.setCell(r, 0, `r${r}`);
    }
    rsf.markSaved();
    state.addTab('big.rsf', rsf, null);
    const query = compileQuery({ text: 'r49', matchCase: true, regex: false });
    const { count } = await commands.replaceAll(query, 'z49', 'workbook');
    expect(count).toBeGreaterThan(0);
    const percents = percentValues(busyLabels(ui));
    expect(percents.length).toBeGreaterThan(0);
    expect(progressValues(ui)).toEqual(percents);
  });
});

describe('Filter and worksheet-duplication progress', () => {
  it('the distinct-value scan and the hidden-row evaluation both report determinate progress for a large range', async () => {
    const applied: FilterDialogResult = {
      action: 'apply',
      headerRow: true,
      column: {
        col: 1,
        join: 'and',
        conditions: [{ kind: 'text', op: 'contains', value: '' }],
        values: null,
      },
    };
    const ui = stubUi({ chooseFilter: vi.fn(async () => applied) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const rows = 21_000; // filter progress is gated on row count alone, above LARGE_OP_CELLS
    const rsf = RsfDocument.empty('big.rsf', rows, 2);
    rsf.setCell(0, 0, 'name');
    rsf.setCell(0, 1, 'qty');
    for (let r = 1; r < rows; r += 250) {
      rsf.setCell(r, 1, String(r % 20));
    }
    rsf.markSaved();
    const tab = state.addTab('big.rsf', rsf, null);
    state.setSelection(tab, { row: 0, col: 1 }, { row: rows - 1, col: 1 });
    expect(await commands.filterDialog(tab)).toBe(true);
    const percents = percentValues(busyLabels(ui));
    expect(percents.length).toBeGreaterThan(0);
    // Both the value-collection scan and the hidden-row evaluation pass a
    // determinate progress value alongside their percentage label.
    expect(progressValues(ui)).toEqual(percents);
  });

  it('duplicating a large worksheet reports determinate progress', async () => {
    const ui = stubUi({ promptSheetName: vi.fn(async () => ({ name: 'Copy', kind: 'grid' as const })) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const rows = 5_000;
    const rsf = RsfDocument.empty('big.rsf', rows, 6); // 30,000 cells > LARGE_OP_CELLS
    for (let r = 0; r < rows; r += 7) {
      rsf.setCell(r, 2, `value ${r}`);
    }
    rsf.markSaved();
    state.addTab('big.rsf', rsf, null);
    await commands.run('worksheet.duplicate');
    expect(rsf.sheetCount).toBe(2);
    const percents = percentValues(busyLabels(ui));
    expect(percents.length).toBeGreaterThan(0);
    expect(progressValues(ui)).toEqual(percents);
  });
});
