// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The editor of the Markdown, JSON, YAML and text worksheets (`CodeEditor`) as the page
 * sees it: its text, caret and selection, the keys it takes, a protected text,
 * its undo, the colours of code and data, the marks of Find, the pair of a
 * bracket, and the syntax error.
 */
import '../../support/text-layout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodeEditor, codeEditorAt } from '../../../src/ui/source/code-editor';
import { readerOf } from '../../../src/ui/source/line-reader';

let editor: CodeEditor;
/** How often the page was told that somebody changed the text. */
let changes = 0;

beforeEach(() => {
  editor = new CodeEditor({ id: 'text', label: 'Text', indentation: { tabs: true, width: 4 } });
  document.body.replaceChildren(editor.field);
  changes = 0;
  editor.field.addEventListener('input', () => (changes += 1));
});

afterEach(() => editor.view.destroy());

function select(anchor: number, head = anchor): void {
  editor.view.dispatch({ selection: { anchor, head } });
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

function elements(selector: string): Element[] {
  return [...editor.view.contentDOM.querySelectorAll(selector)];
}

/** The coloured runs of the lines drawn, as `[class, text]`. */
function colours(): Array<[string, string | null]> {
  return elements('[class^="syn-"]').map((each) => [each.className, each.textContent]);
}

describe('CodeEditor and the page around it', () => {
  it('is one element that holds the keyboard, with its text in a shadow root', () => {
    expect(editor.field.id).toBe('text');
    expect(editor.field.shadowRoot!.contains(editor.view.dom)).toBe(true);
    expect(editor.view.contentDOM.getAttribute('aria-label')).toBe('Text');

    editor.field.focus();
    expect(document.activeElement).toBe(editor.field);
    expect(codeEditorAt(document.activeElement)).toBe(editor);
    expect(codeEditorAt(document.body)).toBeNull();

    // As a dialog does before it opens.
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    expect(codeEditorAt(null)).toBeNull();
  });

  it('tells of a change somebody made, and of none that came from elsewhere', () => {
    editor.open('one', null);
    editor.replaceText('two');
    expect(changes).toBe(0);
    editor.replaceSelection('x');
    expect(changes).toBe(1);
  });

  it('keeps the event of the browser itself inside: the text does not have the change yet', () => {
    editor.view.contentDOM.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    expect(changes).toBe(0);
  });

  it('tells where the caret is, and how long the text is', () => {
    const caret = vi.fn();
    editor.onCaretChange = caret;
    editor.open('one\ntwo', null);
    expect(caret).toHaveBeenLastCalledWith({ line: 1, col: 1, lines: 2, chars: 7, cursors: 1 });
    select(5);
    expect(caret).toHaveBeenLastCalledWith({ line: 2, col: 2, lines: 2, chars: 7, cursors: 1 });
    // A selection has its caret at the end that moves.
    select(1, 6);
    expect(caret).toHaveBeenLastCalledWith({ line: 2, col: 3, lines: 2, chars: 7, cursors: 1 });
    select(6, 1);
    expect(caret).toHaveBeenLastCalledWith({ line: 1, col: 2, lines: 2, chars: 7, cursors: 1 });
  });

  it('leaves a file dropped on it to the page, which opens it', () => {
    editor.open('one', null);
    const drop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [new File(['x'], 'a.csv')], getData: () => '' },
    });
    editor.view.contentDOM.dispatchEvent(drop);
    expect(editor.text).toBe('one');
  });
});

describe('CodeEditor shows a text', () => {
  it('gives it back as it was opened, with \\n between its lines', () => {
    editor.open('a\n\n\tb \n', null);
    expect(editor.text).toBe('a\n\n\tb \n');
    editor.replaceSelection('1\r\n2\r3');
    expect(editor.text).toBe('1\n2\n3a\n\n\tb \n');
  });

  it('starts another worksheet at its first character, with nothing to undo', () => {
    editor.open('first', null);
    select(3);
    editor.replaceSelection('!');
    editor.open('second', null);
    expect(editor.findSelection).toEqual({ start: 0, end: 0 });
    press('z', { ctrlKey: true });
    expect(editor.text).toBe('second');
  });

  it('keeps the caret by its text when the same worksheet changed elsewhere', () => {
    editor.open('one two three', null);
    select(8);
    editor.replaceText('zero one two three');
    expect(editor.text).toBe('zero one two three');
    expect(editor.findSelection).toEqual({ start: 13, end: 13 });
    // What was typed before belongs to a text that is gone.
    press('z', { ctrlKey: true });
    expect(editor.text).toBe('zero one two three');
  });

  it('takes a text that begins or ends as the one before it did', () => {
    for (const [before, after] of [
      ['aa', 'aaa'],
      ['aaa', 'aa'],
      ['abc', ''],
      ['', 'abc'],
      ['abab', 'ab'],
      ['same', 'same'],
    ]) {
      editor.open(before, null);
      editor.replaceText(after);
      expect(editor.text).toBe(after);
    }
  });

  it('wraps long lines, or lets them run on', () => {
    expect(editor.view.lineWrapping).toBe(true);
    editor.setWrap(false);
    expect(editor.view.contentDOM.classList.contains('cm-lineWrapping')).toBe(false);
    editor.open('another', null);
    expect(editor.view.contentDOM.classList.contains('cm-lineWrapping')).toBe(false);
    editor.setWrap(true);
    expect(editor.view.contentDOM.classList.contains('cm-lineWrapping')).toBe(true);
  });
});

