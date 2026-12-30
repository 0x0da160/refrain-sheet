// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Edit > Lines in the text sheets' editors: which lines each command takes,
 * where it leaves the caret, and what it says. How lines are compared and
 * sorted is in `tests/core/source/line-operations.test.ts`, how each kind of
 * file writes a comment in `tests/core/source/comments.test.ts`.
 */
import { selectText } from '../../support/text-layout';
import { undo } from '@codemirror/commands';
import { EditorSelection } from '@codemirror/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type CommandId } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import type { IndentationChoice } from '../../../src/app/ports/source-port';
import { AppState } from '../../../src/app/state';
import type { Dialogs } from '../../../src/ui/dialogs';
import { createSurfaces } from '../../../src/ui/shell/surfaces';
import type { CodeEditor } from '../../../src/ui/source/code-editor';
import type { Toasts } from '../../../src/ui/toasts';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

let coarse = false;

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  coarse = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{ matches: query === '(pointer: coarse)' && coarse, media: query },
    ...{ addEventListener: () => {}, removeEventListener: () => {} },
  }));
});

afterEach(() => vi.unstubAllGlobals());

/** Whether the editor took the key and kept it from the page. */
function press(editor: CodeEditor, key: string, keyCode: number, held: KeyboardEventInit): boolean {
  return !editor.view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true, composed: true, ...held }),
  );
}

