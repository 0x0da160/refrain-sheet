// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A save can take a while, so someone goes on scrolling and typing. The save
 * that finishes meanwhile must leave the sheet where it is, and the text in
 * the cell or the formula bar that is not entered yet.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { Dialogs } from '../../../src/ui/dialogs';
import { subscribeSurfaces } from '../../../src/ui/shell/refresh';
import { createSurfaces } from '../../../src/ui/shell/surfaces';
import type { Toasts } from '../../../src/ui/toasts';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

/** A file whose writes finish when `finish` is called. */
function slowFile(name: string) {
  let bytes = new Uint8Array(0);
  let finish!: () => void;
  const handle = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    getFile: async () => new File([bytes], name, { lastModified: bytes.length }),
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        bytes = new Uint8Array(data);
      },
      close: () => new Promise<void>((resolve) => (finish = resolve)),
    }),
  } as unknown as FileSystemFileHandle;
  return {
    handle,
    /** Once the bytes are on their way to the disk. */
    written: () => vi.waitFor(() => expect(finish).toBeDefined()),
    finish: () => {
      const done = finish;
      finish = undefined as unknown as () => void;
      done();
    },
  };
}

function setup() {
  const state = new AppState();
  const commands = new Commands(state, stubUi({ explainRsfSave: vi.fn(async () => true) }), document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  const { grid, formulaBar, tabBar } = surfaces;
  document.body.append(tabBar.element, formulaBar.element, grid.element);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  subscribeSurfaces(state, surfaces, document.body)(true);
  return { state, commands, grid, formulaBar, tabBar };
}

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

describe.each([
  ['a CSV file', 'file.newCsv', 'picked.csv'],
  ['a workbook', 'file.new', 'picked.rsf'],
] as const)('while %s is saved', (_kind, create, name) => {
  /** A new file that has just been saved, or is being saved for the first time. */
  async function saving(isFirst: boolean) {
    const file = slowFile(name);
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => file.handle),
    );
    const app = setup();
    await app.commands.run(create);
    const tab = app.state.activeTab!;
    app.state.editCell(tab, 0, 0, 'before');
    if (!isFirst) {
      const first = app.commands.run('file.save');
      await file.written();
      file.finish();
      await first;
      app.state.editCell(tab, 0, 0, 'again');
    }
    const saved = app.commands.run('file.save');
    await file.written();
    return { ...app, tab, file, saved };
  }

  it.each([
    ['its first save', true],
    ['a later save', false],
  ])('keeps the text of a cell that is not entered yet when %s finishes', async (_when, isFirst) => {
    const { grid, tabBar, tab, file, saved } = await saving(isFirst);
    grid.openEditor(tab, 0, 0, null);
    const editor = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    editor.value = 'typed';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    file.finish();
    await saved;

    expect(tabBar.element.querySelector('.tab-label')!.textContent).toBe(name);
    expect(tab.doc.isDirty).toBe(false);
    expect(grid.element.querySelector('.cell-editor')).toBe(editor);
    expect(editor.value).toBe('typed');
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(tab.doc.getValue(0, 0)).toBe('typed');
    expect(tab.doc.isDirty).toBe(true);
  });

  it.each([
    ['its first save', true],
    ['a later save', false],
  ])('keeps the place in the sheet when %s finishes', async (_when, isFirst) => {
    const { grid, file, saved } = await saving(isFirst);
    Object.assign(grid.element, { scrollTop: 90, scrollLeft: 40 });
    file.finish();
    await saved;
    expect([grid.element.scrollTop, grid.element.scrollLeft]).toEqual([90, 40]);
  });

  it.each([
    ['its first save', true],
    ['a later save', false],
  ])('keeps the text of the formula bar that is not entered yet when %s finishes', async (_when, isFirst) => {
    const { formulaBar, tab, file, saved } = await saving(isFirst);
    const field = formulaBar.element.querySelector('textarea')!;
    field.focus();
    field.value = 'typed';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    file.finish();
    await saved;

    expect(tab.name).toBe(name);
    expect(field.value).toBe('typed');
    expect(document.activeElement).toBe(field);
  });
});

it('shows another table of the same tab from its start, without the text typed in the one before', async () => {
  const { state, commands, grid } = setup();
  await commands.run('file.newCsv');
  const tab = state.activeTab!;
  state.editCell(tab, 0, 0, 'before');
  grid.openEditor(tab, 0, 0, null);
  grid.element.scrollTop = 90;
  state.setBaseline(tab, doc('a,b\nc,d\n'));
  expect(grid.element.scrollTop).toBe(0);
  expect(grid.element.querySelector('.cell-editor')).toBeNull();
});
