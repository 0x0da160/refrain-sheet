// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Remove Duplicate Rows on a CSV file (`src/app/commands/remove-duplicates.ts`):
 * the count the dialog shows, one undo step, the headings and the rows a
 * filter hides left alone, the saved bytes, refusals, and the CSV-only
 * edition.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../../src/app/state';
import {
  Commands,
  type RemoveDuplicatesChoice,
  type RemoveDuplicatesDialogInput,
  type RemoveDuplicatesPreview,
  type UiPort,
} from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { isCommandAvailable, setMinimalEditionForTests } from '../../../src/app/edition';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../../src/core/csv/serializer';
import type { SheetFilter } from '../../../src/core/workbook/filter';
import { asCsv, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

/** A UI whose dialog confirms `choice` after taking its count, which `previews` collects. */
function answering(choice: RemoveDuplicatesChoice | null) {
  const previews: Array<RemoveDuplicatesPreview | null> = [];
  const inputs: RemoveDuplicatesDialogInput[] = [];
  const ui = stubUi({
    chooseRemoveDuplicates: vi.fn(async (input: RemoveDuplicatesDialogInput) => {
      inputs.push(input);
      if (choice) previews.push(await input.preview(choice));
      return choice;
    }),
  });
  return { ui, previews, inputs };
}

async function open(source: string, ui: UiPort, name = 't.csv') {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = utf8(source);
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab };
}

function firsts(tab: Tab): string[] {
  const csv = asCsv(tab.doc);
  return Array.from({ length: csv.rowCount }, (_, row) => csv.getValue(row, 0));
}

function wouldSave(tab: Tab): string {
  const result = serializeDocument(asCsv(tab.doc), KEEP_SAVE_OPTIONS);
  if (!result.ok) throw new Error('unrepresentable');
  return new TextDecoder().decode(result.bytes);
}

const notified = (ui: UiPort, level: string): string[] =>
  (ui.notify as unknown as { mock: { calls: Array<[string, string]> } }).mock.calls
    .filter(([, kind]) => kind === level)
    .map(([message]) => message);

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  setMinimalEditionForTests(false);
});

const PEOPLE = 'id,name\r\n1,"Ann"\r\n2,Bob\r\n1,Ann\r\n3,Cy\r\n2,Bob\r\n';

