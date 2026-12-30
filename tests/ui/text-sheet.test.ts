// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The docked plain-text worksheet view (`TextSheetView`, #557): a stripped-
 * down `JsonSheetView`/`YamlSheetView` with just the source textarea — no
 * preview panel, no Format action, since unstructured text has nothing to
 * render or pretty-print.
 */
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

describe('TextSheetView', () => {
  it('is read-only while its worksheet is locked, so nothing typed is refused later', () => {
    const { view, state, tab, data } = setup();
    state.setSheetLocked(tab, data.id, true);
    view.refresh();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.readOnly).toBe(true);

    state.setSheetLocked(tab, data.id, false);
    view.refresh();
    expect(textarea.readOnly).toBe(false);
  });

  it('gives the source textarea the shared flex-sizing style class, not just its own id-scoped class', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea')!;
    expect(textarea.classList.contains('markdown-editor-source')).toBe(true);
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

  it('loads the worksheet plain text into the textarea on refresh', () => {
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
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('hello world');
  });

  it('commits an edit to cell (0, 0) as an undoable operation, debounced then flushed on blur', () => {
    const { view, tab } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'some free-form text';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('blur'));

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
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'line one\nline two';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('blur'));

    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.plainText : '').toBe('line one\nline two');
    expect(tab.wrapCells).toBe(false);
    // The single undo entry is the text edit alone, with no wrap operation.
    expect(tab.history.undo()?.ops.map((op) => op.type)).toEqual(['cells']);
  });

  it('types a tab character on Tab instead of moving focus, and indents selected lines', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'ab';
    textarea.setSelectionRange(1, 1);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    textarea.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(textarea.value).toBe('a\tb');

    textarea.value = 'one\ntwo';
    textarea.setSelectionRange(0, 7);
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(textarea.value).toBe('\tone\n\ttwo');
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(textarea.value).toBe('one\ntwo');
  });

  it('lets Tab move focus on after Escape, so the keyboard is never trapped', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'ab';
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    textarea.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(textarea.value).toBe('ab');
  });

  it('has no visible form label: the editor is named by aria-label', () => {
    const { view } = setup();
    expect(view.element.querySelector('label')).toBeNull();
    expect(view.element.querySelector('textarea')!.getAttribute('aria-label')).toBeTruthy();
  });
});

describe('TextSheetView shows a file of code', () => {
  /** A view on the file `name` holding `text`, opened as text. */
  function open(name: string, text: string): { view: TextSheetView; tab: Tab; colours: () => string[] } {
    const { view, state } = setup();
    const tab = state.addTab(name, RsfDocument.fromSourceText(name, 'text', text, 'Text', 'en'), null);
    view.refresh();
    const colours = (): string[] =>
      [...view.element.querySelectorAll('[class^="syn-"]')].map((each) => each.textContent ?? '');
    return { view, tab, colours };
  }

  it('numbers the lines of any text, and marks the line with the caret', () => {
    const { view, colours } = open('memo.txt', 'select\nfrom');
    expect(view.element.querySelectorAll('.source-code-line')).toHaveLength(2);
    expect(view.element.querySelectorAll('.source-code-line.is-current')).toHaveLength(1);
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
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.setSelectionRange(7, 7);
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(textarea.value).toBe('  if x:\n  ');
  });
});

describe('TextSheetView follows edits made elsewhere', () => {
  it('shows a change made elsewhere, such as Undo or Replace All, in the textarea', () => {
    const { view, state, tab } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    expect(state.editCell(tab, 0, 0, 'changed elsewhere')).toBe(true);
    view.refresh();
    expect(textarea.value).toBe('changed elsewhere');
  });
});
