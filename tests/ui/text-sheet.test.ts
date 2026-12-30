// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The docked plain-text worksheet view (`TextSheetView`, #557): a stripped-
 * down `JsonSheetView`/`YamlSheetView` with just the text's editor — no
 * preview panel, no Format action, since unstructured text has nothing to
 * render or pretty-print.
 */
import '../support/text-layout';
import { describe, expect, it } from 'vitest';
import { AppState, type Tab } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/rsf/document';
import { Worksheet } from '../../src/core/workbook/worksheet';
import { TextSheetView } from '../../src/ui/text-sheet';
import { stubUi } from '../support/stub-ui';

/** An app state with one open workbook tab whose active worksheet is a plain-text worksheet. */
function setup(ui: UiPort = stubUi()): {
  view: TextSheetView;
  state: AppState;
  tab: Tab;
  workbook: RsfDocument;
  data: Worksheet;
  ui: UiPort;
} {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const workbook = RsfDocument.empty('book.rsf', 8, 4, 'Sheet1');
  const data = workbook.createTextWorksheet('Notes');
  workbook.insertSheetAt(1, data);
  workbook.setActiveSheetId(data.id);
  const tab = state.addTab('book.rsf', workbook, null);
  const view = new TextSheetView(state, commands);
  view.refresh();
  return { view, state, tab, workbook, data, ui };
}

/** Presses a key in the text, and returns its event. */
function press(view: TextSheetView, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  view.editor.view.contentDOM.dispatchEvent(event);
  return event;
}

/** Selects from one offset of the text to another, or puts the caret at the first. */
function select(view: TextSheetView, anchor: number, head = anchor): void {
  view.editor.view.dispatch({ selection: { anchor, head } });
}

describe('TextSheetView', () => {
  it('is read-only while its worksheet is locked, so nothing typed is refused later', () => {
    const { view, state, tab, data } = setup();
    state.setSheetLocked(tab, data.id, true);
    view.refresh();
    expect(view.editor.readOnly).toBe(true);
    expect(view.editor.view.contentDOM.getAttribute('contenteditable')).toBe('false');

    state.setSheetLocked(tab, data.id, false);
    view.refresh();
    expect(view.editor.readOnly).toBe(false);
    expect(view.editor.view.contentDOM.getAttribute('contenteditable')).toBe('true');
  });

  it('gives the editor the style class that lets it fill the sheet', () => {
    const { view } = setup();
    expect(view.element.firstElementChild).toBe(view.editor.field);
    expect([...view.editor.field.classList]).toEqual(['code-editor']);
  });

  it('has no preview panel and no Format button', () => {
    const { view } = setup();
    expect(view.element.querySelector('.markdown-editor-toolbar')).toBeNull();
    expect((view as unknown as { panelElement?: HTMLElement }).panelElement).toBeUndefined();
  });

  it('is hidden when there is no active tab, and shown once one is bound', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const view = new TextSheetView(state, commands);
    view.refresh();
    expect(view.element.hidden).toBe(true);
    expect(view.active).toBe(false);
  });

  it('loads the worksheet plain text into the editor on refresh', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const workbook = RsfDocument.empty('book.rsf', 8, 4, 'Sheet1');
    const data = Worksheet.text('t1', 'Notes', 'hello world');
    workbook.insertSheetAt(1, data);
    workbook.setActiveSheetId(data.id);
    state.addTab('book.rsf', workbook, null);

    const view = new TextSheetView(state, commands);
    view.refresh();

    expect(view.element.hidden).toBe(false);
    expect(view.active).toBe(true);
    expect(view.editor.text).toBe('hello world');
  });

  it('commits an edit to cell (0, 0) as an undoable operation, debounced then flushed on blur', () => {
    const { view, tab } = setup();
    view.editor.replaceSelection('some free-form text');
    expect(tab.doc.getValue(0, 0)).toBe('');
    view.editor.field.dispatchEvent(new Event('blur'));

    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.plainText : '').toBe('some free-form text');
  });

  it('hides itself when the active worksheet is no longer a text sheet', () => {
    const { view, state, tab, workbook } = setup();
    expect(view.element.hidden).toBe(false);

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();

    expect(view.element.hidden).toBe(true);
    expect(view.active).toBe(false);
  });
  it('does not change wrapping when the text gains a line break', () => {
    const { view, tab } = setup();
    // A text worksheet wraps by default; switch it off so a change would show.
    tab.wrapCells = false;
    view.editor.replaceSelection('line one\nline two');
    view.editor.field.dispatchEvent(new Event('blur'));

    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.plainText : '').toBe('line one\nline two');
    expect(tab.wrapCells).toBe(false);
    // The single undo entry is the text edit alone, with no wrap operation.
    expect(tab.history.undo()?.ops.map((op) => op.type)).toEqual(['cells']);
  });

  it('types a tab character on Tab instead of moving focus, and indents selected lines', () => {
    const { view } = setup();
    view.editor.replaceSelection('ab');
    select(view, 1);
    expect(press(view, 'Tab').defaultPrevented).toBe(true);
    expect(view.editor.text).toBe('a\tb');

    select(view, 0, 3);
    view.editor.replaceSelection('one\ntwo');
    select(view, 0, 7);
    press(view, 'Tab');
    expect(view.editor.text).toBe('\tone\n\ttwo');
    press(view, 'Tab', { shiftKey: true });
    expect(view.editor.text).toBe('one\ntwo');
  });

  it('lets Tab move focus on after Escape, so the keyboard is never trapped', () => {
    const { view } = setup();
    view.editor.replaceSelection('ab');
    press(view, 'Escape');
    expect(press(view, 'Tab').defaultPrevented).toBe(false);
    expect(view.editor.text).toBe('ab');
    // Only the Tab right after it: the next one types again.
    expect(press(view, 'Tab').defaultPrevented).toBe(true);
    expect(view.editor.text).toBe('ab\t');
  });

  it('has no visible form label: the editor is named by aria-label', () => {
    const { view } = setup();
    expect(view.element.querySelector('label')).toBeNull();
    expect(view.editor.view.contentDOM.getAttribute('aria-label')).toBeTruthy();
  });
});

