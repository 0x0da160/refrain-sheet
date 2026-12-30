// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * "Go to Line…" (Edit > Find and Replace, Ctrl+G on a text sheet): the caret
 * goes to the start of a typed line of a text, JSON, YAML or Markdown sheet,
 * protected ones too, and nothing is written.
 */
import '../../support/text-layout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import type { OpenAsKind } from '../../../src/core/interchange/open-kind';
import { AppState } from '../../../src/app/state';
import type { Dialogs } from '../../../src/ui/dialogs';
import { installShortcuts } from '../../../src/ui/shell/input';
import { createSurfaces, type Surfaces } from '../../../src/ui/shell/surfaces';
import type { Toasts } from '../../../src/ui/toasts';
import { doc, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

let coarse = false;
let listener: ((event: KeyboardEvent) => void) | null = null;

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  coarse = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse)' ? coarse : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  if (listener) {
    window.removeEventListener('keydown', listener);
  }
  vi.unstubAllGlobals();
});

function setup(promptGoToLine: UiPort['promptGoToLine'] = async () => null) {
  const prompt = vi.fn(promptGoToLine);
  const ui = stubUi({ promptGoToLine: prompt });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  const { grid, markdownSheetView, jsonSheetView, yamlSheetView, textSheetView } = surfaces;
  document.body.append(
    ...[grid, markdownSheetView, jsonSheetView, yamlSheetView, textSheetView].map((view) => view.element),
  );
  state.subscribe(() => surfaces.refreshSourceSheetViews());
  const add = vi.spyOn(window, 'addEventListener');
  installShortcuts(state, commands, surfaces);
  listener = add.mock.calls.find(([type]) => type === 'keydown')![1] as typeof listener;
  add.mockRestore();
  return { state, commands, surfaces, ui, prompt };
}

const FILES: Array<
  [kind: OpenAsKind, text: string, editorOf: (s: Surfaces) => Surfaces['textSheetView']['editor']]
> = [
  ['text', 'one\r\ntwo\r\n\r\nfour', (s) => s.textSheetView.editor],
  ['json', '{\n  "a": 1,\n  "b": 2\n}', (s) => s.jsonSheetView.editor],
  ['yaml', 'a: 1\nb: 2\nc: 3\nd: 4', (s) => s.yamlSheetView.editor],
];

async function open(commands: Commands, name: string, text: string): Promise<void> {
  const bytes = utf8(text);
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
}

function pressCtrlG(): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

