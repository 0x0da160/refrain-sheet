// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Work that reads a large file in slices, and what is typed or saved while it reads: none of it is lost. */
import { describe, expect, it, vi } from 'vitest';
import { Commands, LARGE_OP_CELLS, type UiPort } from '../../../src/app/commands';
import type { GridActionsPort } from '../../../src/app/ports/grid-actions-port';
import { AppState, type Tab } from '../../../src/app/state';
import { PAUSE_MS } from '../../../src/app/commands/typing-pause';
import { DEFAULT_CSV_EXPORT_OPTIONS } from '../../../src/core/interchange/csv-export';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { doc, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const ROWS = 5_000;

function largeCsv(): string {
  expect(ROWS * 6).toBeGreaterThan(LARGE_OP_CELLS);
  return Array.from({ length: ROWS }, (_, r) => `r${r},b,c,d,e,f`).join('\n') + '\n';
}

/** The same rows as JSON Lines, under the names of their columns. */
function largeJsonl(): LosslessDocument {
  const lines = Array.from(
    { length: ROWS - 1 },
    (_, r) => `{"a":"r${r + 1}","b":"b","c":"c","d":1,"e":2,"f":3}\n`,
  );
  const read = LosslessDocument.fromRecords(utf8(lines.join('')), 'jsonl');
  if (!read.ok) throw new Error('not read');
  return read.doc;
}

/** A tab with a large table, and `meanwhile` done once, after the first rows were read. */
function open(
  kind: 'csv' | 'jsonl' | 'rsf',
  meanwhile: (state: AppState, tab: Tab) => void,
  answers: Partial<UiPort> = {},
) {
  const state = new AppState();
  let isDone = false;
  const ui = stubUi({
    ...answers,
    setBusy: vi.fn((_label: string | null, progress?: number | null) => {
      if (!isDone && progress) {
        isDone = true;
        meanwhile(state, tab);
      }
    }),
  });
  const commands = new Commands(state, ui, document);
  const table = kind === 'jsonl' ? largeJsonl() : doc(largeCsv());
  const tab =
    kind === 'rsf'
      ? state.addTab('big.rsf', RsfDocument.fromLossless(table, 'big.rsf', 'Sheet1', 'en'), null)
      : state.addTab(`big.${kind}`, table, null);
  return { state, ui, commands, tab, wasDone: () => isDone };
}

const typeAtTheTop = (state: AppState, tab: Tab): void => void state.editCell(tab, 0, 1, 'typed meanwhile');

describe('what is typed while a large file is read', () => {
  it('is in the spreadsheet a CSV file becomes', async () => {
    const { commands, tab, wasDone } = open('csv', typeAtTheTop);
    await commands.ensureRsf(tab, 'structure');
    expect(wasDone()).toBe(true);
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.doc.getValue(0, 1)).toBe('typed meanwhile');
  });

  it('is in the spreadsheet Convert makes in a new tab', async () => {
    const { state, commands, wasDone } = open('csv', typeAtTheTop);
    await commands.run('sheet.convert');
    expect(wasDone()).toBe(true);
    expect(state.tabs[1].doc.getValue(0, 1)).toBe('typed meanwhile');
  });

  it.each([
    ['takes the place of the file', (commands: Commands, tab: Tab) => commands.ensureRsf(tab, 'structure')],
    ['opens in a new tab', (commands: Commands) => commands.run('sheet.convert')],
  ])('is in the spreadsheet that %s, also when it was not entered yet', async (_what, convert) => {
    const { state, commands, tab } = open('csv', () => undefined);
    let isTyping = true;
    const commitTyping = (): void => {
      if (isTyping) {
        isTyping = false;
        typeAtTheTop(state, tab);
      }
    };
    commands.gridActions = { commitTyping } as unknown as GridActionsPort;
    await convert(commands, tab);
    expect(state.activeTab!.doc.kind).toBe('rsf');
    expect(state.tabs.map((each) => each.doc.getValue(0, 1))).toEqual(
      state.tabs.map(() => 'typed meanwhile'),
    );
  });

  it('is not cut in two: the spreadsheet comes once the typing pauses', async () => {
    const page = document.body;
    let typedAt = 0;
    const type = (): void => {
      typedAt = performance.now();
      page.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const { commands, tab } = open('csv', () => {
      type();
      setTimeout(type, PAUSE_MS / 3);
    });
    const pauses: number[] = [];
    const commitTyping = (): void => void pauses.push(performance.now() - typedAt);
    commands.gridActions = { commitTyping } as unknown as GridActionsPort;
    await commands.ensureRsf(tab, 'structure');
    expect(tab.doc.kind).toBe('rsf');
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toBeGreaterThan(PAUSE_MS - 50);
  });

  it('is in the copy of a sheet', async () => {
    const { commands, tab, wasDone } = open('rsf', typeAtTheTop, {
      promptSheetName: vi.fn(async (_kind, suggested: string) => ({ name: suggested }) as never),
    });
    await commands.run('worksheet.duplicate');
    expect(wasDone()).toBe(true);
    const book = tab.doc as RsfDocument;
    expect(book.sheets).toHaveLength(2);
    expect(book.sheets[1].getValue(0, 1)).toBe('typed meanwhile');
  });

  it('is in an exported file', async () => {
    const { commands, tab, wasDone } = open('rsf', typeAtTheTop, {
      chooseExportCsv: vi.fn(async () => DEFAULT_CSV_EXPORT_OPTIONS),
    });
    const files: Blob[] = [];
    URL.createObjectURL = (file) => {
      files.push(file as Blob);
      return 'blob:fake';
    };
    await commands.run('sheet.exportCsv');
    expect(wasDone()).toBe(true);
    expect(tab.doc.getValue(0, 1)).toBe('typed meanwhile');
    expect((await files[0].text()).split('\n')[0]).toBe('r0,typed meanwhile,c,d,e,f');
  });
});

describe('a row inserted into a large JSON Lines file, which becomes a spreadsheet first', () => {
  it('goes where it was asked for, wherever the selection went meanwhile', async () => {
    const { state, commands, tab, wasDone } = open('jsonl', () => {
      state.setSelection(tab, { row: 10, col: 2 });
    });
    state.setSelection(tab, { row: 3, col: 0 });
    await commands.run('sheet.insertRowAbove');
    expect(wasDone()).toBe(true);
    expect([2, 3, 4].map((row) => tab.doc.getValue(row, 0))).toEqual(['r2', '', 'r3']);
    expect(tab.selection).toEqual({ row: 3, col: 0 });
  });

  it('is inserted twice when it is asked for again meanwhile', async () => {
    let again: Promise<unknown> | undefined;
    const { state, commands, tab } = open('jsonl', () => {
      again = commands.run('sheet.insertRowAbove');
    });
    state.setSelection(tab, { row: 3, col: 0 });
    await commands.run('sheet.insertRowAbove');
    await again;
    expect(tab.doc.rowCount).toBe(ROWS + 2);
  });

  it('moves a formula typed meanwhile with its row, and asks only once', async () => {
    let typing: Promise<unknown> | undefined;
    const { state, ui, commands, tab } = open('jsonl', () => {
      typing = commands.commitCellEdit(tab, 10, 2, '=A11');
    });
    state.setSelection(tab, { row: 3, col: 0 });
    await commands.run('sheet.insertRowAbove');
    await typing;
    expect([10, 11].map((row) => tab.doc.getValue(row, 2))).toEqual(['c', '=A12']);
    expect(tab.doc.getDisplayValue(11, 2)).toBe('r10');
    expect(ui.confirmConvert).toHaveBeenCalledTimes(1);
  });
});

describe('a large paste', () => {
  const ROW = ['p', 'q', 'r', 's', 't'];
  const block = (rows: number): string[][] => Array.from({ length: rows }, () => ROW);

  it('goes into the CSV file as a save under way left it, with what was typed', async () => {
    let saving: Promise<boolean> | undefined;
    const { state, commands, tab, wasDone } = open('csv', () => {
      state.editCell(tab, 0, 0, 'typed meanwhile');
      saving = commands.save(tab, KEEP_SAVE_OPTIONS);
    });
    URL.createObjectURL = () => 'blob:fake';
    const { doc: before } = tab;
    state.setSelection(tab, { row: 0, col: 1 });
    expect(await commands.applyPaste(tab, block(ROWS), null)).toBe(true);
    expect([wasDone(), await saving]).toEqual([true, true]);
    expect(tab.doc).not.toBe(before);
    expect([0, 1, 5].map((col) => tab.doc.getValue(0, col))).toEqual(['typed meanwhile', 'p', 't']);
    expect(tab.doc.getValue(ROWS - 1, 5)).toBe('t');
  });

  it('goes into the sheet it was pasted into, which is shown again', async () => {
    const { state, commands, tab, wasDone } = open('rsf', () => void state.setActiveSheet(tab, second.id));
    const book = tab.doc as RsfDocument;
    const first = book.activeSheet;
    const second = state.addSheet(tab, 'Second')!;
    state.setActiveSheet(tab, first.id);
    state.setSelection(tab, { row: 0, col: 1 });
    expect(await commands.applyPaste(tab, block(ROWS), null)).toBe(true);
    expect(wasDone()).toBe(true);
    expect([book.activeSheetId, first.getValue(0, 1), second.getValue(0, 1)]).toEqual([first.id, 'p', '']);
  });
});

describe('a question about a CSV file asked while it is saved', () => {
  const trim = { options: { tool: 'trim' }, keepFirstRow: true } as const;
  const duplicates = { columns: [1], headerRow: true } as const;

  it.each([
    ['data.trimSpaces', 'chooseCleanUp', trim, 'id,v\n1,a\n2,a\n'],
    ['sheet.removeDuplicateRows', 'chooseRemoveDuplicates', duplicates, 'id,v\n1, a\n'],
  ] as const)('%s is answered for the table the save leaves', async (command, question, answer, expected) => {
    const state = new AppState();
    let isSaved = false;
    const ask = vi.fn(async () => {
      await saving; // a person takes longer than the save
      return answer as never;
    });
    const commands = new Commands(state, stubUi({ [question]: ask }), document);
    const tab = state.addTab('a.csv', doc('id,v\n1, a\n2, a\n'), null);
    URL.createObjectURL = () => 'blob:fake';
    state.setSelection(tab, { row: 1, col: 1 });
    state.editCell(tab, 0, 0, 'id');
    const saving = commands.save(tab, KEEP_SAVE_OPTIONS).then((saved) => (isSaved = saved));
    await commands.run(command);
    expect([isSaved, ask.mock.calls.length]).toEqual([true, 1]);
    const { rowCount } = tab.doc;
    const rows = Array.from({ length: rowCount }, (_, row) =>
      [0, 1].map((col) => tab.doc.getValue(row, col)),
    );
    expect(rows.map((row) => row.join(',') + '\n').join('')).toBe(expected);
  });

  it('is not asked of someone who went to another tab meanwhile', async () => {
    const state = new AppState();
    const ui = stubUi();
    const commands = new Commands(state, ui, document);
    const other = state.addTab('b.csv', doc('x\n'), null);
    const tab = state.addTab('a.csv', doc('id,v\n1,a\n'), null);
    URL.createObjectURL = () => 'blob:fake';
    state.setSelection(tab, { row: 1, col: 1 });
    state.editCell(tab, 1, 1, 'b');
    const saving = commands.save(tab, KEEP_SAVE_OPTIONS);
    const asking = commands.run('data.trimSpaces');
    state.activateTab(other.id);
    await Promise.all([saving, asking]);
    expect(ui.chooseCleanUp).not.toHaveBeenCalled();
  });
});

describe('a table saved while a panel for it is open', () => {
  /** What the panel's Apply says once the table was changed and saved. */
  async function applyAfterSave(command: 'sheet.filter' | 'sheet.sort', answer: object) {
    const state = new AppState();
    let isApplied: unknown;
    const usePanel = vi.fn(async (_input: unknown, onApply?: (result: never) => unknown) => {
      state.editCell(tab, 1, 1, 'changed');
      await commands.save(tab, KEEP_SAVE_OPTIONS);
      isApplied = await onApply?.(answer as never);
      return null;
    });
    const commands = new Commands(state, stubUi({ chooseFilter: usePanel, chooseSort: usePanel }), document);
    const tab = state.addTab('a.csv', doc('id,v\n2,b\n1,a\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 0 });
    URL.createObjectURL = () => 'blob:fake';
    await commands.run(command);
    return { tab, isApplied };
  }

  it('is filtered by it', async () => {
    const column = { col: 0, join: 'and', conditions: [], values: ['1'] };
    const { tab, isApplied } = await applyAfterSave('sheet.filter', {
      action: 'apply',
      headerRow: true,
      column,
    });
    expect(tab.doc.isDirty).toBe(false);
    expect(isApplied).toBe(true);
    expect(tab.doc.filter?.columns).toEqual([column]);
  });

  it('is sorted by it', async () => {
    const keys = [{ col: 0, ascending: true }];
    const { tab, isApplied } = await applyAfterSave('sheet.sort', { action: 'apply', headerRow: true, keys });
    expect(isApplied).toBe(true);
    expect(tab.doc.sort?.keys).toEqual(keys);
  });
});
