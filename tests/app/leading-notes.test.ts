// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Notes above a CSV table (lines starting with `#`, as a GA4 report download
 * has): the file opens without the problems dialog, and Remove Notes Above
 * Table (`src/app/commands/leading-notes.ts`) deletes them in one undo step,
 * keeping every byte of the table, only when asked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../src/app/commands';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { AppState, type Tab } from '../../src/app/state';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../src/core/csv/serializer';
import { asCsv, utf8 } from '../helpers';
import { stubUi } from '../stub-ui';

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
    expect(ui.notify).toHaveBeenCalledWith(t('notify.leadingNotesRemoved', { n: 9 }), 'info');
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