describe('Go to Line', () => {
  it.each(FILES)(
    'puts the caret at the start of the line in a protected %s file',
    async (kind, text, editorOf) => {
      const { state, commands, surfaces, prompt } = setup(async () => '3');
      await open(commands, `a.${kind === 'text' ? 'txt' : kind}`, text);
      const tab = state.activeTab!;
      state.setReadOnly(tab, true);
      const editor = editorOf(surfaces);
      expect(editor.readOnly).toBe(true);

      await commands.run('search.goToLine');

      expect(prompt).toHaveBeenCalledWith(
        expect.objectContaining({ line: 1, lines: 4 }),
        expect.any(Function),
      );
      expect(editor.caret()).toMatchObject({ line: 3, col: 1 });
      expect(document.activeElement).toBe(editor.field);
      expect(tab.doc.isDirty).toBe(false);
    },
  );

  it('takes the text of a Markdown document, and says how to get there from the formatted view', async () => {
    const { state, commands, surfaces, ui, prompt } = setup(async () => '4');
    await open(commands, 'a.md', '# One\n\nTwo\n\nThree\n');
    const view = surfaces.markdownSheetView;
    view.setFormatted(true);
    expect(commands.isEnabled('search.goToLine')).toBe(false);
    expect(commands.disabledReason('search.goToLine')).toBe(t('goToLine.formattedTooltip'));
    pressCtrlG();
    expect(ui.notify).toHaveBeenCalledWith(t('goToLine.formattedTooltip'), 'info');
    expect(prompt).not.toHaveBeenCalled();

    view.setFormatted(false);
    expect(commands.isEnabled('search.goToLine')).toBe(true);
    await commands.run('search.goToLine');
    expect(view.editor.caret()).toMatchObject({ line: 4, col: 1, lines: 6 });
    expect(document.activeElement).toBe(view.editor.field);
    expect(state.activeTab!.doc.isDirty).toBe(false);
  });

  it('leaves what Find has marked in the Markdown text', async () => {
    const { commands, surfaces } = setup(async () => '3');
    await open(commands, 'a.md', 'one\ntwo\nthree one\n');
    const { editor } = surfaces.markdownSheetView;
    surfaces.markdownSheetView.setFormatted(false);
    const marked = () =>
      [...editor.view.contentDOM.querySelectorAll('mark')].map((mark) => [mark.textContent, mark.className]);
    editor.goToLine(2);
    expect(marked()).toEqual([]);
    editor.setMatches(
      [
        { start: 0, end: 3 },
        { start: 14, end: 17 },
      ],
      1,
    );
    const before = marked();
    expect(before.map(([text]) => text)).toEqual(['one', 'one']);
    await commands.run('search.goToLine');
    expect(editor.caret().line).toBe(3);
    expect(marked()).toEqual(before);
  });

  it('takes a line of the text only, in half-width or full-width digits', async () => {
    let validate: (text: string) => string | null = () => null;
    const { commands, surfaces } = setup(async (_, check) => {
      validate = check;
      return ' ２ ';
    });
    await open(commands, 'a.txt', 'one\ntwo\nthree');
    await commands.run('search.goToLine');
    expect(surfaces.textSheetView.editor.caret().line).toBe(2);

    const error = t('goToLine.error', { lines: 3 });
    expect(['1', '3', '３', ' 2 ', '02'].map(validate)).toEqual([null, null, null, null, null]);
    expect(['', '0', '4', '-1', '1.5', '2:1', 'two', '9'.repeat(400)].map(validate)).toEqual(
      Array.from({ length: 8 }, () => error),
    );
  });

  it('leaves the caret where it is when the dialog is cancelled', async () => {
    const { commands, surfaces } = setup(async () => null);
    await open(commands, 'a.txt', 'one\ntwo\nthree');
    const { editor } = surfaces.textSheetView;
    editor.goToLine(2);
    await commands.run('search.goToLine');
    expect(editor.caret().line).toBe(2);
  });

  it('marks the line on a touch screen, and leaves the keyboard down', async () => {
    coarse = true;
    const { commands, surfaces } = setup(async () => '3');
    await open(commands, 'a.txt', 'one\ntwo\nthree');
    const { editor } = surfaces.textSheetView;
    await commands.run('search.goToLine');
    expect(editor.caret().line).toBe(3);
    expect(editor.field.classList.contains('is-pointed')).toBe(true);
    expect(document.activeElement).not.toBe(editor.field);
  });
});

describe('Ctrl+G and the two commands it opens', () => {
  it('goes to a line on a text sheet, and to a cell on a sheet of cells', async () => {
    const { state, commands, ui, prompt } = setup();
    await open(commands, 'a.txt', 'one\ntwo');
    expect(pressCtrlG().defaultPrevented).toBe(true);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(ui.promptGoToCell).not.toHaveBeenCalled();

    state.addTab('b.csv', doc('a,b\n'), null);
    pressCtrlG();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(ui.promptGoToCell).toHaveBeenCalledTimes(1);
  });

  it('offers the one that applies, and names it on the other', async () => {
    const { state, commands } = setup();
    const offered = () =>
      (['search.goToCell', 'search.goToLine'] as const).map((id) => [
        commands.isEnabled(id),
        commands.disabledReason(id),
      ]);
    expect(offered()).toEqual([
      [false, null],
      [false, null],
    ]);
    await open(commands, 'a.json', '{}');
    expect(offered()).toEqual([
      [false, t('goToCell.onlyCellsTooltip')],
      [true, null],
    ]);
    state.addTab('b.csv', doc('a,b\n'), null);
    expect(offered()).toEqual([
      [true, null],
      [false, t('goToLine.onlyTextTooltip')],
    ]);
  });
});