function setup() {
  const state = new AppState();
  const ui = stubUi();
  const commands = new Commands(state, ui, document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  document.body.append(surfaces.textSheetView.element, surfaces.markdownSheetView.element);
  state.subscribe(() => surfaces.refreshSourceSheetViews());
  const open = async (name: string, text: string): Promise<void> => {
    const bytes = utf8(text);
    await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
    state.setReadOnly(state.activeTab!, false);
  };
  const said = (): unknown => vi.mocked(ui.notify).mock.lastCall?.[0];
  return { state, ui, commands, surfaces, open, said };
}

/** The text with `|` at each end of the selection, or at the caret. */
function shown({ text, view }: CodeEditor): string {
  const { from, to, empty } = view.state.selection.main;
  return empty
    ? `${text.slice(0, from)}|${text.slice(from)}`
    : `${text.slice(0, from)}|${text.slice(from, to)}|${text.slice(to)}`;
}

/** Runs `command` on a text whose selection is where `|` stands in it, and gives the text that way. */
async function run(
  command: CommandId,
  marked: string,
  name = 'a.txt',
): Promise<{ shown: string; said: unknown }> {
  const { commands, surfaces, open, said } = setup();
  await open(name, marked.replaceAll('|', ''));
  const { editor } = surfaces.textSheetView;
  const from = marked.indexOf('|');
  const to = marked.lastIndexOf('|');
  selectText(editor, from, to === from ? from : to - 1);
  await commands.run(command);
  return { shown: shown(editor), said: said() };
}

describe('moving, duplicating and deleting lines', () => {
  it.each<[CommandId, string, string]>([
    ['lines.moveUp', 'a\nb|b\nc', 'b|b\na\nc'],
    ['lines.moveUp', 'a|\nb', 'a|\nb'],
    ['lines.moveDown', 'a\n|b\nc|\nd', 'a\nd\n|b\nc|'],
    ['lines.duplicate', 'a|\nb', 'a\na|\nb'],
    ['lines.duplicate', '|a\nb\n|c', 'a\nb\n|a\nb\n|c'],
    ['lines.delete', 'a\n|b\nc|\nd', 'a\nd|'],
    ['lines.delete', '|a', '|'],
  ])('%s: %j', async (command, before, after) => {
    const done = await run(command, before);
    expect(done).toEqual({ shown: after, said: undefined });
  });
});

describe('making lines comments', () => {
  it.each([
    ['the caret stays with the text', '  a|b', '  -- a|b'],
    ['a caret where the mark goes in is after it', '|ab', '-- |ab'],
    ['the selection stays with the text', 'a\nb|b\nc|c\nd', 'a\n-- b|b\n-- c|c\nd'],
    ['a line the selection only reaches the start of is not among them', '|a\n|b', '-- |a\n|b'],
    ['and back', '|-- a\n  --b|\nc', '|a\n  b|\nc'],
  ])('%s', async (_, before, after) => {
    const done = await run('lines.toggleComment', before, 'a.sql');
    expect(done).toEqual({ shown: after, said: undefined });
  });

  it('is in Markdown and YAML texts too', async () => {
    const { commands, surfaces, open } = setup();
    document.body.append(surfaces.yamlSheetView.element);
    await open('a.yaml', 'a: 1\n');
    await commands.run('lines.toggleComment');
    expect(surfaces.yamlSheetView.editor.text).toBe('# a: 1\n');
    await open('a.md', 'a\n');
    surfaces.markdownSheetView.setFormatted(false);
    await commands.run('lines.toggleComment');
    expect(surfaces.markdownSheetView.editor.text).toBe('<!-- a -->\n');
  });

  it('goes by the name the file has now', async () => {
    const { state, commands, open } = setup();
    await open('a.txt', 'a');
    expect(commands.disabledReason('lines.toggleComment')).toBe(t('lines.noCommentsTooltip'));
    state.adoptSavedName(state.activeTab!, 'a.sql');
    expect(commands.isEnabled('lines.toggleComment')).toBe(true);
  });

  it('takes Ctrl+/ only where it makes a comment, and leaves it to Keyboard Shortcuts elsewhere', async () => {
    const { surfaces, open } = setup();
    const { editor } = surfaces.textSheetView;
    const reached = vi.fn();
    window.addEventListener('keydown', reached);
    await open('a.sql', 'a');
    expect(press(editor, '/', 191, { ctrlKey: true })).toBe(true);
    expect(editor.text).toBe('-- a');
    expect(reached).not.toHaveBeenCalled();
    editor.readOnly = true;
    expect(press(editor, '/', 191, { ctrlKey: true })).toBe(false);
    expect(editor.text).toBe('-- a');
    await open('a.txt', 'a');
    expect(press(editor, '/', 191, { ctrlKey: true })).toBe(false);
    expect(editor.text).toBe('a');
    expect(reached).toHaveBeenCalledTimes(2);
    window.removeEventListener('keydown', reached);
  });
});

describe('sorting lines', () => {
  it('sorts all of them when the selection stays in one line, and the end of the text stays the end', async () => {
    const { shown: text, said } = await run('lines.sortAscending', 'c|c\n10\n9\na\n');
    expect(text).toBe('9|\n10\na\ncc\n');
    expect(said).toBe(t('lines.sorted', { n: 4 }));
    expect((await run('lines.sortDescending', 'a\nb\n|c|')).shown).toBe('c\nb\na|');
  });

  it('sorts only the lines the selection reaches into, and leaves them selected', async () => {
    const { shown: text, said } = await run('lines.sortAscending', 'z\nc|c\nb\n|a\n');
    expect(text).toBe('z\n|b\ncc|\na\n');
    expect(said).toBe(t('lines.sorted', { n: 2 }));
  });

  it('says so when there is nothing to do', async () => {
    const { shown: text, said } = await run('lines.sortAscending', '|a\nb');
    expect(text).toBe('|a\nb');
    expect(said).toBe(t('lines.alreadySorted'));
  });
});

describe('removing duplicate lines and blanks at line ends', () => {
  it('removes them from all lines, or from the ones selected', async () => {
    expect(await run('lines.removeDuplicates', 'a\nb\na\n|b')).toEqual({
      shown: 'a\nb|',
      said: t('lines.duplicatesRemoved', { n: 2 }),
    });
    expect((await run('lines.removeDuplicates', 'a\n|a\na|\na')).shown).toBe('a\n|a|\na');
    expect((await run('lines.trimEnds', 'a \nb |c \n')).shown).toBe('a\nb |c\n');
    expect((await run('lines.trimEnds', 'a \n|b \nc |\nd ')).shown).toBe('a \n|b\nc|\nd ');
  });

  it('says so when there are none', async () => {
    expect((await run('lines.removeDuplicates', '|a\nb')).said).toBe(t('lines.noDuplicates'));
    expect((await run('lines.trimEnds', '|a\nb')).said).toBe(t('lines.nothingToTrim'));
  });

  it('keeps the line breaks made with two spaces in Markdown, and says how many', async () => {
    const { commands, surfaces, open, said } = setup();
    await open('a.md', 'one  \ntwo \n\nend  \n');
    surfaces.markdownSheetView.setFormatted(false);
    await commands.run('lines.trimEnds');
    expect(surfaces.markdownSheetView.editor.text).toBe('one  \ntwo\n\nend\n');
    expect(said()).toBe(t('lines.trimmedButBreaks', { n: 2, kept: 1 }));
    await commands.run('lines.trimEnds');
    expect(said()).toBe(t('lines.onlyBreaks', { kept: 1 }));
  });
});

describe('inserting numbers', () => {
  /** Opens `text`, selects `ranges` of it, and answers the dialog with as many letters as there are places. */
  async function number(text: string, ranges: Array<[from: number, to: number]>) {
    const page = setup();
    await page.open('a.txt', text);
    const { editor } = page.surfaces.textSheetView;
    editor.view.dispatch({
      selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
    });
    vi.mocked(page.ui.chooseNumbers).mockImplementation(async ({ count }) =>
      Array.from({ length: count }, (_, i) => 'xyz'[i]),
    );
    await page.commands.run('lines.numbers');
    return { ...page, editor };
  }

  it('puts one at each cursor, in place of what is selected, as one step of Undo', async () => {
    const { ui, editor } = await number('ab\ncd\n', [
      [0, 1],
      [4, 4],
    ]);
    expect(ui.chooseNumbers).toHaveBeenLastCalledWith({ count: 2, lineStarts: false });
    expect(editor.text).toBe('xb\ncyd\n');
    expect(editor.view.state.selection.ranges.map(({ from, to }) => [from, to])).toEqual([
      [1, 1],
      [5, 5],
    ]);
    undo(editor.view);
    expect(editor.text).toBe('ab\ncd\n');
  });

  it('puts one before each line selected, but not one of which only the start is reached', async () => {
    const { ui, editor } = await number('ab\n\ncd\nef', [[1, 7]]);
    expect(ui.chooseNumbers).toHaveBeenLastCalledWith({ count: 3, lineStarts: true });
    expect(editor.text).toBe('xab\ny\nzcd\nef');
    expect(shown(editor)).toBe('xa|b\ny\nzcd\n|ef');
  });

  it('needs more than one place, and a text that can be changed', async () => {
    const { ui, editor, state, commands, said } = await number('ab\ncd', [[0, 1]]);
    expect(ui.chooseNumbers).not.toHaveBeenCalled();
    expect(said()).toBe(t('numbers.onePlace'));
    expect(editor.text).toBe('ab\ncd');
    state.setReadOnly(state.activeTab!, true);
    expect(commands.disabledReason('lines.numbers')).toBe(t('menu.source.readOnlyTooltip'));
  });
});

describe('changing the indentation', () => {
  const SPACES = { tabs: false, width: 2 };

  /** Opens `text` and answers the dialog with `choice`. */
  async function change(text: string, choice: IndentationChoice | null, name = 'a.txt') {
    const page = setup();
    await page.open(name, text);
    vi.mocked(page.ui.chooseIndentation).mockResolvedValue(choice);
    await page.commands.run('lines.indentation');
    const view = name.endsWith('.md') ? page.surfaces.markdownSheetView : page.surfaces.textSheetView;
    return { ...page, editor: view.editor };
  }

  it('asks with what the text has, and what can be done with it', async () => {
    const { ui, state, commands } = await change('a\n    b\n    c\n', null);
    expect(ui.chooseIndentation).toHaveBeenLastCalledWith({
      current: { tabs: false, width: 4 },
      kind: 'text',
      readOnly: false,
    });
    state.setReadOnly(state.activeTab!, true);
    await commands.run('lines.indentation');
    expect(ui.chooseIndentation).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true }));
  });

  it('indents by it from now on, and leaves the lines as they are', async () => {
    const { editor, state, said } = await change('a\n    b\n', { indentation: SPACES, convert: false });
    expect(editor.text).toBe('a\n    b\n');
    expect(state.activeTab!.doc.isDirty).toBe(false);
    expect(said()).toBeUndefined();
    selectText(editor, 0);
    press(editor, 'Tab', 9, {});
    expect(editor.text).toBe('  a\n    b\n');
  });

  it('changes the lines too when asked, as one step of Undo, and says how many', async () => {
    const text = 'a\n\tb\n\t\tc\n\n';
    const { editor, said } = await change(text, { indentation: SPACES, convert: true });
    expect(editor.text).toBe('a\n  b\n    c\n\n');
    expect(said()).toBe(t('indentation.changed', { n: '2' }));
    undo(editor.view);
    expect(editor.text).toBe(text);
  });

  it('says so when no line needs it', async () => {
    const { said } = await change('a\n  b\n', { indentation: SPACES, convert: true });
    expect(said()).toBe(t('indentation.unchanged'));
  });

  it('is for a protected text too, but does not change its lines', async () => {
    const { state, commands, editor } = await change('a\n\tb\n', null);
    state.setReadOnly(state.activeTab!, true);
    editor.changeIndentation({ tabs: true, width: 8 }, true);
    expect(editor.text).toBe('a\n\tb\n');
    expect(editor.view.state.tabSize).toBe(8);
    expect(commands.isEnabled('lines.indentation')).toBe(true);
  });

  it('is not for a grid, or a Markdown text shown formatted', async () => {
    const { commands, surfaces, open } = await change('a\n', null, 'a.md');
    surfaces.markdownSheetView.setFormatted(false);
    expect(commands.isEnabled('lines.indentation')).toBe(true);
    surfaces.markdownSheetView.setFormatted(true);
    expect(commands.disabledReason('lines.indentation')).toBe(t('menu.markdown.textViewTooltip'));
    await open('a.csv', 'a,b\n');
    expect(commands.disabledReason('lines.indentation')).toBe(t('lines.onlyTextTooltip'));
  });
});