describe('Remove Duplicate Rows', () => {
  it('counts, then deletes the repeats as one undo step, keeping every other byte', async () => {
    const { ui, previews, inputs } = answering({ columns: [0, 1], headerRow: true });
    const { commands, state, tab } = await open(PEOPLE, ui);
    await commands.run('sheet.removeDuplicateRows');
    expect(inputs[0]).toMatchObject({
      columns: [
        { letter: 'A', heading: 'id' },
        { letter: 'B', heading: 'name' },
      ],
      offerHeaderRow: true,
      hiddenRows: 0,
    });
    // "Ann" quoted and unquoted is the same value.
    expect(previews).toEqual([{ rows: 5, duplicates: 2, blank: 0, undecodable: 0 }]);
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(firsts(tab)).toEqual(['id', '1', '2', '3']);
    expect(wouldSave(tab)).toBe('id,name\r\n1,"Ann"\r\n2,Bob\r\n3,Cy\r\n');
    expect(notified(ui, 'info')).toContain(t('notify.duplicateRowsRemoved', { n: '2' }));
    state.undo(tab);
    expect(wouldSave(tab)).toBe(PEOPLE);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('asks to start editing a protected file before the dialog opens', async () => {
    const { ui } = answering({ columns: [0, 1], headerRow: true });
    const { commands, state, tab } = await open(PEOPLE, ui);
    state.setReadOnly(tab, true);
    vi.mocked(ui.requestEditing).mockResolvedValueOnce(false);
    await commands.run('sheet.removeDuplicateRows');
    expect(ui.chooseRemoveDuplicates).not.toHaveBeenCalled();
    expect(tab.doc.rowCount).toBe(6);
    await commands.run('sheet.removeDuplicateRows');
    expect(ui.requestEditing).toHaveBeenCalledTimes(2);
    expect(tab.readOnly).toBe(false);
    expect(firsts(tab)).toEqual(['id', '1', '2', '3']);
  });

  it('compares only the chosen columns, and row 1 too when it is not the headings', async () => {
    const { ui } = answering({ columns: [0], headerRow: false });
    const { commands, tab } = await open('1,x\n1,y\n2,z\n', ui);
    await commands.run('sheet.removeDuplicateRows');
    expect(firsts(tab)).toEqual(['1', '2']);
  });

  it('never deletes the headings, even when a row repeats them', async () => {
    const { ui } = answering({ columns: [0, 1], headerRow: true });
    const { commands, tab } = await open('id,name\nid,name\n1,a\n', ui);
    await commands.run('sheet.removeDuplicateRows');
    expect(notified(ui, 'info')).toContain(t('notify.noDuplicateRows'));
    expect(tab.doc.rowCount).toBe(3);
  });

  it('compares and deletes only the rows a filter shows', async () => {
    const { ui, previews, inputs } = answering({ columns: [0], headerRow: true });
    const { commands, state, tab } = await open('k,team\na,x\na,y\na,x\nb,y\nb,x\n', ui);
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 5,
      right: 1,
      headerRow: true,
      columns: [{ col: 1, join: 'and', conditions: [], values: ['x'] }],
    };
    state.setFilter(tab, filter);
    await commands.run('sheet.removeDuplicateRows');
    expect(inputs[0].hiddenRows).toBe(2);
    expect(previews[0]).toMatchObject({ rows: 3, duplicates: 1 });
    // Row 3 (a,x) goes; the hidden a,y and b,y stay hidden.
    expect(wouldSave(tab)).toBe('k,team\na,x\na,y\nb,y\nb,x\n');
    expect([...state.hiddenRows(tab)!].sort()).toEqual([2, 3]);
  });

  it('clears a sort and says so', async () => {
    const { ui } = answering({ columns: [0], headerRow: true });
    const { commands, state, tab } = await open('n\n2\n1\n2\n', ui);
    state.setSort(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 0,
      headerRow: true,
      keys: [{ col: 0, ascending: true }],
    });
    await commands.run('sheet.removeDuplicateRows');
    expect(tab.doc.sort).toBeNull();
    expect(notified(ui, 'info')).toContain(t('notify.sortClearedByStructure'));
    // The first in the file stays, not the first on screen.
    expect(wouldSave(tab)).toBe('n\n2\n1\n');
  });

  it('deletes nothing when the dialog is closed', async () => {
    const { ui } = answering(null);
    const { commands, tab } = await open(PEOPLE, ui);
    await commands.run('sheet.removeDuplicateRows');
    expect(tab.doc.isDirty).toBe(false);
  });

  it('refuses as a whole when the deletion would merge line breaks', async () => {
    const { ui } = answering({ columns: [0], headerRow: false });
    // Deleting the second "a" would put the lone-CR row right before the blank row.
    const { commands, tab } = await open('a\ra\n\nb\n', ui);
    expect(firsts(tab)).toEqual(['a', 'a', '', 'b']);
    await commands.run('sheet.removeDuplicateRows');
    expect(notified(ui, 'warn')[0]).toContain('The rows were not deleted');
    expect(tab.doc.rowCount).toBe(4);
  });

  it('is not offered for an RSF spreadsheet, and is in the CSV-only edition', async () => {
    const { ui } = answering(null);
    const { commands } = await open('a\n', ui);
    expect(commands.isEnabled('sheet.removeDuplicateRows')).toBe(true);
    commands.newDocument();
    expect(commands.isEnabled('sheet.removeDuplicateRows')).toBe(false);
    setMinimalEditionForTests(true);
    expect(isCommandAvailable('sheet.removeDuplicateRows')).toBe(true);
  });

  it('works on a new CSV that was never saved, rebuilding it', async () => {
    const { ui } = answering({ columns: [0], headerRow: false });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = commands.newCsvDocument();
    expect(state.insertRows(tab, 0, 2)).toBe(true);
    state.editCell(tab, 0, 0, 'x');
    state.editCell(tab, 1, 0, 'y');
    state.editCell(tab, 2, 0, 'x');
    await commands.run('sheet.removeDuplicateRows');
    expect(firsts(tab)).toEqual(['x', 'y']);
    expect(tab.neverSaved).toBe(true);
  });
});
