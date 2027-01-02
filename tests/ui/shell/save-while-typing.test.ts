// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Save and the other commands that read the file take what is being typed
 * first. A toolbar button and a key leave the cell's editor open, so without
 * that the file is written as it was before, and told to be saved.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { COMMAND_IDS, commandSpec } from '../../../src/app/commands/catalog';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { Dialogs } from '../../../src/ui/dialogs';
import { installShortcuts, unsavedTabs } from '../../../src/ui/shell/input';
import { subscribeSurfaces } from '../../../src/ui/shell/refresh';
import { createSurfaces } from '../../../src/ui/shell/surfaces';
import type { Toasts } from '../../../src/ui/toasts';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

/** A file on disk, and what is written to it. */
function fileOnDisk(name: string, text: string) {
  let bytes = new TextEncoder().encode(text);
  let writes = 0;
  const handle = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    getFile: async () => new File([bytes], name, { lastModified: 1 }),
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        bytes = new Uint8Array(data);
        writes += 1;
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  return { handle, text: () => new TextDecoder().decode(bytes), writes: () => writes };
}

const listeners: Array<(event: KeyboardEvent) => void> = [];

function setup(answers: Partial<UiPort> = {}) {
  const state = new AppState();
  const ui = stubUi(answers);
  const commands = new Commands(state, ui, document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  const { grid, formulaBar, toolbar } = surfaces;
  document.body.append(toolbar.element, formulaBar.element, grid.element);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  subscribeSurfaces(state, surfaces, document.body)(true);
  const add = vi.spyOn(window, 'addEventListener');
  installShortcuts(state, commands, surfaces);
  listeners.push(add.mock.calls.find(([type]) => type === 'keydown')![1] as (event: KeyboardEvent) => void);
  add.mockRestore();
  return { state, ui, commands, surfaces, grid, formulaBar, toolbar };
}

type App = ReturnType<typeof setup>;

function openCsv({ state }: App, text = 'a,b\n1,2\n') {
  const file = fileOnDisk('data.csv', text);
  const tab = state.addTab('data.csv', doc(text), file.handle);
  state.setSelection(tab, { row: 1, col: 0 });
  return { tab, file };
}

const editorOf = (app: App): HTMLTextAreaElement | null =>
  app.grid.element.querySelector<HTMLTextAreaElement>('.cell-editor');

function type(field: HTMLTextAreaElement, text: string): void {
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

const FIELDS: ReadonlyArray<[string, (app: App, text: string) => HTMLTextAreaElement]> = [
  [
    'the cell',
    (app, text) => {
      const tab = app.state.activeTab!;
      app.grid.openEditor(tab, tab.selection!.row, tab.selection!.col, null);
      const editor = editorOf(app)!;
      type(editor, text);
      return editor;
    },
  ],
  [
    'the formula bar',
    (app, text) => {
      const field = app.formulaBar.element.querySelector('textarea')!;
      field.focus();
      type(field, text);
      return field;
    },
  ],
];

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: false,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  for (const listener of listeners.splice(0)) {
    window.removeEventListener('keydown', listener);
  }
  vi.unstubAllGlobals();
});