describe('CodeEditor takes keys', () => {
  it('indents and outdents whole lines, with the selection on them', () => {
    editor.open('zero\none\ntwo\nthree', null);
    select(6, 10);
    press('Tab');
    expect(editor.text).toBe('zero\n\tone\n\ttwo\nthree');
    press('Tab', { shiftKey: true });
    expect(editor.text).toBe('zero\none\ntwo\nthree');
    expect(editor.view.state.sliceDoc(editor.findSelection.start, editor.findSelection.end)).toContain('t');
    // A line without an indent stays, and Tab stays in the editor.
    expect(press('Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(editor.text).toBe('zero\none\ntwo\nthree');
  });

  it('keeps the indentation of the line on Enter, not on Shift+Enter', () => {
    editor.open('\t- a', null);
    select(4);
    press('Enter');
    expect(editor.text).toBe('\t- a\n\t');
    editor.open('\t- a', null);
    select(4);
    press('Enter', { shiftKey: true });
    expect(editor.text).toBe('\t- a\n');
  });

  it('undoes and redoes what was typed', () => {
    editor.open('a', null);
    select(1);
    editor.replaceSelection('b');
    press('z', { ctrlKey: true });
    expect(editor.text).toBe('a');
    press('y', { ctrlKey: true });
    expect(editor.text).toBe('ab');
    press('z', { ctrlKey: true });
    press('Z', { ctrlKey: true, shiftKey: true, keyCode: 90 } as KeyboardEventInit);
    expect(editor.text).toBe('ab');
  });

  it("leaves the app's own keys alone", () => {
    editor.open('a', null);
    for (const key of ['f', 'h', 's', 'd', 'b', 'k', 'o']) {
      expect(press(key, { ctrlKey: true }).defaultPrevented).toBe(false);
    }
    expect(editor.text).toBe('a');
  });

  it('copies and cuts nothing when nothing is selected', () => {
    editor.open('one\ntwo', null);
    const setData = vi.fn();
    for (const type of ['copy', 'cut']) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { setData, clearData: vi.fn() } });
      editor.view.contentDOM.dispatchEvent(event);
    }
    expect(setData).not.toHaveBeenCalled();
    expect(editor.text).toBe('one\ntwo');
  });
});

describe('CodeEditor indents as its text does', () => {
  beforeEach(() => localStorage.clear());

  it('by the step the lines of the text have, or by its own when they do not tell', () => {
    editor.open('a {\n  b\n}\n', null);
    expect(editor.indentation).toEqual({ tabs: false, width: 2 });
    select(editor.text.length);
    press('Tab');
    expect(editor.text).toBe('a {\n  b\n}\n  ');
    press('Tab', { shiftKey: true });
    expect(editor.text).toBe('a {\n  b\n}\n');

    editor.open('a:\n    b\n        c', null);
    select('a:\n    b\n        '.length);
    press('Backspace', { keyCode: 8 });
    expect(editor.text).toBe('a:\n    b\n    c');

    editor.open('plain\n', null);
    expect(editor.indentation).toEqual({ tabs: true, width: 4 });
  });

  it('indents a new line of JSON by it', () => {
    editor.open('{\n    "a": 1\n}', 'json');
    select(1);
    press('Enter');
    expect(editor.text).toBe('{\n    \n    "a": 1\n}');
  });

  it('never by tabs in YAML, which allows none', () => {
    editor.open('a: |\n\tx\n\ty\n', 'yaml');
    expect(editor.indentation.tabs).toBe(true); // what this editor falls back to
    const yaml = new CodeEditor({ id: 'yaml', label: 'YAML', indentation: { tabs: false, width: 2 } });
    yaml.open('a: |\n\tx\n\ty\n', 'yaml');
    expect(yaml.indentation).toEqual({ tabs: false, width: 2 });
    yaml.view.destroy();
  });

  it('keeps what was chosen for a worksheet when it is shown again', () => {
    const [one, other] = [{}, {}];
    editor.open('a\n  b\n', null, one);
    expect(editor.changeIndentation({ tabs: false, width: 3 }, false)).toBe(0);
    editor.open('a\n    b\n', null, other);
    expect(editor.indentation).toEqual({ tabs: false, width: 4 });
    editor.open('a\n  b\n', null, one);
    expect(editor.indentation).toEqual({ tabs: false, width: 3 });
  });

  it('shows tabs in the width chosen, in every text', () => {
    editor.open('\ta\n', null, {});
    expect(editor.view.state.tabSize).toBe(4);
    editor.changeIndentation({ tabs: true, width: 8 }, false);
    expect(editor.view.state.tabSize).toBe(8);
    editor.open('\tb\n', null, {});
    expect(editor.view.state.tabSize).toBe(8);
    expect(editor.indentation).toEqual({ tabs: true, width: 8 });
  });
});

