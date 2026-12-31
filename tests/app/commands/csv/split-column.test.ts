// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Split Column… through the command layer
 * (`src/app/commands/csv/split-column.ts`): what the dialog is asked, the
 * saved bytes, one step of Undo, rows a filter hides, and the files whose
 * columns cannot be changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import type { SplitColumnDialogInput } from '../../../../src/app/ports/ui-port';
import { AppState, type Tab } from '../../../../src/app/state';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../../../src/core/csv/serializer';
import type { SplitOptions, SplitOutline } from '../../../../src/core/csv/split-column';
import type { SheetFilter } from '../../../../src/core/workbook/filter';
import { asCsv, utf8 } from '../../../support/helpers';
import { stubUi } from '../../../support/stub-ui';

async function open(source: string, ui: UiPort = stubUi(), name = 't.csv') {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = utf8(source);
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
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
function answer(ui: UiPort, options: Partial<SplitOptions>) {
  const seen: { input: SplitColumnDialogInput | null; outline: SplitOutline | null } = {
    input: null,
    outline: null,
  };
  vi.mocked(ui.chooseSplitColumn).mockImplementation(async (input) => {
    const column = options.column ?? input.column;
    const choice: SplitOptions = {
      column,
      separator: input.likelySeparator(column),
      mergeRuns: false,
      most: 100,
      headerRow: true,
      ...options,
    };
    seen.input = input;
    seen.outline = await input.preview(choice);
    return choice;
  });
  return seen;
}

const notified = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([message]) => message);

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => setLocale(locale));

const PEOPLE = 'id,name ,"city"\r\n1,Ann Lee, "Oslo"\r\n2,Bob,\r\n3,Cy de Wit,"Rome"\r\n';

describe('splitting a column of a CSV file', () => {
  it('puts the parts into columns next to it, as one step, and keeps every other byte', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    const seen = answer(ui, {});
    state.setSelection(tab, { row: 2, col: 1 }, null);
    await commands.run('data.splitColumn');

    expect(seen.input).toMatchObject({
      column: 1,
      hiddenRows: 0,
      columns: [
        { letter: 'A', heading: 'id' },
        { letter: 'B', heading: 'name ' },
        { letter: 'C', heading: 'city' },
      ],
    });
    expect(seen.outline).toMatchObject({ rows: 2, columns: 3 });
    const split =
      'id,name ,name  2,name  3,"city"\r\n1,Ann,Lee,, "Oslo"\r\n2,Bob,,,\r\n3,Cy,de,Wit,"Rome"\r\n';
    expect(wouldSave(tab)).toBe(split);
    expect(tab.doc.kind).toBe('csv');
    expect(notified(ui)).toContain(t('notify.columnSplit', { n: '2', columns: 3 }));

    state.undo(tab);
    expect(wouldSave(tab)).toBe(PEOPLE);
    expect(tab.doc.isDirty).toBe(false);
    state.redo(tab);
    expect(wouldSave(tab)).toBe(split);
  });

  it('takes the values as they are now, edits included', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    state.editCell(tab, 2, 1, 'Bob Ray', 'history.editCell');
    state.setSelection(tab, { row: 0, col: 1 }, null);
    answer(ui, { most: 2 });
    await commands.run('data.splitColumn');
    expect(wouldSave(tab)).toBe(
      'id,name ,name  2,"city"\r\n1,Ann,Lee, "Oslo"\r\n2,Bob,Ray,\r\n3,Cy,de Wit,"Rome"\r\n',
    );
    state.undo(tab);
    expect(tab.doc.getValue(2, 1)).toBe('Bob Ray');
  });

  it('leaves rows a filter hides whole', async () => {
    const { state, commands, tab, ui } = await open('id,name\n1,Ann Lee\n2,Bob Ray\n');
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 2,
      right: 1,
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['1'] }],
    };
    state.setFilter(tab, filter);
    const seen = answer(ui, { column: 1 });
    await commands.run('data.splitColumn');
    expect(seen.input?.hiddenRows).toBe(1);
    expect(seen.outline?.rows).toBe(1);
    expect(wouldSave(tab)).toBe('id,name,name 2\n1,Ann,Lee\n2,Bob Ray,\n');
  });

  it('changes nothing when the dialog is closed, or no value divides', async () => {
    const { commands, tab, ui } = await open(PEOPLE);
    await commands.run('data.splitColumn');
    expect(ui.chooseSplitColumn).toHaveBeenCalledOnce();
    expect(tab.doc.isDirty).toBe(false);
    answer(ui, { column: 1, separator: '|' });
    await commands.run('data.splitColumn');
    expect(wouldSave(tab)).toBe(PEOPLE);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('does nothing when the file changed while the dialog was open', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    vi.mocked(ui.chooseSplitColumn).mockImplementation(async (input) => {
      const choice: SplitOptions = {
        column: 1,
        separator: ' ',
        mergeRuns: false,
        most: 9,
        headerRow: true,
      };
      await input.preview(choice);
      state.editCell(tab, 1, 0, '9', 'history.editCell');
      expect(await input.preview(choice)).toBeNull();
      return choice;
    });
    await commands.run('data.splitColumn');
    expect(tab.doc.fieldCount(0)).toBe(3);
  });

  it('shows the rows that keep the columns from being changed, and offers no conversion', async () => {
    const { commands, tab, ui } = await open('a b,c\n1 2,3\n4,5,6\n');
    await commands.run('data.splitColumn');
    expect(ui.chooseSplitColumn).not.toHaveBeenCalled();
    expect(vi.mocked(ui.showUnsoundRows).mock.calls[0][0]).toMatchObject({ canConvert: false });
    expect(tab.doc.isDirty).toBe(false);
  });

  it('asks before a protected file is changed', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    state.setReadOnly(tab, true);
    answer(ui, { column: 1 });
    vi.mocked(ui.requestEditing).mockResolvedValue(false);
    await commands.run('data.splitColumn');
    expect(ui.requestEditing).toHaveBeenCalledWith(tab);
    expect(ui.chooseSplitColumn).not.toHaveBeenCalled();
    expect(tab.doc.isDirty).toBe(false);

    vi.mocked(ui.requestEditing).mockResolvedValue(true);
    await commands.run('data.splitColumn');
    expect(ui.chooseSplitColumn).toHaveBeenCalledOnce();
    expect(tab.doc.isDirty).toBe(true);
  });
});