describe.each(FIELDS)('text being typed in %s', (_where, typeIn) => {
  it.each<[string, (app: App) => void]>([
    [
      'the Save button',
      ({ toolbar }) => {
        const button = toolbar.element.querySelector<HTMLButtonElement>('[data-command="file.save"]')!;
        // The button keeps the keyboard where it is, so nothing is entered by leaving the field.
        const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        button.dispatchEvent(press);
        expect(press.defaultPrevented).toBe(true);
        button.click();
      },
    ],
    [
      'Ctrl+S',
      () =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
        ),
    ],
  ])('is in the file that %s writes', async (_how, save) => {
    const app = setup();
    const { tab, file } = openCsv(app);
    typeIn(app, 'typed');
    save(app);
    await vi.waitFor(() => expect(file.writes()).toBe(1));
    expect(file.text()).toBe('a,b\ntyped,2\n');
    expect(tab.doc.isDirty).toBe(false);
    expect(editorOf(app)).toBeNull();
    // The sheet has the keyboard, and the edit is one step like any other.
    expect(app.grid.isNavigating()).toBe(true);
    app.state.undo(tab);
    expect(tab.doc.getValue(1, 0)).toBe('1');
  });

  it('asks about a formula in a CSV file first, and saves it as text when it stays one', async () => {
    let answer!: (converts: boolean) => void;
    const app = setup({
      confirmConvert: vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve))),
    });
    const { file } = openCsv(app);
    typeIn(app, '=A1');
    const saved = app.commands.run('file.save');
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(file.writes()).toBe(0);
    answer(false);
    await saved;
    expect(file.text()).toBe('a,b\n=A1,2\n');
    expect(app.ui.confirmConvert).toHaveBeenCalledTimes(1);
  });

  it('stays there, and nothing is written, when a rule refuses it', async () => {
    const app = setup();
    await app.commands.run('file.new');
    const tab = app.state.activeTab!;
    const rule = { kind: 'list' as const, values: ['ok'] };
    expect(app.state.setValidation(tab, { top: 0, left: 0, bottom: 0, right: 0, rule })).toBe(true);
    app.state.setSelection(tab, { row: 0, col: 0 });
    const save = vi.spyOn(app.commands, 'save').mockResolvedValue(true);
    const field = typeIn(app, 'no');
    await app.commands.run('file.save');
    expect(save).not.toHaveBeenCalled();
    expect(tab.doc.getValue(0, 0)).toBe('');
    expect(field.value).toBe('no');
    expect(app.state.valueRefused).toBeNull();
    // Put right, it is saved.
    type(field, 'ok');
    await app.commands.run('file.save');
    expect(save).toHaveBeenCalledTimes(1);
    expect(tab.doc.getValue(0, 0)).toBe('ok');
  });

  it('waits while a protected file asks to start editing', async () => {
    const app = setup();
    const { tab, file } = openCsv(app);
    app.state.setReadOnly(tab, true);
    const asked = vi.fn();
    app.state.warnBlocked = asked;
    typeIn(app, 'typed');
    await app.commands.run('file.save');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(file.writes()).toBe(0);
    expect(tab.doc.getValue(1, 0)).toBe('1');
    // Started: the text goes in, and the next press saves it.
    app.state.setReadOnly(tab, false);
    asked.mock.calls[0][2]();
    expect(tab.doc.getValue(1, 0)).toBe('typed');
    await app.commands.run('file.save');
    expect(file.text()).toBe('a,b\ntyped,2\n');
  });

  it('counts as a change of the file when the page is left', () => {
    const app = setup();
    const { tab } = openCsv(app);
    expect(unsavedTabs(app.state, app.surfaces)).toEqual([]);
    const field = typeIn(app, '1');
    expect(unsavedTabs(app.state, app.surfaces)).toEqual([]);
    type(field, 'typed');
    expect(unsavedTabs(app.state, app.surfaces)).toEqual([tab]);
    // Leaving the page asks with the text where it is.
    expect(field.value).toBe('typed');
    expect(tab.doc.isDirty).toBe(false);
  });
});

it('takes the text as shown when Save is pressed while it is being converted', async () => {
  const app = setup();
  const { file } = openCsv(app);
  const sink = app.grid.element.querySelector('textarea')!;
  app.grid.focusGrid();
  sink.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  type(sink, 'とうきょう');
  // The key belongs to the conversion: it enters nothing and saves nothing.
  const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isComposing', { value: true });
  sink.dispatchEvent(event);
  expect(editorOf(app)!.value).toBe('とうきょう');
  await app.commands.run('file.save');
  expect(file.text()).toBe('a,b\nとうきょう,2\n');
  // What the conversion still sends afterwards goes nowhere.
  sink.value = 'とうきょう';
  sink.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'とうきょう' }));
  sink.dispatchEvent(new Event('input', { bubbles: true }));
  expect(editorOf(app)).toBeNull();
  expect(sink.value).toBe('');
});

it('is taken by every command that writes, checks or prints the file', () => {
  expect(COMMAND_IDS.filter((id) => commandSpec(id).takesTyping).sort()).toEqual([
    'convert.table',
    'convert.toCsv',
    'convert.toJson',
    'convert.toJsonl',
    'convert.toMarkdown',
    'convert.toSheet',
    'convert.toTsv',
    'convert.toYaml',
    'data.checkCharacters',
    'data.checkImport',
    'data.checkValidation',
    'data.checkValueChanges',
    'data.columns',
    'data.compareDiff',
    'drive.save',
    'drive.saveAs',
    'file.check',
    'file.compareSaved',
    'file.encrypt',
    'file.print',
    'file.reviewChanges',
    'file.save',
    'file.saveOptions',
    'file.splitCsv',
    'sheet.exportCsv',
    'sheet.exportJson',
    'sheet.exportJsonl',
    'sheet.exportSheet',
    'sheet.exportTsv',
    'sheet.exportXlsx',
  ]);
});
