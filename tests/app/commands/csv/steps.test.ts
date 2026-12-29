// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Saved steps on an open CSV file, through the command layer: the steps
 * done to the file are noted for saving (and drop out when undone), and a
 * run of saved steps (`src/app/commands/csv/steps.ts`) is one undo step that
 * saves only the changed fields and drops only the deleted rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../../../src/app/state';
import {
  Commands,
  type CleanUpChoice,
  type CleanUpDialogInput,
  type RemoveDuplicatesChoice,
  type UiPort,
} from '../../../../src/app/commands';
import { CsvStepsCommands, csvStepsFileName } from '../../../../src/app/commands/csv/steps';
import type {
  CsvStepsRunChoice,
  CsvStepsRunDialogInput,
  CsvStepsSaveDialogInput,
} from '../../../../src/app/ports/ui-port';
import { getSavedCsvSteps, saveCsvSteps } from '../../../../src/app/saved-csv-steps';
import { loggedSteps } from '../../../../src/app/csv-step-log';
import { getLocale, setLocale } from '../../../../src/app/i18n';
import type { CleanUpOptions } from '../../../../src/core/clean-up';
import {
  lookUpColumns,
  resolveCsvSteps,
  type CsvSteps,
  type ResolvedCsvStep,
} from '../../../../src/core/csv/steps';
import { parseCsvStepsFile, serializeCsvSteps } from '../../../../src/core/csv/steps-file';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../../../src/core/csv/serializer';
import { headingsOf } from '../../../../src/app/commands/shared';
import { asCsv, utf8 } from '../../../support/helpers';
import { stubUi } from '../../../support/stub-ui';

/** A UI whose Clean Up and Remove Duplicate Rows dialogs confirm what `answers` holds next. */
function answering(
  answers: { cleanUp?: CleanUpChoice[]; duplicates?: RemoveDuplicatesChoice[] } = {},
): UiPort {
  return stubUi({
    chooseCleanUp: vi.fn(async (_input: CleanUpDialogInput) => answers.cleanUp?.shift() ?? null),
    chooseRemoveDuplicates: vi.fn(async () => answers.duplicates?.shift() ?? null),
  });
}

