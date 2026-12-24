// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Notes above a CSV table (lines starting with `#`, as a GA4 report download
 * has): the file opens without the problems dialog, and Remove Notes Above
 * Table (`src/app/commands/leading-notes.ts`) deletes them in one undo step,
 * keeping every byte of the table, only when asked. It is a step Save as
 * Steps keeps, so next month's report loses its notes in the same run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { loggedSteps } from '../../../src/app/csv-step-log';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { getSavedCsvSteps, saveCsvSteps } from '../../../src/app/saved-csv-steps';
import { AppState, type Tab } from '../../../src/app/state';
import type { CsvStepsRunDialogInput } from '../../../src/app/ports/ui-port';
import type { CsvStep, CsvSteps } from '../../../src/core/csv/steps';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../../src/core/csv/serializer';
import { asCsv, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

/** Made-up data in the shape of a GA4 report download: CRLF, no final newline. */
const TABLE = 'Event name,Event count,Total users\r\npage_view,4,4\r\nscroll,1,1';
const GA4 = [
  '# ----------------------------------------',
  '# Events: Event name',
  '# Account: example.com',
  '# Property: example.com',
  '# ----------------------------------------',
  '# ',
  '# All Users',
  '# Start date: 20260101',
  '# End date: 20261210',
  TABLE,
].join('\r\n');

async function open(source: string, ui: UiPort = stubUi(), editable = true) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = utf8(source);
  await commands.openFiles([{ name: 'ga4.csv', bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  if (editable) state.setReadOnly(tab, false);
  return { state, commands, tab, ui };
}

function wouldSave(tab: Tab): string {
  const result = serializeDocument(asCsv(tab.doc), KEEP_SAVE_OPTIONS);
  if (!result.ok) throw new Error('unrepresentable');
  return new TextDecoder().decode(result.bytes);
}

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => setLocale(locale));

describe('a CSV file with notes above its table', () => {
  it('opens without the problems dialog', async () => {
    const { ui, tab } = await open(GA4);
    expect(ui.confirmValidation).not.toHaveBeenCalled();
    expect(asCsv(tab.doc).leadingNoteRows).toBe(9);
    expect(asCsv(tab.doc).rowCount).toBe(12);
  });

  it('removes the notes as one undo step, and saves the table’s bytes', async () => {
    const { commands, state, tab, ui } = await open(GA4);
    expect(commands.isEnabled('sheet.removeLeadingNotes')).toBe(true);
    await commands.run('sheet.removeLeadingNotes');
    const csv = asCsv(tab.doc);
    expect(csv.rowCount).toBe(3);
    expect(csv.getValue(0, 0)).toBe('Event name');
    expect(csv.leadingNoteRows).toBe(0);
    expect(csv.diagnostics).toEqual([]);
    expect(wouldSave(tab)).toBe(TABLE);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.leadingNotesRemoved', { n: 9 }), 'info', tab);
    expect(commands.isEnabled('sheet.removeLeadingNotes')).toBe(false);
    expect(commands.disabledReason('sheet.removeLeadingNotes')).toBe(t('leadingNotes.none'));

    state.undo(tab);
    expect(asCsv(tab.doc).rowCount).toBe(12);
    expect(asCsv(tab.doc).leadingNoteRows).toBe(9);
    expect(wouldSave(tab)).toBe(GA4);
  });

  it('removes only the notes that are left after some were deleted', async () => {
    const { commands, state, tab } = await open(GA4);
    expect(state.deleteRowBlocks(tab, [{ index: 2, count: 3 }])).toBe(true);
    expect(asCsv(tab.doc).leadingNoteRows).toBe(6);
    await commands.run('sheet.removeLeadingNotes');
    expect(wouldSave(tab)).toBe(TABLE);
  });

  it('asks to start editing a protected file first, and deletes nothing when declined', async () => {
    const ui = stubUi({ requestEditing: vi.fn(async () => false) });
    const { commands, tab } = await open(GA4, ui, false);
    await commands.run('sheet.removeLeadingNotes');
    expect(ui.requestEditing).toHaveBeenCalledWith(tab);
    expect(asCsv(tab.doc).rowCount).toBe(12);
    expect(tab.readOnly).toBe(true);
  });

  it('starts editing a protected file when the person agrees, then deletes', async () => {
    const { commands, tab, ui } = await open(GA4, stubUi(), false);
    await commands.run('sheet.removeLeadingNotes');
    expect(ui.requestEditing).toHaveBeenCalledWith(tab);
    expect(tab.readOnly).toBe(false);
    expect(wouldSave(tab)).toBe(TABLE);
  });

  it('is unavailable for a CSV file without notes', async () => {
    const { commands } = await open('#,name\r\n1,a\r\n');
    expect(commands.isEnabled('sheet.removeLeadingNotes')).toBe(false);
    expect(commands.disabledReason('sheet.removeLeadingNotes')).toBe(t('leadingNotes.none'));
  });
});

describe('Remove Notes Above Table as a saved step', () => {
  beforeEach(() => localStorage.clear());

  const PAD: CsvStep = { tool: 'zeroPad', digits: 3, columns: [{ heading: 'Event count' }] };
  const padChoice = { options: { tool: 'zeroPad' as const, digits: 3 }, keepFirstRow: true };

  it('is noted as a step, and saved first with the steps done after it', async () => {
    const ui = stubUi({
      chooseCleanUp: vi.fn(async () => padChoice),
      chooseCsvStepsToSave: vi.fn(async () => ({ to: 'device' as const, name: 'GA4', picks: [0, 1] })),
    });
    const { commands, state, tab } = await open(GA4, ui);
    await commands.run('sheet.removeLeadingNotes');
    state.setSelection(tab, { row: 1, col: 1 });
    await commands.run('data.zeroPad');
    expect(loggedSteps(tab)).toEqual([
      { step: { tool: 'removeLeadingNotes' }, headerRow: true, unsavable: null },
      { step: PAD, headerRow: true, unsavable: null },
    ]);
    await commands.run('data.saveSteps');
    expect(getSavedCsvSteps()).toEqual([
      { name: 'GA4', headerRow: true, steps: [{ tool: 'removeLeadingNotes' }, PAD] },
    ]);
    state.undo(tab);
    state.undo(tab);
    expect(loggedSteps(tab)).toEqual([]);
  });

  it('is not saved after a step done before it', async () => {
    const ui = stubUi({
      chooseCleanUp: vi.fn(async () => padChoice),
      chooseCsvStepsToSave: vi.fn(async () => ({ to: 'device' as const, name: 'GA4', picks: [0, 1] })),
    });
    const { commands, state, tab } = await open(GA4, ui);
    state.setSelection(tab, { row: 10, col: 1 });
    await commands.run('data.zeroPad');
    await commands.run('sheet.removeLeadingNotes');
    expect(loggedSteps(tab).map((logged) => logged.step.tool)).toEqual(['zeroPad', 'removeLeadingNotes']);
    await commands.run('data.saveSteps');
    expect(getSavedCsvSteps()).toEqual([]);
  });

  it('runs on next month’s report: its notes go, and columns are found by the headings after them', async () => {
    const steps: CsvSteps = { name: 'GA4', headerRow: true, steps: [{ tool: 'removeLeadingNotes' }, PAD] };
    saveCsvSteps(steps);
    let shown: CsvStepsRunDialogInput | null = null;
    const ui = stubUi({
      chooseCsvStepsToRun: vi.fn(async (input: CsvStepsRunDialogInput) => {
        shown = input;
        const set = input.saved[0];
        const columns = new Map(
          input.lookUp(set).flatMap((l) => (l.status === 'found' ? [[l.key, l.index] as const] : [])),
        );
        return { action: 'run' as const, steps: set, columns };
      }),
    });
    const { commands, state, tab } = await open(GA4, ui);
    await commands.run('data.runSteps');
    expect(shown!.columns(steps).map((column) => column.heading)).toEqual([
      'Event name',
      'Event count',
      'Total users',
    ]);
    expect(wouldSave(tab)).toBe('Event name,Event count,Total users\r\npage_view,004,4\r\nscroll,001,1');
    expect(ui.showCsvStepsResult).toHaveBeenCalledWith({
      name: 'GA4',
      steps: steps.steps,
      counts: [9, 2],
      save: null,
      check: false,
    });
    expect(loggedSteps(tab).map((logged) => logged.step)).toEqual(steps.steps);
    state.undo(tab);
    expect(wouldSave(tab)).toBe(GA4);
  });
});
