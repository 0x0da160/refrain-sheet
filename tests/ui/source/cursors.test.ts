// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Several cursors in the code editor (`src/ui/source/cursors.ts`): how Edit >
 * Select and its keys add them, and that typing, Tab, Enter, the clipboard,
 * Edit > Lines and Data > Clean Up Values work at each of them. Which
 * characters count as the same is in `tests/core/source/occurrences.test.ts`.
 */
import '../../support/text-layout';
import { EditorSelection } from '@codemirror/state';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddCursors } from '../../../src/app/ports/source-port';
import { YAML_COMMENTS } from '../../../src/core/source/comments';
import { MAX_CURSORS } from '../../../src/core/source/occurrences';
import { CodeEditor } from '../../../src/ui/source/code-editor';

let editor: CodeEditor;

beforeEach(() => {
  localStorage.clear();
  editor = new CodeEditor({ id: 'text', label: 'Text', indentation: { tabs: false, width: 2 } });
  document.body.replaceChildren(editor.field);
});

afterEach(() => editor.view.destroy());

/** Shows `marked`, with a cursor at each `|`, or what stands between `[` and `]` selected; the last one is the main one. */
function show(marked: string): void {
  const ranges = [];
  let text = '';
  let from = 0;
  for (const char of marked) {
    if (char === '[') from = text.length;
    else if (char === ']') ranges.push(EditorSelection.range(from, text.length));
    else if (char === '|') ranges.push(EditorSelection.cursor(text.length));
    else text += char;
  }
  editor.open(text, null);
  editor.view.dispatch({ selection: EditorSelection.create(ranges, ranges.length - 1) });
}

/** The text on show, marked the same way. */
function shown(): string {
  const { text, view } = editor;
  let out = '';
  let at = 0;
  for (const { from, to, empty } of view.state.selection.ranges) {
    out += text.slice(at, from) + (empty ? '|' : `[${text.slice(from, to)}]`);
    at = to;
  }
  return out + text.slice(at);
}

function added(marked: string, add: AddCursors): [shown: string, result: string] {
  show(marked);
  const result = editor.addCursors(add);
  return [shown(), result];
}

function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  editor.view.contentDOM.dispatchEvent(event);
  return event;
}

describe('selecting the same characters', () => {
  it('starts with the word at the cursor, then adds the next one, and goes on from the start', () => {
    show('id a\ni|d b\nid c');
    const steps = [0, 1, 2, 3].map(() => [editor.addCursors('nextSame'), shown()]);
    expect(steps).toEqual([
      ['added', 'id a\n[id] b\nid c'],
      ['added', 'id a\n[id] b\n[id] c'],
      ['added', '[id] a\n[id] b\n[id] c'],
      ['none', '[id] a\n[id] b\n[id] c'],
    ]);
  });

  it('makes the one just added the main one, where the input of Japanese goes', () => {
    show('id| id');
    editor.addCursors('nextSame');
    editor.addCursors('nextSame');
    expect(editor.caretOffset).toBe(5);
    expect(editor.caret()).toMatchObject({ line: 1, col: 6, cursors: 2 });
  });

  it('selects all of them at once, from a word or a selection, and stays where it was', () => {
    expect(added('id, id2, i|d, id', 'allSame')).toEqual(['[id], id2, [id], [id]', 'added']);
    expect(editor.view.state.selection.mainIndex).toBe(1);
    expect(added('売上と[売上]高', 'allSame')).toEqual(['[売上]と[売上]高', 'added']);
    expect(added('one| two', 'allSame')).toEqual(['[one] two', 'none']);
  });

  it('needs a word', () => {
    expect(added('a  |  b', 'nextSame')).toEqual(['a  |  b', 'noWord']);
    expect(added('a  |  b', 'allSame')).toEqual(['a  |  b', 'noWord']);
  });

  it('refuses more than the most a text can have, and changes nothing', () => {
    show(`[x]${' x'.repeat(MAX_CURSORS)}`);
    expect(editor.addCursors('allSame')).toBe('tooMany');
    expect(editor.view.state.selection.ranges).toHaveLength(1);
    show(`[x]${' x'.repeat(MAX_CURSORS - 1)}`);
    expect(editor.addCursors('allSame')).toBe('added');
    expect(editor.view.state.selection.ranges).toHaveLength(MAX_CURSORS);
  });
});

describe('cursors in other lines', () => {
  it('go to the end of each line selected', () => {
    expect(added('[a\nbcd\n\ne]f\ng', 'lineEnds')).toEqual(['a|\nbcd|\n|\nef|\ng', 'added']);
    // Of the last line only the start is reached.
    expect(added('[a\nb\n]c', 'lineEnds')).toEqual(['a|\nb|\nc', 'added']);
    expect(added('a[b]c\nd', 'lineEnds')).toEqual(['a[b]c\nd', 'none']);
  });

  it('are taken back to one by Escape, which then lets Tab leave the editor as before', () => {
    show('a|\nb|');
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(shown()).toBe('a\nb|');
    expect(press('Tab').defaultPrevented).toBe(true);
    expect(shown()).toBe('a\nb  |');
    expect(press('Escape').defaultPrevented).toBe(false);
    expect(press('Tab').defaultPrevented).toBe(false);
  });
});

