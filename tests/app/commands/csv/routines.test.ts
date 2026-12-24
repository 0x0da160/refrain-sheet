// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Routines through the command layer (knowledge/formats/csv-check-sheets.md,
 * decision 9): Save as Steps keeps the file's headings, a check sheet kept
 * on this device and save settings with the steps when asked; Run Steps
 * shows first the routine whose headings the file has, says what differs
 * from last time, and after the run saves in the routine's settings when
 * the user chooses it and opens Check Import with its check sheet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type CleanUpChoice, type UiPort } from '../../../../src/app/commands';
import { saveCsvCheck } from '../../../../src/app/saved-csv-checks';
import { getSavedCsvSteps, saveCsvSteps } from '../../../../src/app/saved-csv-steps';
import { AppState } from '../../../../src/app/state';
import type {
  CsvStepsRunDialogInput,
  CsvStepsSaveChoice,
  CsvStepsSaveDialogInput,
} from '../../../../src/app/ports/ui-port';
import type { CsvCheckSheet } from '../../../../src/core/csv/check';
import type { CsvSteps } from '../../../../src/core/csv/steps';
import { enc, utf8 } from '../../../support/helpers';
import { stubUi } from '../../../support/stub-ui';

const STAFF = 'id,name\r\n7, Ann \r\n12,Bob\r\n';

const CHECK: CsvCheckSheet = {
  name: 'Staff import',
  headerRow: true,
  file: {},
  columns: [{ column: { heading: 'name' }, required: true, unique: false, maxChars: 3 }],
};

const ROUTINE: CsvSteps = {
  name: 'Monthly',
  headerRow: true,
  steps: [{ tool: 'trim', columns: [{ heading: 'name' }] }],
  match: { headings: ['id', 'name'] },
  check: { ...CHECK, name: 'Monthly' },
  save: { encoding: 'shift_jis', bom: false, lineEndings: 'lf' },
};

async function open(bytes: Uint8Array, ui: UiPort) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const openImportCheck = vi.fn();
  commands.panelActions = { openImportCheck } as unknown as Commands['panelActions'];
  let written: Uint8Array | null = null;
  const handle = {
    kind: 'file',
    name: 'staff.csv',
    isSameEntry: async () => false,
    getFile: async () => new File([], 'staff.csv'),
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        written = new Uint8Array(data);
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  await commands.openFiles([{ name: 'staff.csv', bytes, handle, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, openImportCheck, saved: () => written };
}

const trimName: CleanUpChoice = { options: { tool: 'trim' }, keepFirstRow: true };

describe('saving steps as a routine', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  async function saveWith(routine: CsvStepsSaveChoice['routine'], source = utf8(STAFF)) {
    let shown: CsvStepsSaveDialogInput | null = null;
    const ui = stubUi({
      chooseCleanUp: vi.fn(async () => trimName),
      chooseCsvStepsToSave: vi.fn(async (input: CsvStepsSaveDialogInput) => {
        shown = input;
        return { to: 'device' as const, name: 'Monthly', picks: [0], routine };
      }),
    });
    const { state, commands, tab } = await open(source, ui);
    state.setSelection(tab, { row: 1, col: 1 });
    await commands.run('data.trimSpaces');
    await commands.run('data.saveSteps');
    return { shown: shown!, ui };
  }

  it('offers the headings as opened, the check sheets kept here and the file save settings', async () => {
    saveCsvCheck(CHECK);
    const { shown } = await saveWith(undefined, enc('id,name\n7, 鈴木 \n', 'shift_jis'));
    expect(shown.routine).toEqual({
      headings: ['id', 'name'],
      checkSheets: ['Staff import'],
      save: { encoding: 'shift_jis', bom: false, lineEndings: 'lf' },
    });
    expect(getSavedCsvSteps()[0]).not.toHaveProperty('match');
  });

  it('keeps the headings, the check sheet (named as the steps) and the save settings chosen', async () => {
    saveCsvCheck(CHECK);
    await saveWith({ match: true, check: 'Staff import', save: ROUTINE.save! });
    expect(getSavedCsvSteps()).toEqual([ROUTINE]);
  });

  it('saves nothing when the check sheet chosen is gone, saying so', async () => {
    const { ui } = await saveWith({ match: true, check: 'Staff import', save: null });
    expect(getSavedCsvSteps()).toEqual([]);
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('no longer kept on this device'), 'error');
  });

  it('saves nothing when the check sheet reads row 1 differently from the steps', async () => {
    saveCsvCheck({
      ...CHECK,
      headerRow: false,
      columns: [{ column: { index: 1 }, required: true, unique: false }],
    });
    const { ui } = await saveWith({ match: false, check: 'Staff import', save: null });
    expect(getSavedCsvSteps()).toEqual([]);
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('reads row 1 differently'), 'error');
  });
});

describe('running a routine', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  function runUi(saveNow: boolean) {
    let shown: CsvStepsRunDialogInput | null = null;
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => {
        shown = input;
        const steps = input.saved.find((set) => set.name === (input.selected as { name: string }).name)!;
        return { action: 'run' as const, steps, columns: new Map([['h:name', 1]]) };
      }),
      showCsvStepsResult: vi.fn(async () => saveNow),
    });
    return { ui, shown: () => shown! };
  }

  it('shows the routine for the file first, with what differs from last time', async () => {
    saveCsvSteps(ROUTINE);
    saveCsvSteps({ name: 'Other', headerRow: true, steps: ROUTINE.steps });
    const { ui, shown } = runUi(false);
    const { commands } = await open(utf8(STAFF), ui);
    await commands.run('data.runSteps');
    expect(shown().selected).toEqual({ source: 'device', name: 'Monthly' });
    expect(shown().differences(ROUTINE)).toEqual([
      { kind: 'encoding', expected: 'shift_jis', actual: 'utf-8' },
      { kind: 'lineEndings', expected: 'lf', others: 3 },
    ]);
  });

  it('saves in the routine settings when chosen, then opens Check Import with its check sheet', async () => {
    saveCsvSteps(ROUTINE);
    const { ui } = runUi(true);
    const { commands, openImportCheck, saved } = await open(utf8(STAFF), ui);
    await commands.run('data.runSteps');
    expect(ui.showCsvStepsResult).toHaveBeenCalledWith(
      expect.objectContaining({ save: ROUTINE.save, check: true, counts: [1] }),
    );
    expect(new TextDecoder('shift_jis').decode(saved()!)).toBe('id,name\n7,Ann\n12,Bob\n');
    expect(openImportCheck).toHaveBeenCalledWith(ROUTINE.check);
  });

  it('leaves the file unsaved when the user only closes the result', async () => {
    saveCsvSteps(ROUTINE);
    const { ui } = runUi(false);
    const { commands, openImportCheck, saved } = await open(utf8(STAFF), ui);
    await commands.run('data.runSteps');
    expect(saved()).toBeNull();
    expect(openImportCheck).toHaveBeenCalledTimes(1);
  });

  it('shows the first set when no routine is for the file', async () => {
    saveCsvSteps({ ...ROUTINE, match: { headings: ['code', 'name'] } });
    let selected: unknown = 'unset';
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => {
        selected = input.selected;
        return null;
      }),
    });
    const { commands } = await open(utf8(STAFF), ui);
    await commands.run('data.runSteps');
    expect(selected).toBeNull();
  });
});