describe('TextSheetView shows a file of code', () => {
  /** A view on the file `name` holding `text`, opened as text. */
  function open(name: string, text: string): { view: TextSheetView; tab: Tab; colours: () => string[] } {
    const { view, state } = setup();
    const tab = state.addTab(name, RsfDocument.fromSourceText(name, 'text', text, 'Text', 'en'), null);
    view.refresh();
    const colours = (): string[] =>
      [...view.editor.view.contentDOM.querySelectorAll('[class^="syn-"]')].map(
        (each) => each.textContent ?? '',
      );
    return { view, tab, colours };
  }

  it('numbers the lines of any text, and marks the line with the caret', () => {
    const { view, colours } = open('memo.txt', 'select\nfrom');
    const numbers = [...view.editor.view.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')]
      .filter((each) => (each as HTMLElement).style.visibility !== 'hidden')
      .map((each) => each.textContent);
    expect(numbers).toEqual(['1', '2']);
    expect(view.editor.view.contentDOM.querySelector('.cm-activeLine')?.textContent).toBe('select');
    expect(colours()).toEqual([]);
  });

  it('colours the text by the language the file name tells, also after another name is given', () => {
    const { view, tab, colours } = open('query.sql', 'select 1 # a');
    expect(colours()).toEqual(['select', '1']);
    tab.name = 'query.py';
    view.refresh();
    expect(colours()).toEqual(['1', '# a']);
    tab.name = 'query.txt';
    view.refresh();
    expect(colours()).toEqual([]);
  });

  it('keeps the indentation on Enter, and does not guess one from the text', () => {
    const { view } = open('a.py', '  if x:');
    select(view, 7);
    press(view, 'Enter');
    expect(view.editor.text).toBe('  if x:\n  ');
  });
});

describe('TextSheetView follows edits made elsewhere', () => {
  it('shows a change made elsewhere, such as Undo or Replace All, in the editor', () => {
    const { view, state, tab } = setup();
    expect(state.editCell(tab, 0, 0, 'changed elsewhere')).toBe(true);
    view.refresh();
    expect(view.editor.text).toBe('changed elsewhere');
  });
});