describe('Edit > Lines', () => {
  it('is one step of Undo, apart from what was typed before it', async () => {
    const { state, commands, surfaces, open } = setup();
    await open('a.txt', 'b\na\nb');
    const { editor } = surfaces.textSheetView;
    selectText(editor, 1);
    editor.replaceSelection('!');
    await commands.run('lines.sortAscending');
    expect(editor.text).toBe('a\nb\nb!');
    undo(editor.view);
    expect(editor.text).toBe('b!\na\nb');
    surfaces.textSheetView.flushCommit();
    await commands.run('lines.removeDuplicates');
    await commands.run('lines.sortAscending');
    surfaces.textSheetView.flushCommit();
    expect(editor.text).toBe('a\nb\nb!');
    state.undo(state.activeTab!);
    expect(editor.text).toBe('b!\na\nb');
  });

  it('has keys in the editor', async () => {
    const { surfaces, open } = setup();
    await open('a.txt', 'a\nb');
    const { editor } = surfaces.textSheetView;
    expect(press(editor, 'ArrowDown', 40, { altKey: true })).toBe(true);
    expect(shown(editor)).toBe('b\n|a');
    press(editor, 'ArrowUp', 38, { altKey: true });
    expect(shown(editor)).toBe('|a\nb');
    press(editor, 'ArrowDown', 40, { altKey: true, shiftKey: true });
    expect(shown(editor)).toBe('a\n|a\nb');
    press(editor, 'K', 75, { ctrlKey: true, shiftKey: true });
    expect(editor.text).toBe('a\nb');
    editor.readOnly = true;
    press(editor, 'ArrowDown', 40, { altKey: true });
    press(editor, 'K', 75, { ctrlKey: true, shiftKey: true });
    expect(editor.text).toBe('a\nb');
  });

  it('gives the text the keyboard, but not on a touch screen', async () => {
    const { commands, surfaces, open } = setup();
    await open('a.txt', 'b\na');
    const { editor } = surfaces.textSheetView;
    editor.field.blur();
    coarse = true;
    await commands.run('lines.sortAscending');
    expect(editor.view.hasFocus).toBe(false);
    coarse = false;
    await commands.run('lines.sortDescending');
    expect(editor.view.hasFocus).toBe(true);
  });

  it('is for a text that can be changed, shown as its lines', async () => {
    const { state, commands, surfaces, open } = setup();
    expect(commands.isEnabled('lines.duplicate')).toBe(false);
    await open('a.csv', 'a,b\n');
    expect(commands.disabledReason('lines.duplicate')).toBe(t('lines.onlyTextTooltip'));
    await open('a.md', 'a\n');
    surfaces.markdownSheetView.setFormatted(true);
    expect(commands.disabledReason('lines.duplicate')).toBe(t('menu.markdown.textViewTooltip'));
    surfaces.markdownSheetView.setFormatted(false);
    expect(commands.isEnabled('lines.duplicate')).toBe(true);
    state.setReadOnly(state.activeTab!, true);
    expect(commands.disabledReason('lines.duplicate')).toBe(t('menu.source.readOnlyTooltip'));
    await commands.run('lines.duplicate');
    expect(surfaces.markdownSheetView.editor.text).toBe('a\n');
  });
});