async function open(source: string, ui: UiPort = stubUi(), name = 'staff.csv') {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  let written: Uint8Array | null = null;
  const handle = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        written = new Uint8Array(data);
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  const bytes = utf8(source);
  await commands.openFiles([{ name, bytes, handle, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, ui, saved: () => written };
}

function wouldSave(tab: Tab): string {
  const result = serializeDocument(asCsv(tab.doc), KEEP_SAVE_OPTIONS);
  if (!result.ok) throw new Error('unrepresentable');
  return new TextDecoder().decode(result.bytes);
}

/** `steps` with their columns found in `tab`'s file, every one of them by name. */
function resolvedFor(tab: Tab, steps: CsvSteps): ResolvedCsvStep[] {
  const lookups = lookUpColumns(steps, headingsOf(asCsv(tab.doc)));
  const at = new Map(lookups.flatMap((l) => (l.status === 'found' ? [[l.key, l.index] as const] : [])));
  const resolved = resolveCsvSteps(steps, at);
  if (!resolved) throw new Error('a column was not found');
  return resolved;
}

const choice = (options: CleanUpOptions, keepFirstRow = true): CleanUpChoice => ({ options, keepFirstRow });

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => setLocale(locale));

const STAFF =
  'name,id,mail\r\n" Ann ",7,ANN@EXAMPLE.COM\r\nBob,12,bob@example.com\r\n"Ann",7,ann@example.com\r\n';

const MONTHLY: CsvSteps = {
  name: 'Monthly',
  headerRow: true,
  steps: [
    { tool: 'trim', columns: [{ heading: 'name' }] },
    { tool: 'zeroPad', digits: 4, columns: [{ heading: 'id' }] },
    { tool: 'case', to: 'lower', columns: [{ heading: 'mail' }] },
    { tool: 'removeDuplicateRows', columns: [{ heading: 'id' }, { heading: 'name' }] },
  ],
};

describe('the steps done to a file', () => {
  it('notes each whole-column tool with its columns named by heading', async () => {
    const ui = answering({
      cleanUp: [choice({ tool: 'trim' }), choice({ tool: 'zeroPad', digits: 4 })],
      duplicates: [{ columns: [0, 1], headerRow: true }],
    });
    const { state, commands, tab } = await open(STAFF, ui);
    state.setSelection(tab, { row: 1, col: 0 });
    await commands.run('data.trimSpaces');
    state.setSelection(tab, { row: 1, col: 1 });
    await commands.run('data.zeroPad');
    await commands.run('sheet.removeDuplicateRows');
    expect(loggedSteps(tab)).toEqual([
      { step: { tool: 'trim', columns: [{ heading: 'name' }] }, headerRow: true, unsavable: null },
      {
        step: { tool: 'zeroPad', digits: 4, columns: [{ heading: 'id' }] },
        headerRow: true,
        unsavable: null,
      },
      {
        step: { tool: 'removeDuplicateRows', columns: [{ heading: 'name' }, { heading: 'id' }] },
        headerRow: true,
        unsavable: null,
      },
    ]);
  });

  it('names columns by position without a header row, and marks a selected range as not savable', async () => {
    const ui = answering({ cleanUp: [choice({ tool: 'trim' }, false), choice({ tool: 'trim' })] });
    const { state, commands, tab } = await open(' a, b\n c, d\n e, f\n', ui);
    state.setSelection(tab, { row: 0, col: 1 });
    await commands.run('data.trimSpaces');
    state.setSelection(tab, { row: 1, col: 0 }, { row: 2, col: 0 });
    await commands.run('data.trimSpaces');
    expect(loggedSteps(tab)).toEqual([
      { step: { tool: 'trim', columns: [{ index: 1 }] }, headerRow: false, unsavable: null },
      { step: { tool: 'trim', columns: [{ index: 0 }] }, headerRow: false, unsavable: 'range' },
    ]);
  });

  it('drops a step that is undone, brings it back when redone, and keeps it through a save', async () => {
    const ui = answering({ cleanUp: [choice({ tool: 'trim' })] });
    const { state, commands, tab, saved } = await open(STAFF, ui);
    state.setSelection(tab, { row: 1, col: 0 });
    await commands.run('data.trimSpaces');
    expect(loggedSteps(tab)).toHaveLength(1);
    state.undo(tab);
    expect(loggedSteps(tab)).toHaveLength(0);
    state.redo(tab);
    expect(loggedSteps(tab)).toHaveLength(1);
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(saved()).not.toBeNull();
    expect(loggedSteps(tab)).toHaveLength(1);
    state.undo(tab);
    expect(loggedSteps(tab)).toHaveLength(0);
  });

  it('notes nothing when a tool changes nothing', async () => {
    const ui = answering({ cleanUp: [choice({ tool: 'trim' })] });
    const { state, commands, tab } = await open('a\nb\n', ui);
    state.setSelection(tab, { row: 1, col: 0 });
    await commands.run('data.trimSpaces');
    expect(loggedSteps(tab)).toEqual([]);
  });
});

describe('running saved steps', () => {
  it('applies every step as one undo step, saving only the changed fields and dropping the deleted row', async () => {
    const { state, tab } = await open(STAFF);
    const run = new CsvStepsCommands(state, stubUi(), document);
    const outcome = await run.run(tab, MONTHLY, resolvedFor(tab, MONTHLY));
    expect(outcome).toEqual({ ok: true, counts: [1, 3, 1, 1] });
    expect(wouldSave(tab)).toBe('name,id,mail\r\n"Ann",0007,ann@example.com\r\nBob,0012,bob@example.com\r\n');
    expect(tab.history.latest?.label).toBe('history.runSteps');
    state.undo(tab);
    expect(wouldSave(tab)).toBe(STAFF);
    expect(tab.history.canUndo).toBe(false);
    state.redo(tab);
    expect(wouldSave(tab)).toBe('name,id,mail\r\n"Ann",0007,ann@example.com\r\nBob,0012,bob@example.com\r\n');
  });

  it('finds columns by heading wherever they moved', async () => {
    const moved = 'mail,id,name\nANN@X.JP,7, Ann \n';
    const { state, tab } = await open(moved);
    const outcome = await new CsvStepsCommands(state, stubUi(), document).run(
      tab,
      MONTHLY,
      resolvedFor(tab, MONTHLY),
    );
    expect(outcome).toEqual({ ok: true, counts: [1, 1, 1, 0] });
    expect(wouldSave(tab)).toBe('mail,id,name\nann@x.jp,0007,Ann\n');
  });

  it('notes the run’s steps as steps done to the file', async () => {
    const { state, tab } = await open(STAFF);
    await new CsvStepsCommands(state, stubUi(), document).run(tab, MONTHLY, resolvedFor(tab, MONTHLY));
    expect(loggedSteps(tab).map((l) => l.step)).toEqual(MONTHLY.steps);
    state.undo(tab);
    expect(loggedSteps(tab)).toEqual([]);
  });

  it('changes nothing when no step would', async () => {
    const { state, tab } = await open('name,id,mail\nAnn,0007,a@b\n');
    const outcome = await new CsvStepsCommands(state, stubUi(), document).run(
      tab,
      MONTHLY,
      resolvedFor(tab, MONTHLY),
    );
    expect(outcome).toEqual({ ok: false, reason: 'nothing' });
    expect(tab.history.canUndo).toBe(false);
  });

  it('refuses while a filter or a sort is on, changing nothing', async () => {
    const { state, tab } = await open(STAFF);
    const run = new CsvStepsCommands(state, stubUi(), document);
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 2,
      headerRow: true,
      columns: [{ col: 1, join: 'and', conditions: [], values: ['7'] }],
    });
    expect(await run.run(tab, MONTHLY, resolvedFor(tab, MONTHLY))).toEqual({ ok: false, reason: 'filtered' });
    state.setFilter(tab, null);
    state.setSort(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 2,
      headerRow: true,
      keys: [{ col: 1, ascending: true }],
    });
    expect(await run.run(tab, MONTHLY, resolvedFor(tab, MONTHLY))).toEqual({ ok: false, reason: 'sorted' });
    expect(wouldSave(tab)).toBe(STAFF);
  });

  it('asks to start editing a protected file first, and does nothing when the answer is no', async () => {
    const ui = stubUi({ requestEditing: vi.fn(async () => false) });
    const { state, tab } = await open(STAFF, ui);
    state.setReadOnly(tab, true);
    const outcome = await new CsvStepsCommands(state, ui, document).run(
      tab,
      MONTHLY,
      resolvedFor(tab, MONTHLY),
    );
    expect(outcome).toEqual({ ok: false, reason: 'protected' });
    expect(ui.requestEditing).toHaveBeenCalledTimes(1);
    expect(wouldSave(tab)).toBe(STAFF);
  });

  it('names the step whose deletion the file refuses, says why, and changes nothing', async () => {
    const ui = stubUi();
    // Deleting the second "a" would put a bare CR next to a blank LF row.
    const { state, tab } = await open('a\ra\n\nc\n', ui);
    const steps: CsvSteps = {
      name: 'x',
      headerRow: false,
      steps: [
        { tool: 'case', to: 'upper', columns: [{ index: 0 }] },
        { tool: 'removeDuplicateRows', columns: [{ index: 0 }] },
      ],
    };
    const outcome = await new CsvStepsCommands(state, ui, document).run(tab, steps, resolvedFor(tab, steps));
    expect(outcome).toEqual({ ok: false, reason: 'refused', step: 1 });
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('line'), 'warn');
    expect(wouldSave(tab)).toBe('a\ra\n\nc\n');
    expect(tab.history.canUndo).toBe(false);
  });

  it('does not delete rows from a CSV file that was never saved', async () => {
    const state = new AppState();
    const ui = stubUi();
    const commands = new Commands(state, ui, document);
    await commands.run('file.newCsv');
    const tab = state.activeTab!;
    const steps: CsvSteps = {
      name: 'x',
      headerRow: false,
      steps: [{ tool: 'removeDuplicateRows', columns: [{ index: 0 }] }],
    };
    const outcome = await new CsvStepsCommands(state, ui, document).run(tab, steps, [
      { kind: 'removeDuplicateRows', columns: [0] },
    ]);
    expect(outcome).toEqual({ ok: false, reason: 'unsaved', step: 0 });
  });
});

