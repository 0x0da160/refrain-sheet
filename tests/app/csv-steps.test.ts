// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Saved steps on an open CSV file, through the command layer: the steps
 * done to the file are noted for saving (and drop out when undone), and a
 * run of saved steps (`src/app/commands/csv-steps.ts`) is one undo step that
 * saves only the changed fields and drops only the deleted rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../src/app/state';
import {
  Commands,
  type CleanUpChoice,
  type CleanUpDialogInput,
  type RemoveDuplicatesChoice,
  type UiPort,
} from '../../src/app/commands';
import { CsvStepsCommands } from '../../src/app/commands/csv-steps';
import { loggedSteps } from '../../src/app/csv-step-log';
import { getLocale, setLocale } from '../../src/app/i18n';
import type { CleanUpOptions } from '../../src/core/clean-up';
import {
  lookUpColumns,
  resolveCsvSteps,
  type CsvSteps,
  type ResolvedCsvStep,
} from '../../src/core/csv-steps';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../src/core/csv/serializer';
import { headingsOf } from '../../src/app/commands/shared';
import { asCsv, utf8 } from '../helpers';
import { stubUi } from '../stub-ui';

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
    expect(tab.history.canUndo).toBe(false);
    expect(loggedSteps(tab)).toHaveLength(1);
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
    const run = new CsvStepsCommands(state, stubUi());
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
    const outcome = await new CsvStepsCommands(state, stubUi()).run(tab, MONTHLY, resolvedFor(tab, MONTHLY));
    expect(outcome).toEqual({ ok: true, counts: [1, 1, 1, 0] });
    expect(wouldSave(tab)).toBe('mail,id,name\nann@x.jp,0007,Ann\n');
  });

  it('notes the run’s steps as steps done to the file', async () => {
    const { state, tab } = await open(STAFF);
    await new CsvStepsCommands(state, stubUi()).run(tab, MONTHLY, resolvedFor(tab, MONTHLY));
    expect(loggedSteps(tab).map((l) => l.step)).toEqual(MONTHLY.steps);
    state.undo(tab);
    expect(loggedSteps(tab)).toEqual([]);
  });

  it('changes nothing when no step would', async () => {
    const { state, tab } = await open('name,id,mail\nAnn,0007,a@b\n');
    const outcome = await new CsvStepsCommands(state, stubUi()).run(tab, MONTHLY, resolvedFor(tab, MONTHLY));
    expect(outcome).toEqual({ ok: false, reason: 'nothing' });
    expect(tab.history.canUndo).toBe(false);
  });

  it('refuses while a filter or a sort is on, changing nothing', async () => {
    const { state, tab } = await open(STAFF);
    const run = new CsvStepsCommands(state, stubUi());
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
    const outcome = await new CsvStepsCommands(state, ui).run(tab, MONTHLY, resolvedFor(tab, MONTHLY));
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
    const outcome = await new CsvStepsCommands(state, ui).run(tab, steps, resolvedFor(tab, steps));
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
    const outcome = await new CsvStepsCommands(state, ui).run(tab, steps, [
      { kind: 'removeDuplicateRows', columns: [0] },
    ]);
    expect(outcome).toEqual({ ok: false, reason: 'unsaved', step: 0 });
  });
});
