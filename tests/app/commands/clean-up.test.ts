// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Clean Up Values, through the command layer: which cells a tool
 * works on, the count shown before anything is written, the one undoable
 * edit that applies it, and the CSV save that rewrites only the changed
 * fields.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import {
  Commands,
  type CleanUpChoice,
  type CleanUpDialogInput,
  type CleanUpPreview,
  type CommandId,
  type UiPort,
} from '../../../src/app/commands';
import { loggedSteps } from '../../../src/app/csv-step-log';
import { setLocale } from '../../../src/app/i18n';
import type { CleanUpOptions } from '../../../src/core/clean-up';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { saved, utf8 } from '../../support/helpers';

/** A UI whose Clean Up dialog records its input, counts once, and confirms `options` (or cancels with null). */
function cleanUpUi(options: CleanUpOptions | null, keepFirstRow = true) {
  const seen: { input: CleanUpDialogInput | null; preview: CleanUpPreview | null } = {
    input: null,
    preview: null,
  };
  const ui = editingUi({
    chooseCleanUp: vi.fn(async (input: CleanUpDialogInput): Promise<CleanUpChoice | null> => {
      seen.input = input;
      seen.preview = await input.preview(options ?? { tool: 'trim' }, keepFirstRow);
      return options ? { options, keepFirstRow } : null;
    }),
  });
  return { ui, seen };
}

async function openCsv(text: string, ui: UiPort) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = utf8(text);
  await commands.openFiles([{ name: 'a.csv', bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, doc: tab.doc as LosslessDocument };
}

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('the target', () => {
  it('works on the whole column of a single selected cell, leaving the headings row as it is', async () => {
    setLocale('en');
    const csv = 'code,name\r\n" 1 ",x\r\n2 ,y\r\n';
    const { ui, seen } = cleanUpUi({ tool: 'trim' });
    const { state, commands, tab, doc } = await openCsv(csv, ui);
    state.setSelection(tab, { row: 2, col: 0 });
    await commands.run('data.trimSpaces');
    expect(seen.input).toMatchObject({
      tool: 'trim',
      targetLabel: 'Column A (3 rows)',
      offerKeepFirstRow: true,
    });
    expect(seen.preview).toMatchObject({ ok: true, cells: 2, changes: 2 });
    expect(doc.getValue(1, 0)).toBe('1');
    expect(doc.getValue(2, 0)).toBe('2');
    // Only the two edited fields are rewritten, each keeping its own quoting; line endings and the other column stay as they were.
    expect(decode(saved(doc))).toBe('code,name\r\n"1",x\r\n2,y\r\n');
  });

  it('includes the first row when asked, and counts a selected range as it is', async () => {
    const { ui, seen } = cleanUpUi({ tool: 'case', to: 'upper' }, false);
    const { state, commands, tab, doc } = await openCsv('a,b,c\nd,e,f\ng,h,i\n', ui);
    state.setSelection(tab, { row: 1, col: 2 }, { row: 0, col: 1 });
    await commands.run('data.changeCase');
    expect(seen.input).toMatchObject({ targetLabel: 'Range B1:C2', offerKeepFirstRow: false });
    expect(seen.preview).toMatchObject({ ok: true, cells: 4, changes: 4 });
    expect(decode(saved(doc))).toBe('a,B,C\nd,E,F\ng,h,i\n');
  });

  it('shows a sample of the first changes, before and after', async () => {
    const { ui, seen } = cleanUpUi({ tool: 'width', alphanumeric: 'half', katakana: 'full' });
    const { state, commands, tab } = await openCsv('name\nﾔﾏﾀﾞ\nＡＢＣ\nok\n', ui);
    state.setSelection(tab, { row: 0, col: 0 });
    await commands.run('data.convertWidth');
    expect(seen.preview).toEqual({
      ok: true,
      cells: 3,
      changes: 2,
      formulas: 0,
      notDigits: 0,
      sample: [
        { cell: 'A2', before: 'ﾔﾏﾀﾞ', after: 'ヤマダ' },
        { cell: 'A3', before: 'ＡＢＣ', after: 'ABC' },
      ],
    });
  });
});

describe('applying', () => {
  it('is one undoable edit that restores the original bytes', async () => {
    const csv = '"note"\n"line 1\nline 2"\n"x\r\ny"\n';
    const { ui } = cleanUpUi({ tool: 'lineBreaks', joinWith: 'none' });
    const { state, commands, tab, doc } = await openCsv(csv, ui);
    state.setSelection(tab, { row: 1, col: 0 });
    await commands.run('data.removeLineBreaks');
    expect(doc.getValue(1, 0)).toBe('line 1line 2');
    expect(doc.getValue(2, 0)).toBe('xy');
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('2'), 'info', tab);
    await commands.run('edit.undo');
    expect(decode(saved(doc))).toBe(csv);
    expect(doc.isDirty).toBe(false);
  });

  it('asks to start editing a protected file before the dialog, and logs the step it then applies', async () => {
    const { ui } = cleanUpUi({ tool: 'trim' });
    const { state, commands, tab, doc } = await openCsv('code\n 1 \n', ui);
    state.setReadOnly(tab, true);
    state.setSelection(tab, { row: 1, col: 0 });
    vi.mocked(ui.requestEditing).mockResolvedValueOnce(false);
    await commands.run('data.trimSpaces');
    expect(ui.chooseCleanUp).not.toHaveBeenCalled();
    expect(doc.getValue(1, 0)).toBe(' 1 ');

    await commands.run('data.trimSpaces');
    expect(ui.requestEditing).toHaveBeenCalledTimes(2);
    expect(vi.mocked(ui.requestEditing).mock.invocationCallOrder[1]).toBeLessThan(
      vi.mocked(ui.chooseCleanUp).mock.invocationCallOrder[0],
    );
    expect(tab.readOnly).toBe(false);
    expect(doc.getValue(1, 0)).toBe('1');
    // Applied there and then, not replayed by the write guard: announced, and kept as a step to save.
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('1'), 'info', tab);
    expect(loggedSteps(tab)).toHaveLength(1);
  });

  it('changes nothing when the dialog is cancelled', async () => {
    const { ui, seen } = cleanUpUi(null);
    const { state, commands, tab, doc } = await openCsv('a\n b \n', ui);
    state.setSelection(tab, { row: 1, col: 0 });
    await commands.run('data.trimSpaces');
    expect(seen.input).not.toBeNull();
    expect(doc.getValue(1, 0)).toBe(' b ');
    expect(tab.history.canUndo).toBe(false);
  });

  it('never changes rows a filter hides', async () => {
    const { ui, seen } = cleanUpUi({ tool: 'trim' });
    const env = openRsfSheet(
      [
        ['name', 'keep'],
        [' a ', 'y'],
        [' b ', 'n'],
        [' c ', 'y'],
      ],
      ui,
    );
    env.state.setFilter(env.tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 1,
      headerRow: true,
      columns: [{ col: 1, join: 'and', conditions: [], values: ['y'] }],
    });
    env.state.setSelection(env.tab, { row: 1, col: 0 });
    await env.commands.run('data.trimSpaces');
    expect(seen.input?.hiddenRows).toBe(1);
    expect([1, 2, 3].map((r) => env.doc.getValue(r, 0))).toEqual(['a', ' b ', 'c']);
  });

  it('leaves formula cells on a spreadsheet sheet as they are', async () => {
    const { ui, seen } = cleanUpUi({
      tool: 'replace',
      find: 'a',
      replacement: 'b',
      matchCase: false,
      regex: false,
    });
    const env = openRsfSheet([['x'], ['a'], ['=LOWER("A")']], ui);
    env.state.setSelection(env.tab, { row: 1, col: 0 });
    await env.commands.run('data.replaceInColumn');
    expect(seen.preview).toMatchObject({ ok: true, changes: 1, formulas: 1 });
    expect(env.doc.getValue(1, 0)).toBe('b');
    expect(env.doc.getValue(2, 0)).toBe('=LOWER("A")');
  });
});

