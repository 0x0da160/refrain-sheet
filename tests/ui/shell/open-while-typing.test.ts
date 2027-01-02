// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A file can take a while to open: a large one is read in parts, one on Google
 * Drive is downloaded. Someone who goes on typing meanwhile finds the text
 * where it was typed, although something else has come to the front, and the
 * keyboard on the sheet that has.
 */
import { typeText } from '../../support/text-layout';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import type { FileIoCommands } from '../../../src/app/commands/file-io';
import type { OpenedFile } from '../../../src/app/file-access';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { RsfDocument } from '../../../src/core/rsf/document';
import type { Dialogs } from '../../../src/ui/dialogs';
import { subscribeSurfaces } from '../../../src/ui/shell/refresh';
import { createSurfaces } from '../../../src/ui/shell/surfaces';
import type { Toasts } from '../../../src/ui/toasts';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

function file(name: string, text: string): OpenedFile {
  const bytes = utf8(text);
  return { name, bytes, handle: null, size: bytes.length };
}

/** A file dropped on the window; jsdom's own has no `arrayBuffer`. */
function dropped(name: string, text: string): File {
  const made = new File([text], name);
  made.arrayBuffer = async () => utf8(text).slice().buffer;
  return made;
}

function setup() {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  const { grid, formulaBar, sheetBar, textSheetView } = surfaces;
  document.body.append(formulaBar.element, grid.element, textSheetView.element, sheetBar.element);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  subscribeSurfaces(state, surfaces, document.body)(true);
  const { fileIo } = (commands as unknown as { parts: { fileIo: FileIoCommands } }).parts;
  return { state, commands, fileIo, ...surfaces };
}

type App = ReturnType<typeof setup>;

function type(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** What brings something else to the front once its file was read. */
const OPENINGS: ReadonlyArray<[string, (app: App, tab: Tab) => Promise<void>]> = [
  ['another file opens', ({ commands }) => commands.openFiles([file('new.csv', 'a,b\n')])],
  [
    'a file that is open already comes to the front',
    async ({ state, commands }, tab) => {
      expect(state.tabs[0]).not.toBe(tab);
      await commands.openFiles([file('other.csv', 'x\n')]);
      expect(state.activeTab).toBe(state.tabs[0]);
    },
  ],
  [
    'a comparison opens',
    async ({ state, commands }) => {
      await commands.compare.compareDropped([dropped('a.csv', 'a\n'), dropped('b.csv', 'b\n')], [null, null]);
      expect(state.comparisons.active).not.toBeNull();
    },
  ],
  [
    'a CSV file is added to the workbook as a sheet',
    async ({ fileIo }, tab) => {
      const { doc } = tab as { doc: RsfDocument };
      const count = doc.sheetCount;
      await fileIo.opening.addSheetsFromFiles(tab, [file('added.csv', 'a,b\n')]);
      expect(doc.sheetCount).toBe(count + 1);
      expect(doc.activeSheet.name).toBe('added');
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

afterEach(() => vi.unstubAllGlobals());

describe.each(OPENINGS)('text being typed when %s', (_what, open) => {
  /** A new workbook in front, with another file open behind it. */
  async function withWorkbook() {
    const app = setup();
    await app.commands.openFiles([file('other.csv', 'x\n')]);
    await app.commands.run('file.new');
    const tab = app.state.activeTab!;
    app.state.editCell(tab, 1, 1, 'before');
    app.state.setSelection(tab, { row: 1, col: 1 });
    const sheet = (tab.doc as RsfDocument).activeSheet;
    return { ...app, app, tab, sheet };
  }

  it('is taken into its cell', async () => {
    const { app, state, grid, tab, sheet } = await withWorkbook();
    grid.openEditor(tab, 1, 1, null);
    type(grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!, 'typed');
    await open(app, tab);
    expect(sheet.getValue(1, 1)).toBe('typed');
    expect(grid.element.querySelector('.cell-editor')).toBeNull();
    expect(grid.isNavigating()).toBe(true);
    // As one step, like any other text that was entered.
    state.undo(tab);
    if (sheet.getValue(1, 1) === 'typed') {
      state.undo(tab); // the first step took back the added sheet
    }
    expect(sheet.getValue(1, 1)).toBe('before');
  });

  it('is taken from the formula bar', async () => {
    const { app, grid, formulaBar, tab, sheet } = await withWorkbook();
    const field = formulaBar.element.querySelector('textarea')!;
    field.focus();
    type(field, 'typed');
    await open(app, tab);
    expect(sheet.getValue(1, 1)).toBe('typed');
    expect(grid.isNavigating()).toBe(true);
  });

  it('is taken into the text of a text sheet', async () => {
    const { app, commands, state } = await withWorkbook();
    commands.newTextDocument('text');
    const tab = state.activeTab!;
    const sheet = (tab.doc as RsfDocument).activeSheet;
    typeText(app.textSheetView.editor, 'typed');
    expect(sheet.getValue(0, 0)).toBe('');
    await open(app, tab);
    expect(sheet.getValue(0, 0)).toBe('typed');
  });

  it('is taken as the name of the sheet', async () => {
    const { app, grid, state, sheetBar, tab, sheet } = await withWorkbook();
    const [names, before] = [
      () => state.tabs.map(({ doc }) => (doc as RsfDocument).sheets?.[0].name),
      sheet.name,
    ];
    expect(names()).toEqual([undefined, before]);
    sheetBar.element
      .querySelector('.sheet-tab')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }));
    const field = sheetBar.element.querySelector('input')!;
    expect(document.activeElement).toBe(field);
    type(field, 'typed');
    await open(app, tab);
    expect(sheet.name).toBe('typed');
    expect(sheetBar.element.querySelector('input')).toBeNull();
    expect(grid.isNavigating()).toBe(true);
  });
});
