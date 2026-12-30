// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * View > Show Invisible Characters: the text sheets' editors mark tabs,
 * full-width spaces, blanks at line ends and characters that show as nothing,
 * and the text stays as it is. What counts as one is in
 * `tests/core/source/invisibles.test.ts`.
 */
import { selectText } from '../../support/text-layout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { decodeTextFile, lineEndingsOnSave, saveTextFile } from '../../../src/core/interchange/text-file';
import type { Dialogs } from '../../../src/ui/dialogs';
import { createSurfaces, type Surfaces } from '../../../src/ui/shell/surfaces';
import { CodeEditor } from '../../../src/ui/source/code-editor';
import type { Toasts } from '../../../src/ui/toasts';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{ matches: false, media: query },
    ...{ addEventListener: () => {}, removeEventListener: () => {} },
  }));
});

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  state.subscribe(() => {
    surfaces.refreshSourceSheetViews();
    surfaces.applySourceSheetDisplay();
  });
  const open = async (name: string, text: string): Promise<void> => {
    const bytes = utf8(text);
    await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  };
  return { state, commands, surfaces, open };
}

/** What the editor marks: each blank by its kind, each other character by the name in its place. */
function marks(editor: CodeEditor): string[] {
  const found = editor.view.contentDOM.querySelectorAll('.blank-mark, .invisible-name');
  return [...found].map((mark) =>
    mark.classList.contains('blank-mark') ? mark.className.replace('blank-mark is-', '') : mark.textContent!,
  );
}

const TEXT = '氏名　\ta b\u200b\nend  \n';
const MARKS = ['fullwidth', 'tab', 'ZWSP', 'trailing', 'trailing'];

const FILES: Array<[name: string, editorOf: (s: Surfaces) => CodeEditor]> = [
  ['a.txt', (s) => s.textSheetView.editor],
  ['a.json', (s) => s.jsonSheetView.editor],
  ['a.yaml', (s) => s.yamlSheetView.editor],
];

describe('Show Invisible Characters', () => {
  it.each(FILES)('marks them in %s, and takes the marks away again', async (name, editorOf) => {
    const { state, commands, surfaces, open } = setup();
    await open(name, TEXT);
    const editor = editorOf(surfaces);
    expect(marks(editor)).toEqual([]);
    await commands.run('view.invisibles');
    expect(marks(editor)).toEqual(MARKS);
    expect(editor.text).toBe(TEXT);
    selectText(editor, 0, 8);
    expect(editor.selectedText).toBe(TEXT.slice(0, 8));
    expect(state.activeTab!.doc.isDirty).toBe(false);
    await commands.run('view.invisibles');
    expect(marks(editor)).toEqual([]);
  });

  it('follows the text as it is edited, and holds for a file opened later', async () => {
    const { commands, surfaces, open } = setup();
    await open('a.txt', 'one');
    const { editor } = surfaces.textSheetView;
    await commands.run('view.invisibles');
    selectText(editor, 3);
    editor.replaceSelection(' ');
    expect(marks(editor)).toEqual(['trailing']);
    editor.replaceSelection('two');
    expect(marks(editor)).toEqual([]);
    await open('b.txt', '\tx');
    expect(marks(editor)).toEqual(['tab']);
  });

  it('is for text: the Markdown text, but not its formatted view, and no sheet with cells', async () => {
    const { commands, surfaces, open } = setup();
    expect(commands.isEnabled('view.invisibles')).toBe(false);
    await open('a.csv', 'a,b\n');
    expect(commands.isEnabled('view.invisibles')).toBe(false);
    expect(commands.disabledReason('view.invisibles')).toBe(t('invisibles.onlyTextTooltip'));

    await open('a.md', 'one  \ntwo\n');
    const view = surfaces.markdownSheetView;
    view.setFormatted(true);
    expect(commands.disabledReason('view.invisibles')).toBe(t('menu.markdown.textViewTooltip'));
    view.setFormatted(false);
    expect(commands.disabledReason('view.invisibles')).toBeNull();
    await commands.run('view.invisibles');
    expect(marks(view.editor)).toEqual(['trailing', 'trailing']);
  });
});