describe('CodeEditor with a protected text', () => {
  beforeEach(() => {
    editor.open('one\ntwo', null);
    editor.readOnly = true;
  });

  it('takes the keyboard and moves the caret, and no key changes the text', () => {
    expect(editor.view.contentDOM.getAttribute('contenteditable')).toBe('false');
    expect(editor.view.contentDOM.tabIndex).toBe(0);
    select(1);
    for (const key of ['Enter', 'Backspace', 'Delete']) {
      press(key);
    }
    expect(press('Tab').defaultPrevented).toBe(false);
    press('z', { ctrlKey: true });
    expect(editor.text).toBe('one\ntwo');
    expect(changes).toBe(0);
    press('End', { ctrlKey: true });
    expect(editor.findSelection).toEqual({ start: 7, end: 7 });
  });

  it('stays protected when another worksheet is opened, until told otherwise', () => {
    editor.open('three', null);
    expect(editor.view.state.readOnly).toBe(true);
    editor.readOnly = false;
    press('Tab');
    expect(editor.text).toBe('\tthree');
  });
});

describe('CodeEditor colours code', () => {
  it('colours the words of the language, and none without one', () => {
    editor.open("select 'a' -- b", 'sql');
    expect(colours()).toEqual([
      ['syn-key', 'select'],
      ['syn-string', "'a'"],
      ['syn-comment', '-- b'],
    ]);
    editor.setLanguage(null);
    expect(colours()).toEqual([]);
  });

  it('reads on below a change that opens or closes a comment', () => {
    editor.open('select 1\nselect 2', 'sql');
    editor.replaceSelection('/* ');
    expect(colours()).toEqual([
      ['syn-comment', '/* select 1'],
      ['syn-comment', 'select 2'],
    ]);
    select(11);
    editor.replaceSelection(' */');
    expect(colours()).toEqual([
      ['syn-comment', '/* select 1 */'],
      ['syn-key', 'select'],
      ['syn-number', '2'],
    ]);
  });

  it('knows a line far down by what the lines above it leave open', () => {
    const lines = Array.from({ length: 3_000 }, (_, n) => `line ${n}`);
    editor.open(`note: |\n  ${lines.join('\n  ')}\nlast: 1`, 'yaml');
    expect(colours().slice(0, 3)).toEqual([
      ['syn-key', 'note'],
      ['syn-punct', ':'],
      ['syn-punct', '|'],
    ]);
    // `line 0` and the ones after it are the note's text, down to the end.
    expect(readerOf(editor.view).tokens(3_001)).toMatchObject([{ kind: 'string' }]);
    expect(
      readerOf(editor.view)
        .tokens(3_002)
        .map(({ kind }) => kind),
    ).toEqual(['key', 'punct', 'number']);
  });

  it('starts a little above a line that is very far down', () => {
    editor.open(`/*\n${'select 1\n'.repeat(40_000)}`, 'sql');
    const reader = readerOf(editor.view);
    expect(reader.tokens(10_000)).toMatchObject([{ kind: 'comment' }]);
    // As if nothing were open there: the comment opened in the first line is not known.
    expect(reader.tokens(39_000).map(({ kind }) => kind)).toEqual(['keyword', 'number']);
    expect(reader.first).toBe(38_500);
    expect(reader.tokens(10_000)).toMatchObject([{ kind: 'comment' }]);
    // A change above where it started counts too.
    reader.tokens(39_000);
    editor.view.dispatch({ changes: { from: 2, insert: ' */' } });
    expect(reader.first).toBe(1);
    expect(reader.tokens(10_000).map(({ kind }) => kind)).toEqual(['keyword', 'number']);
  });

  it('leaves a line of more than 256 K characters plain', () => {
    const comment = `-- ${'x'.repeat(256 * 1024 - 3)}`;
    editor.open(comment, 'sql');
    expect(readerOf(editor.view).tokens(1)).toHaveLength(1);
    editor.open(`${comment}x`, 'sql');
    expect(readerOf(editor.view).tokens(1)).toEqual([]);
    expect(colours()).toEqual([]);
  });
});