/** The column choices a user who accepts every column found would make, with `extra` for the others. */
function acceptFound(input: CsvStepsRunDialogInput, steps: CsvSteps, extra: Record<string, number> = {}) {
  const columns = new Map<string, number>();
  for (const lookup of input.lookUp(steps)) {
    const index = lookup.status === 'found' ? lookup.index : extra[lookup.key];
    if (index !== undefined) columns.set(lookup.key, index);
  }
  return columns;
}

/** A save picker that writes into `written`, suggesting the name it was given. */
function stubSavePicker(): { written: () => string | null; suggested: () => string | null } {
  let text: string | null = null;
  let suggested: string | null = null;
  vi.stubGlobal(
    'showSaveFilePicker',
    vi.fn(async (options: { suggestedName: string }) => {
      suggested = options.suggestedName;
      return {
        name: options.suggestedName,
        createWritable: async () => ({
          write: async (data: Uint8Array) => {
            text = new TextDecoder().decode(data);
          },
          close: async () => undefined,
        }),
      };
    }),
  );
  return { written: () => text, suggested: () => suggested };
}

/** An open picker that hands back one file named `name` holding `text`. */
function stubOpenPicker(name: string, text: string): void {
  vi.stubGlobal(
    'showOpenFilePicker',
    vi.fn(async () => [{ getFile: async () => new File([text], name) }]),
  );
}