/** The column beside the line numbers: how each line ends, the odd ones marked `*`. */
function endings(editor: CodeEditor): string {
  return [...editor.view.dom.querySelectorAll('.cm-line-endings .line-ending')]
    .slice(1) // The first keeps the column as wide as its widest text.
    .map((mark) => `${mark.textContent}${mark.classList.contains('is-odd') ? '*' : ''}`)
    .join(' ');
}

describe('how each line ends, in a file where they differ', () => {
  const MIXED = 'a\r\nb\nc\r\nd\re';

  it('is shown beside the line numbers with the invisible characters, and in no other file', async () => {
    const { commands, surfaces, open } = setup();
    await open('a.txt', MIXED);
    const { editor } = surfaces.textSheetView;
    expect(endings(editor)).toBe('');
    await commands.run('view.invisibles');
    expect(endings(editor)).toBe('CRLF LF* CRLF CR*');
    await open('b.txt', 'a\r\nb\r\n');
    expect(editor.view.dom.querySelector('.cm-line-endings')).toBeNull();
  });

  it('follows an edit at once, as a save will write it', async () => {
    const { state, commands, surfaces, open } = setup();
    await open('a.txt', MIXED);
    const { editor } = surfaces.textSheetView;
    await commands.run('view.invisibles');
    selectText(editor, 3);
    editor.replaceSelection('\nnew');
    expect(editor.text).toBe('a\nb\nnew\nc\nd\ne');
    expect(endings(editor)).toBe('CRLF LF* LF* CRLF CR*');

    surfaces.textSheetView.flushCommit();
    const file = state.activeTab!.textFile!;
    expect(endings(editor)).toBe('CRLF LF* LF* CRLF CR*');
    expect(new TextDecoder().decode(saveTextFile(editor.text, file).encode())).toBe('a\r\nb\nnew\nc\r\nd\re');
  });

  it('agrees with the save after any edit, before it is worked out again', () => {
    let seed = 7;
    const random = (below: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return Math.floor((seed / 2 ** 31) * below);
    };
    const editor = new CodeEditor({ id: 'text', label: 'Text', indentation: { tabs: true, width: 4 } });
    document.body.append(editor.field);
    for (let run = 0; run < 150; run += 1) {
      const raw = Array.from({ length: 12 }, (_, i) => `line ${i}${['\r\n', '\n', '\r'][random(3)]}`).join(
        '',
      );
      const { text, format } = decodeTextFile(utf8(raw), 'text');
      editor.open(text, null);
      editor.setLineEndings(format);
      // One stretch of the text, replaced by words that are nowhere else in it.
      const from = random(text.length + 1);
      const to = Math.min(text.length, from + [0, 0, random(4), random(30)][random(4)]);
      const insert = ['', 'x', '\n', 'x\ny', 'x\ny\nz\n'][random(5)];
      editor.view.dispatch({ changes: { from, to, insert } });
      const shown = endings(editor).replaceAll('*', '').toLowerCase();
      expect(shown, JSON.stringify([raw, from, to, insert])).toBe(
        lineEndingsOnSave(editor.text, format).join(' '),
      );
    }
    editor.view.destroy();
  });

  it('follows several edits made at once', () => {
    const editor = new CodeEditor({ id: 'text', label: 'Text', indentation: { tabs: true, width: 4 } });
    document.body.append(editor.field);
    const { text, format } = decodeTextFile(utf8('one\r\ntwo\nthree\rfour\r\nfive'), 'text');
    editor.open(text, null);
    editor.setLineEndings(format);
    editor.view.dispatch({
      changes: [
        { from: 1, insert: '\n' },
        { from: 2, insert: '\n' },
        { from: 8, to: 14 },
      ],
    });
    expect(editor.text).toBe('o\nn\ne\ntwo\nfour\nfive');
    expect(endings(editor)).toBe('CRLF CRLF CRLF LF* CRLF');
    expect(lineEndingsOnSave(editor.text, format)).toEqual(['crlf', 'crlf', 'crlf', 'lf', 'crlf']);
    editor.view.destroy();
  });
});