describe('CodeEditor with a JSON or YAML text', () => {
  const brackets = (): Array<string | null> => elements('.code-bracket').map((each) => each.textContent);
  const problems = (): Array<string | null> => elements('.code-problem').map((each) => each.textContent);
  const problemLines = (): Array<string | null> =>
    [...editor.view.dom.querySelectorAll('.cm-gutterElement.has-problem')].map((each) => each.textContent);

  it('indents a new line by the structure around it', () => {
    editor.open('{}', 'json');
    select(1);
    press('Enter');
    expect(editor.text).toBe('{\n\t\n}');
    expect(editor.caretOffset).toBe(3);

    editor.open('list:', 'yaml');
    select(5);
    press('Enter');
    expect(editor.text).toBe('list:\n\t');

    // Nothing of the kind in another text.
    editor.open('{}', 'sql');
    select(1);
    press('Enter');
    expect(editor.text).toBe('{\n}');
  });

  it('marks the bracket beside the caret and its partner, and moves the marks with the caret', () => {
    editor.open('{"a": [1, "]"]}', 'json');
    expect(brackets()).toEqual(['{', '}']);
    select(6);
    expect(brackets()).toEqual(['[', ']']);
    // After the closing one; the bracket inside the string is text.
    select(14);
    expect(brackets()).toEqual(['{', '}']);
    select(3);
    expect(brackets()).toEqual([]);
  });

  it('marks no bracket without a partner, and none in a text that is not data', () => {
    editor.open('[1', 'json');
    expect(brackets()).toEqual([]);
    editor.open('[1]', 'yaml');
    expect(brackets()).toEqual(['[', ']']);
    editor.setLanguage('sql');
    expect(brackets()).toEqual([]);
  });

  it('marks the syntax error and its line number until there is none', () => {
    editor.open('{\n  "a": nope\n}', 'json');
    editor.setProblem(9);
    expect(problems()).toEqual(['nope']);
    expect(problemLines()).toEqual(['2']);
    editor.setProblem(null);
    expect(problems()).toEqual([]);
    expect(problemLines()).toEqual([]);
  });

  it('marks the last character of the line for an error at its end, and nothing in an empty text', () => {
    editor.open('[1,', 'json');
    editor.setProblem(3);
    expect(problems()).toEqual([',']);
    editor.open('', 'json');
    editor.setProblem(0);
    expect(problems()).toEqual([]);
    expect(problemLines()).toEqual(['1']);
  });

  it('keeps the error on its text while it is typed above, and within a text that got shorter', () => {
    editor.open('{\n  "a": nope\n}', 'json');
    editor.setProblem(9);
    editor.replaceSelection('\n\n');
    expect(problems()).toEqual(['nope']);
    expect(problemLines()).toEqual(['4']);
    editor.replaceText('{');
    expect(problemLines()).toEqual(['1']);
  });

  it('goes to a place with the keyboard, or points to its line without', () => {
    editor.open('{\n  "a": 1\n}', 'json');
    editor.pointTo(4);
    expect(editor.caretOffset).toBe(4);
    expect(document.activeElement).toBe(document.body);
    expect(editor.field.classList.contains('is-pointed')).toBe(true);

    editor.goTo(4, 7);
    expect(document.activeElement).toBe(editor.field);
    expect(editor.field.classList.contains('is-pointed')).toBe(false);
    expect(editor.selectedText).toBe('"a"');
  });

  it('tells where the caret is when it moves, and when another text is opened', () => {
    const offsets: number[] = [];
    editor.onCaretOffset = (offset) => offsets.push(offset);
    editor.open('[1]', 'json');
    select(2);
    editor.replaceSelection('0');
    expect(offsets).toEqual([0, 2, 3]);
  });
});

describe('CodeEditor marks what Find found', () => {
  const found = (): Array<[string | null, boolean]> =>
    elements('mark.find-hit').map((mark) => [mark.textContent, mark.classList.contains('find-hit-current')]);

  it('marks the matches, the current one apart, until the text changes', () => {
    editor.open('cat dog cat', null);
    editor.setMatches(
      [
        { start: 0, end: 3 },
        { start: 8, end: 11 },
      ],
      1,
    );
    expect(found()).toEqual([
      ['cat', false],
      ['cat', true],
    ]);
    editor.replaceSelection('x');
    expect(found()).toEqual([]);
  });

  it('marks nothing for an empty match, or one past the end of the text', () => {
    editor.open('cat', null);
    editor.setMatches(
      [
        { start: 1, end: 1 },
        { start: 2, end: 9 },
      ],
      -1,
    );
    expect(found()).toEqual([]);
  });

  it('selects the match it brings into view', () => {
    editor.open('cat dog', null);
    editor.revealMatch(4, 7);
    expect(editor.findSelection).toEqual({ start: 4, end: 7 });
    expect(editor.selectedText).toBe('dog');
  });
});