describe('saving steps', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('says there is nothing to save before a step is done, without a dialog', async () => {
    const ui = stubUi();
    const { commands } = await open(STAFF, ui);
    await commands.run('data.saveSteps');
    expect(ui.chooseCsvStepsToSave).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('no steps to save'), 'info');
  });

  it('lists the steps done, marks a range as not savable, and keeps the picked ones on this device', async () => {
    const ui = answering({ cleanUp: [choice({ tool: 'trim' }), choice({ tool: 'zeroPad', digits: 4 })] });
    let shown: CsvStepsSaveDialogInput | null = null;
    ui.chooseCsvStepsToSave = vi.fn(async (input: CsvStepsSaveDialogInput) => {
      shown = input;
      return { to: 'device' as const, name: 'Monthly', picks: [0] };
    });
    const { state, commands, tab } = await open(STAFF, ui);
    state.setSelection(tab, { row: 1, col: 0 });
    await commands.run('data.trimSpaces');
    state.setSelection(tab, { row: 1, col: 1 }, { row: 2, col: 1 });
    await commands.run('data.zeroPad');
    await commands.run('data.saveSteps');
    expect(shown!.items.map((item) => item.unsavable)).toEqual([null, 'range']);
    expect(shown!.defaultName).toBe('staff');
    expect(shown!.savedNames).toEqual([]);
    expect(shown!.keptOnDevice).toBe(true);
    expect(getSavedCsvSteps()).toEqual([
      { name: 'Monthly', headerRow: true, steps: [{ tool: 'trim', columns: [{ heading: 'name' }] }] },
    ]);
    expect(ui.notify).toHaveBeenCalledWith('Saved the steps "Monthly" on this device.', 'info');
  });

  it('saves nothing when the picks include a step that cannot be saved', async () => {
    const ui = answering({ cleanUp: [choice({ tool: 'trim' })] });
    ui.chooseCsvStepsToSave = vi.fn(async () => ({ to: 'device' as const, name: 'x', picks: [0] }));
    const { state, commands, tab } = await open(STAFF, ui);
    state.setSelection(tab, { row: 1, col: 0 }, { row: 2, col: 0 });
    await commands.run('data.trimSpaces');
    await commands.run('data.saveSteps');
    expect(getSavedCsvSteps()).toEqual([]);
  });

  it('saves the steps as a steps file that reads back the same', async () => {
    const picker = stubSavePicker();
    const ui = answering({
      cleanUp: [choice({ tool: 'replace', find: 'a+', replacement: 'b', matchCase: false, regex: true })],
    });
    ui.chooseCsvStepsToSave = vi.fn(async () => ({ to: 'file' as const, name: 'Monthly/fix', picks: [0] }));
    const { state, commands, tab } = await open(STAFF, ui);
    state.setSelection(tab, { row: 1, col: 0 });
    await commands.run('data.replaceInColumn');
    await commands.run('data.saveSteps');
    expect(picker.suggested()).toBe('Monthly_fix.steps.json');
    expect(parseCsvStepsFile(picker.written()!)).toEqual({
      steps: {
        name: 'Monthly/fix',
        headerRow: true,
        steps: [
          {
            tool: 'replace',
            find: 'a+',
            replacement: 'b',
            matchCase: false,
            regex: true,
            columns: [{ heading: 'name' }],
          },
        ],
      },
    });
    expect(getSavedCsvSteps()).toEqual([]);
    expect(ui.notify).toHaveBeenCalledWith('Saved the steps to Monthly_fix.steps.json.', 'info');
  });

  it('names a steps file without the characters file systems refuse', () => {
    expect(csvStepsFileName('a:b*c')).toBe('a_b_c.steps.json');
    expect(csvStepsFileName(' . ')).toBe('steps.steps.json');
  });
});