describe('zero padding', () => {
  it('starts at the longest number and pads the shorter ones, leaving other values', async () => {
    const { ui, seen } = cleanUpUi({ tool: 'zeroPad', digits: 7 });
    const { state, commands, tab, doc } = await openCsv('zip,city\n1000001,a\n600001,b\n12-3,c\n,d\n', ui);
    state.setSelection(tab, { row: 0, col: 0 });
    await commands.run('data.zeroPad');
    expect(seen.input?.defaultDigits).toBe(7);
    expect(seen.preview).toMatchObject({ ok: true, changes: 1, notDigits: 1 });
    expect(decode(saved(doc))).toBe('zip,city\n1000001,a\n0600001,b\n12-3,c\n,d\n');
  });

  it('is for CSV files: a spreadsheet sheet would show the value as a number', () => {
    setLocale('en');
    const env = openRsfSheet([['1']]);
    env.state.setSelection(env.tab, { row: 0, col: 0 });
    expect(env.commands.isEnabled('data.zeroPad')).toBe(false);
    expect(env.commands.disabledReason('data.zeroPad')).toMatch(/CSV files/);
    for (const id of ['data.trimSpaces', 'data.replaceInColumn'] as CommandId[]) {
      expect(env.commands.isEnabled(id)).toBe(true);
    }
  });
});

describe('the count', () => {
  it('reports options that cannot run instead of counting', async () => {
    const { ui, seen } = cleanUpUi(null);
    const { state, commands, tab } = await openCsv('a\nb\n', ui);
    state.setSelection(tab, { row: 0, col: 0 });
    await commands.run('data.replaceInColumn');
    const preview = await seen.input!.preview(
      { tool: 'replace', find: '(', replacement: '', matchCase: false, regex: true },
      true,
    );
    expect(preview).toMatchObject({ ok: false, error: 'invalidPattern' });
  });

  it('reports a pattern that takes too long to match a value', async () => {
    const { ui, seen } = cleanUpUi(null);
    const { state, commands, tab } = await openCsv(`h\n${'a'.repeat(3000)}\n`, ui);
    state.setSelection(tab, { row: 0, col: 0 });
    await commands.run('data.replaceInColumn');
    const preview = await seen.input!.preview(
      { tool: 'replace', find: '(a+)+\\1?b', replacement: '', matchCase: true, regex: true },
      true,
    );
    expect(preview).toMatchObject({ ok: false, error: 'patternTooSlow' });
  });

  it('drops a count that a newer one replaced', async () => {
    const { ui, seen } = cleanUpUi(null);
    const rows = Array.from({ length: 30_000 }, (_, i) => ` ${i} `).join('\n');
    const { state, commands, tab } = await openCsv(`h\n${rows}\n`, ui);
    state.setSelection(tab, { row: 0, col: 0 });
    await commands.run('data.trimSpaces');
    const first = seen.input!.preview({ tool: 'trim' }, true);
    const second = seen.input!.preview({ tool: 'trim' }, false);
    expect(await first).toBeNull();
    expect(await second).toMatchObject({ ok: true, changes: 30_000 });
  });
});
