// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Add Columns from Another CSV… through the command layer
 * (`src/app/commands/csv/add-columns.ts`): the columns proposed for the keys,
 * the saved bytes, one step of Undo, and the other files it does not take.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import type { AddColumnsDialogInput } from '../../../../src/app/ports/ui-port';
import { AppState, type Tab } from '../../../../src/app/state';
import type { LookupOptions, LookupOutline } from '../../../../src/core/csv/column-lookup';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../../../src/core/csv/serializer';
import { asCsv, enc, utf8 } from '../../../support/helpers';
import { pickFilesToOpen } from '../../../support/open-picker';
import { pauseBetweenPresses } from '../../../support/presses';
import { stubUi } from '../../../support/stub-ui';

async function open(source: string, ui: UiPort = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = utf8(source);
  await commands.openFiles([{ name: 'orders.csv', bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, ui };
}

function wouldSave(tab: Tab): string {
  const result = serializeDocument(asCsv(tab.doc), KEEP_SAVE_OPTIONS);
  if (!result.ok) throw new Error('unrepresentable');
  return new TextDecoder().decode(result.bytes);
}

/** Answers the dialog as a user does who waits for the count, and keeps what it was asked and shown. */
function answer(ui: UiPort, options: Partial<LookupOptions>) {
  const seen: { input: AddColumnsDialogInput | null; outline: LookupOutline | null } = {
    input: null,
    outline: null,
  };
  vi.mocked(ui.chooseAddColumns).mockImplementation(async (input) => {
    const { key, otherKey } = input;
    const choice: LookupOptions = { key, otherKey, columns: [1], headerRow: true, ...options };
    seen.input = input;
    seen.outline = await input.preview(choice);
    return choice;
  });
  return seen;
}

const notified = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([message]) => message);

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

const ORDERS = 'order,item\r\n1,"007"\r\n2, 8\r\n3,9\r\n4,007\r\n';
const ITEMS = 'item;name;price\n007;Pen;1,20\n9;"Cup ""L""";3\n9;Mug;4\n';

describe('adding columns of another CSV file', () => {
  it('looks the rows up by the column with the same heading, as one step', async () => {
    const { state, commands, tab, ui } = await open(ORDERS);
    pickFilesToOpen({ 'items.csv': ITEMS });
    const seen = answer(ui, { columns: [1, 2] });
    await commands.run('data.addColumnsFromFile');

    expect(seen.input).toMatchObject({ name: 'items.csv', key: 1, otherKey: 0 });
    expect(seen.input?.otherColumns).toEqual([
      { letter: 'A', heading: 'item' },
      { letter: 'B', heading: 'name' },
      { letter: 'C', heading: 'price' },
    ]);
    expect(seen.outline).toMatchObject({
      rows: 4,
      matched: 3,
      unmatched: [{ row: 2, key: ' 8' }],
      repeated: 1,
    });
    // Values with a comma or a quotation mark are quoted in this file, whatever they were in the other one.
    const added =
      'order,item,name,price\r\n1,"007",Pen,"1,20"\r\n2, 8,,\r\n3,9,"Cup ""L""",3\r\n4,007,Pen,"1,20"\r\n';
    expect(wouldSave(tab)).toBe(added);
    expect(tab.doc.kind).toBe('csv');
    expect(notified(ui)).toContain(t('notify.columnsAddedFromFile', { n: 2, rows: '3', name: 'items.csv' }));

    state.undo(tab);
    expect(wouldSave(tab)).toBe(ORDERS);
    expect(tab.doc.isDirty).toBe(false);
    state.redo(tab);
    expect(wouldSave(tab)).toBe(added);
  });

  it('looks up by other columns when the user chooses them', async () => {
    const { commands, tab, ui } = await open('a,b\n1,x\n2,y\n');
    pickFilesToOpen({ 'other.tsv': 'n\tcode\n10\ty\n20\tx\n' });
    const seen = answer(ui, { key: 1, otherKey: 1, columns: [0] });
    await commands.run('data.addColumnsFromFile');
    expect(seen.input).toMatchObject({ key: 0, otherKey: 0 }); // no heading is in both
    expect(wouldSave(tab)).toBe('a,b,n\n1,x,20\n2,y,10\n');
  });

  it('reads the other file in its own encoding', async () => {
    const { commands, tab, ui } = await open('id,name\n1,東\n');
    pickFilesToOpen({ 'prices.csv': enc('id,地域\n1,関西\n', 'shift_jis') });
    answer(ui, {});
    await commands.run('data.addColumnsFromFile');
    expect(wouldSave(tab)).toBe('id,name,地域\n1,東,関西\n');
  });

  it('changes nothing when no file is picked, or the dialog is closed', async () => {
    const { commands, tab, ui } = await open(ORDERS);
    pickFilesToOpen({});
    await commands.run('data.addColumnsFromFile');
    expect(ui.chooseAddColumns).not.toHaveBeenCalled();
    pauseBetweenPresses();
    pickFilesToOpen({ 'items.csv': ITEMS });
    await commands.run('data.addColumnsFromFile');
    expect(ui.chooseAddColumns).toHaveBeenCalledOnce();
    expect(tab.doc.isDirty).toBe(false);
    expect(wouldSave(tab)).toBe(ORDERS);
  });

  it.each([
    ['a broken quotation mark', 'item,name\n007,"Pen"s\n9,Cup\n'],
    ['a row with another number of values', 'item,name\n007,Pen,1\n9,Cup\n'],
  ])('takes nothing from a file with %s, and names the row', async (_, items) => {
    const { commands, tab, ui } = await open(ORDERS);
    pickFilesToOpen({ 'items.csv': items });
    await commands.run('data.addColumnsFromFile');
    expect(ui.chooseAddColumns).not.toHaveBeenCalled();
    expect(notified(ui)).toEqual([
      ...notified(ui).slice(0, -1),
      t('notify.otherCsvUnsound', { name: 'items.csv', row: 2 }),
    ]);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('asks for no other file when the columns of this one cannot be changed', async () => {
    const { commands, ui } = await open('a,b\n1,2\n3,4,5\n');
    pickFilesToOpen({ 'items.csv': ITEMS });
    await commands.run('data.addColumnsFromFile');
    expect(ui.showUnsoundRows).toHaveBeenCalledOnce();
    expect(globalThis).toHaveProperty('showOpenFilePicker');
    const picker = (globalThis as unknown as { showOpenFilePicker: ReturnType<typeof vi.fn> })
      .showOpenFilePicker;
    expect(picker).not.toHaveBeenCalled();
  });
});