/** STAFF with its columns in another order. */
const MOVED =
  'mail,id,name\r\nANN@EXAMPLE.COM,7," Ann "\r\nbob@example.com,12,Bob\r\nann@example.com,7,"Ann"\r\n';

describe('the Run Steps dialog', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('runs a set kept on this device on a file whose columns moved, then shows what each step did', async () => {
    saveCsvSteps(MONTHLY);
    let shown: CsvStepsRunDialogInput | null = null;
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => {
        shown = input;
        return { action: 'run' as const, steps: input.saved[0], columns: acceptFound(input, input.saved[0]) };
      }),
    });
    const { state, commands, tab } = await open(MOVED, ui);
    await commands.run('data.runSteps');
    expect(shown!.columns(MONTHLY)).toEqual([
      { letter: 'A', heading: 'mail' },
      { letter: 'B', heading: 'id' },
      { letter: 'C', heading: 'name' },
    ]);
    expect(shown!.fromFile).toBeNull();
    expect(wouldSave(tab)).toBe('mail,id,name\r\nann@example.com,0007,"Ann"\r\nbob@example.com,0012,Bob\r\n');
    expect(ui.showCsvStepsResult).toHaveBeenCalledWith({
      name: 'Monthly',
      steps: MONTHLY.steps,
      counts: [1, 3, 1, 1],
      save: null,
      check: false,
    });
    state.undo(tab);
    expect(wouldSave(tab)).toBe(MOVED);
  });

  it('runs with the column the user chose for a heading the file does not have', async () => {
    saveCsvSteps(MONTHLY);
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => {
        const steps = input.saved[0];
        expect(input.lookUp(steps).find((lookup) => lookup.key === 'h:mail')?.status).toBe('missing');
        return { action: 'run' as const, steps, columns: acceptFound(input, steps, { 'h:mail': 2 }) };
      }),
    });
    const { tab, commands } = await open(STAFF.replace('mail', 'email'), ui);
    await commands.run('data.runSteps');
    expect(wouldSave(tab)).toBe(
      'name,id,email\r\n"Ann",0007,ann@example.com\r\nBob,0012,bob@example.com\r\n',
    );
  });

  it('opens a steps file, shows it before running anything, and keeps it on this device when asked', async () => {
    stubOpenPicker('monthly.steps.json', serializeCsvSteps(MONTHLY));
    const seen: CsvStepsRunDialogInput[] = [];
    const answers: Array<(input: CsvStepsRunDialogInput) => CsvStepsRunChoice | null> = [
      () => ({ action: 'openFile', selected: null }),
      (input) => ({ action: 'keepOnDevice', steps: input.fromFile! }),
      () => null,
    ];
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => {
        seen.push(input);
        return answers.shift()!(input);
      }),
    });
    const { tab, commands } = await open(STAFF, ui);
    await commands.run('data.runSteps');
    expect(seen.map((input) => [input.fromFile?.name ?? null, input.selected])).toEqual([
      [null, null],
      ['Monthly', { source: 'file' }],
      [null, { source: 'device', name: 'Monthly' }],
    ]);
    expect(seen[1].fromFile).toEqual(MONTHLY);
    expect(getSavedCsvSteps()).toEqual([MONTHLY]);
    expect(wouldSave(tab)).toBe(STAFF);
    expect(tab.history.canUndo).toBe(false);
  });

  it('reads none of a steps file with a setting out of range, naming the step', async () => {
    const text = serializeCsvSteps(MONTHLY).replace('"digits": 4', '"digits": 99');
    stubOpenPicker('bad.steps.json', text);
    const answers: Array<(input: CsvStepsRunDialogInput) => CsvStepsRunChoice | null> = [
      () => ({ action: 'openFile', selected: null }),
      () => null,
    ];
    const seen: CsvStepsRunDialogInput[] = [];
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => {
        seen.push(input);
        return answers.shift()!(input);
      }),
    });
    const { commands } = await open(STAFF, ui);
    await commands.run('data.runSteps');
    expect(seen[1].fromFile).toBeNull();
    expect(ui.notify).toHaveBeenCalledWith(
      'Step 2 in "bad.steps.json" has a setting this version does not know or a value out of range, so none of the file was read.',
      'error',
    );
  });

  it('turns away a file that is not a steps file', async () => {
    stubOpenPicker('data.json', '{"rows": []}');
    const answers: Array<CsvStepsRunChoice | null> = [{ action: 'openFile', selected: null }, null];
    const ui = stubUi({ chooseCsvStepsToRun: vi.fn(async () => answers.shift() ?? null) });
    const { commands } = await open(STAFF, ui);
    await commands.run('data.runSteps');
    expect(ui.notify).toHaveBeenCalledWith(
      expect.stringContaining('"data.json" is not a steps file'),
      'error',
    );
  });

  it('deletes a set from this device once the user confirms', async () => {
    saveCsvSteps(MONTHLY);
    const answers: Array<CsvStepsRunChoice | null> = [{ action: 'delete', name: 'Monthly' }, null];
    const ui = stubUi({ chooseCsvStepsToRun: vi.fn(async () => answers.shift() ?? null) });
    const { commands } = await open(STAFF, ui);
    await commands.run('data.runSteps');
    expect(ui.confirm).toHaveBeenCalledWith(
      'Delete the steps "Monthly" from this device?',
      expect.any(String),
      'Delete Steps',
      'Cancel',
    );
    expect(getSavedCsvSteps()).toEqual([]);
  });

  it('asks to clear a filter before showing the dialog', async () => {
    const ui = stubUi();
    const { state, tab, commands } = await open(STAFF, ui);
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 2,
      headerRow: true,
      columns: [{ col: 1, join: 'and', conditions: [], values: ['7'] }],
    });
    await commands.run('data.runSteps');
    expect(ui.chooseCsvStepsToRun).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('Clear the filter'), 'warn');
  });

  it('names the step the file refuses, and changes nothing', async () => {
    const steps: CsvSteps = {
      name: 'x',
      headerRow: false,
      steps: [
        { tool: 'case', to: 'upper', columns: [{ index: 0 }] },
        { tool: 'removeDuplicateRows', columns: [{ index: 0 }] },
      ],
    };
    saveCsvSteps(steps);
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => ({
        action: 'run' as const,
        steps: input.saved[0],
        columns: acceptFound(input, input.saved[0]),
      })),
    });
    const { tab, commands } = await open('a\ra\n\nc\n', ui);
    await commands.run('data.runSteps');
    expect(ui.notify).toHaveBeenCalledWith(
      'Step 2 (Remove Duplicate Rows) cannot run on this file, so no step was run. The file has not changed.',
      'error',
    );
    expect(ui.showCsvStepsResult).not.toHaveBeenCalled();
    expect(wouldSave(tab)).toBe('a\ra\n\nc\n');
  });
});