describe('a rectangle', () => {
  it('selects the same columns of each line that reaches it', () => {
    expect(added('a[bc\nabcd\n\na\nabc]d', 'rectangle')).toEqual(['a[bc]\na[bc]d\n\na|\na[bc]d', 'added']);
  });

  it('goes by columns, of which a full-width character has two', () => {
    expect(added('ab[cd x\n東京 x\n東京都 x\nabcdef] x', 'rectangle')).toEqual([
      'ab[cd x]\n東[京 x]\n東[京都] x\nab[cdef] x',
      'added',
    ]);
  });

  it('is a cursor in each line when it has no width, at the end of a shorter one', () => {
    expect(added('ab[c\n\nabcd\nab]c', 'rectangle')).toEqual(['ab|c\n|\nab|cd\nab|c', 'added']);
    // Whole lines, of the last of which only the start is reached.
    expect(added('[ab\ncd\n]ef', 'rectangle')).toEqual(['|ab\n|cd\nef', 'added']);
  });

  it('keeps the main cursor where the selection ended', () => {
    show('a[bc\nabcd\nab]c');
    const { main } = editor.view.state.selection;
    editor.view.dispatch({ selection: { anchor: main.head, head: main.anchor } });
    editor.addCursors('rectangle');
    expect(shown()).toBe('a[b]c\na[b]cd\na[b]c');
    expect(editor.caret()).toMatchObject({ line: 1, col: 2, cursors: 3 });
  });

  it('needs two lines, and no more than a text can have cursors', () => {
    expect(added('a[b]c', 'rectangle')).toEqual(['a[b]c', 'none']);
    expect(added('[ab\n]c', 'rectangle')).toEqual(['[ab\n]c', 'none']);
    show(`[${'a\n'.repeat(MAX_CURSORS)}a]`);
    expect(editor.addCursors('rectangle')).toBe('tooMany');
  });
});

describe('at each cursor', () => {
  it('Tab types an indent, and Enter keeps the indentation of its own line', () => {
    show('a|\n  b|');
    press('Tab');
    expect(shown()).toBe('a  |\n  b  |');
    show('a|\n  b|');
    press('Enter');
    expect(shown()).toBe('a\n|\n  b\n  |');
  });

  it('Shift+Tab outdents its line', () => {
    show('  a|\nb|\n    c|');
    press('Tab', { shiftKey: true });
    expect(shown()).toBe('a|\nb|\n  c|');
  });

  it('indents and outdents a line once, however many cursors it has', () => {
    show('  a|b|\n  [c\nd]\n  e[f\ng]');
    press('Tab');
    expect(shown()).toBe('    a|b|\n    [c\n  d]\n    e[f\n  g]');
    press('Tab', { shiftKey: true });
    expect(shown()).toBe('  a|b|\n  [c\nd]\n  e[f\ng]');
    press('Tab', { shiftKey: true });
    expect(shown()).toBe('a|b|\n[c\nd]\ne[f\ng]');
  });

  it('Backspace takes back an indent step, or what else is before it', () => {
    show('|a\n  a\n    |b\n   |c\nか\u3099|\n|d\n[ef]g');
    press('Backspace', { keyCode: 8 });
    expect(shown()).toBe('|a\n  a\n  |b\n  |c\nか|d\n|g');
  });

  it('Cut, Copy and Paste of the menus take and give one line each', () => {
    show('[a] = [b];');
    expect(editor.selectedText).toBe('a\nb');
    editor.replaceSelection('x\ny');
    expect(shown()).toBe('x| = y|;');
    show('[a] = [b];');
    editor.replaceSelection('z');
    expect(shown()).toBe('z| = z|;');
    show('[a]|b');
    expect(editor.selectedText).toBe('a');
  });

  it('Toggle Comment takes its line once, and lines that follow each other together', () => {
    editor.comments = YAML_COMMENTS;
    show('a|b|\nc|\nd\n# e|');
    editor.editLines('toggleComment', false);
    expect(editor.text).toBe('# ab\n# c\nd\ne');
  });

  it('Sort takes the lines from the first cursor to the last one', () => {
    show('d\nc|\nb|\na');
    expect(editor.editLines('sortAscending', false).lines).toBe(2);
    expect(editor.text).toBe('d\nb\nc\na');
  });

  it('Clean Up Values takes what is selected there, and says in which lines it is', () => {
    show('[ab] ab\nx\n[cd\ne]f');
    const { lines, selected, lineNumber } = editor.partsToConvert();
    expect([selected, lines, lines.map((_, i) => lineNumber(i))]).toEqual([
      true,
      ['ab', 'cd', 'e'],
      [1, 3, 4],
    ]);
    expect(editor.convertParts((part) => part.toUpperCase())).toBe(3);
    expect(shown()).toBe('[AB] ab\nx\n[CD\nE]f');
  });
});

describe('a protected text', () => {
  it('can be selected at several places, to copy from, and not changed', () => {
    show('id| id');
    editor.readOnly = true;
    editor.addCursors('allSame');
    expect(shown()).toBe('[id] [id]');
    expect(editor.selectedText).toBe('id\nid');
    press('Enter');
    expect(editor.text).toBe('id id');
  });
});
