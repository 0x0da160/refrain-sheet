// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The formula bar's own unit-level behavior. Its per-sheet-kind chrome
 * decision itself lives in `refreshSourceSheetViews` in `src/ui/shell/surfaces.ts` (which
 * sets `.formula-bar`'s `hidden` attribute for a Markdown/JSON worksheet —
 * not independently unit-testable, since the app shell's `startApp()` is never
 * invoked from a test); what belongs here is `FormulaBar.refresh()`'s own
 * contract once hidden: it must never pull a hidden worksheet's document
 * text into the textarea just because some other event triggered a refresh.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { LosslessDocument } from '../../src/core/csv/lossless-document';
import { RsfDocument } from '../../src/core/rsf/document';
import { FormulaBar } from '../../src/ui/formula-bar';
import { Grid } from '../../src/ui/grid';
import { stubUi } from '../support/stub-ui';

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('FormulaBar.refresh on a hidden bar (Markdown/JSON worksheet)', () => {
  it('never pulls the worksheet document text into the textarea while hidden', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const workbook = RsfDocument.empty('book.rsf', 3, 3, 'Sheet1');
    const tab = state.addTab('book.rsf', workbook, null);
    const sheet = state.addJsonSheet(tab, 'Data')!;
    state.setActiveSheet(tab, sheet.id);
    state.editCell(tab, 0, 0, '{"a":1}'); // the JSON worksheet's whole-document text

    const bar = new FormulaBar(state, commands, () => undefined);
    document.body.append(bar.element);
    bar.element.hidden = true;
    bar.refresh(true);

    const textarea = bar.element.querySelector('textarea')!;
    expect(textarea.value).toBe('');
    expect(bar.element.querySelector('.cell-ref')!.textContent).toBe('');
  });

  it('resumes showing the selection once unhidden again', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const workbook = RsfDocument.empty('book.rsf', 3, 3, 'Sheet1');
    const tab = state.addTab('book.rsf', workbook, null);
    state.editCell(tab, 0, 0, '42');

    const bar = new FormulaBar(state, commands, () => undefined);
    document.body.append(bar.element);
    bar.element.hidden = true;
    bar.refresh(true);
    expect(bar.element.querySelector('textarea')!.value).toBe('');

    bar.element.hidden = false;
    bar.refresh(true);
    expect(bar.element.querySelector('textarea')!.value).toBe('42');
  });
});

/** A grid and a formula bar wired the way `src/ui/shell/surfaces.ts` wires them. */
function setupGridAndBar(a1: string) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.append(grid.element);
  const leave = vi.fn();
  const bar = new FormulaBar(state, commands, () => undefined, undefined, undefined, undefined, leave);
  document.body.append(bar.element);
  grid.onEditorTextChange((text) => bar.showEditorText(text));
  grid.onCommitOutside(() => bar.commitTyped());
  bar.cellEditor = grid;
  state.subscribe((e) => {
    if (e === 'selection') {
      grid.refreshSelection();
    } else {
      grid.refresh();
    }
    bar.refresh(e === 'selection');
  });
  const tab = state.addTab('book.rsf', RsfDocument.empty('book.rsf', 3, 3, 'Sheet1'), null);
  state.editCell(tab, 0, 0, a1);
  grid.refresh();
  bar.refresh(true);
  const barText = bar.element.querySelector('textarea')!;
  return { state, commands, grid, bar, tab, barText, leave };
}

function typeInCell(input: HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const key = (k: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });

describe('the formula bar while the cell editor is open', () => {
  it('shows what is typed in the cell, keystroke by keystroke', () => {
    const { grid, tab, barText } = setupGridAndBar('');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '=SU');
    expect(barText.value).toBe('=SU');
    typeInCell(input, '=SUM(B1:C1)');
    expect(barText.value).toBe('=SUM(B1:C1)');
    // Nothing is committed while typing.
    expect(tab.doc.getValue(0, 0)).toBe('');
  });

  it('shows a line break inserted with Alt+Enter', () => {
    const { grid, tab, barText } = setupGridAndBar('ab');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    input.setSelectionRange(1, 1);
    input.dispatchEvent(key('Enter', { altKey: true }));
    expect(barText.value).toBe('a\nb');
  });

  it('shows the committed value after Enter', () => {
    const { grid, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    input.dispatchEvent(key('Enter', { ctrlKey: true })); // commit and stay on A1
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(barText.value).toBe('7');
  });

  it('goes back to the old value when the edit is cancelled with Escape', () => {
    const { grid, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    expect(barText.value).toBe('7');
    input.dispatchEvent(key('Escape'));
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(barText.value).toBe('42');
  });
});

describe("Escape in the formula bar's own field", () => {
  it('drops only what is typed since Ctrl+Enter applied the cell', () => {
    const { tab, barText } = setupGridAndBar('42');
    barText.focus();
    typeInCell(barText, '8');
    barText.dispatchEvent(key('Enter', { ctrlKey: true })); // apply and stay on A1
    expect(tab.doc.getValue(0, 0)).toBe('8');
    typeInCell(barText, '9');
    barText.dispatchEvent(key('Escape'));
    expect(tab.doc.getValue(0, 0)).toBe('8');
    expect(barText.value).toBe('8');
  });

  it('goes back to the grid, also when nothing is typed', () => {
    const { barText, leave } = setupGridAndBar('42');
    barText.focus();
    barText.dispatchEvent(key('Escape'));
    expect(leave).toHaveBeenCalledOnce();
  });
});

describe("going to another cell while typing in the formula bar's own field", () => {
  const press = (target: Element, button = 0) =>
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button }));
  const cell = (grid: Grid, row: number, col: number) =>
    grid.element.querySelector(`[data-row="${row}"][data-col="${col}"]`)!;

  it('commits the text to the cell it was typed for when another cell is pressed', () => {
    const { state, grid, tab, barText } = setupGridAndBar('42');
    state.editCell(tab, 1, 1, 'other');
    barText.focus();
    typeInCell(barText, '7');
    press(cell(grid, 1, 1));
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(tab.doc.getValue(1, 1)).toBe('other');
    expect(tab.selection).toMatchObject({ row: 1, col: 1 });
    expect(barText.value).toBe('other');
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('42');
  });

  it('commits the text when a row number or a column letter is pressed', () => {
    for (const header of ['[data-rowhead="1"]', '[data-colhead="1"]']) {
      const { grid, tab, barText } = setupGridAndBar('42');
      barText.focus();
      typeInCell(barText, '7');
      press(grid.element.querySelector(header)!);
      expect(tab.doc.getValue(0, 0)).toBe('7');
    }
  });

  it('commits nothing when the text was not changed', () => {
    const { state, grid, tab, barText } = setupGridAndBar('42');
    const before = tab.history.canUndo;
    barText.focus();
    press(cell(grid, 1, 1));
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(tab.history.canUndo).toBe(before);
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('');
  });

  it('asks once whether to convert a CSV file, though the question takes the focus', async () => {
    const { state, commands, grid, barText } = setupGridAndBar('');
    const csv = LosslessDocument.fromBytes(new TextEncoder().encode('a,b\n1,2\n'));
    const tab = state.addTab('f.csv', csv, null);
    state.setSelection(tab, { row: 1, col: 1 }, null);
    const asked = vi.spyOn(commands, 'ensureRsf').mockImplementation(async () => {
      barText.blur();
      return null;
    });
    barText.focus();
    typeInCell(barText, '=1+2');
    press(grid.element.querySelector('[data-rowhead="0"]')!); // a cell would add its reference
    await vi.waitFor(() => expect(tab.doc.getValue(1, 1)).toBe('=1+2'));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('keeps the text for the cell it was typed for when the file is protected', () => {
    const { state, grid, tab, barText } = setupGridAndBar('42');
    const asked = vi.fn();
    state.warnBlocked = asked;
    state.setReadOnly(tab, true);
    barText.focus();
    typeInCell(barText, '7');
    press(cell(grid, 1, 1));
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(asked).toHaveBeenCalledTimes(1);

    // Starting to edit makes the change where it was typed.
    state.setReadOnly(tab, false);
    (asked.mock.calls[0][2] as () => void)();
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(tab.doc.getValue(1, 1)).toBe('');
  });
});

describe('Discard and Apply at the end of the formula bar (the phone input bar)', () => {
  const button = (bar: FormulaBar, kind: 'apply' | 'cancel') =>
    bar.element.querySelector<HTMLButtonElement>(`.formula-bar-${kind}`)!;

  it('shows Discard and Apply by name, in that order, after the field', () => {
    const { bar } = setupGridAndBar('');
    const actions = bar.element.querySelector('.formula-bar-actions')!;
    expect(actions.previousElementSibling?.classList.contains('formula-field')).toBe(true);
    const buttons = [...actions.querySelectorAll('button')];
    // A touch screen shows no tooltip: the name is visible text, which is
    // also the accessible name, and the title says what a press does.
    expect(buttons.map((b) => b.textContent)).toEqual(['Discard', 'Apply']);
    expect(buttons.every((b) => !b.hasAttribute('aria-label'))).toBe(true);
    expect(buttons.map((b) => b.dataset.tooltip)).toEqual([
      "Throw away what you typed and put the cell's value back.",
      'Keep what you typed and stay on this cell.',
    ]);
  });

  it('keeps focus where it is when pressed, so the text is still there to act on', () => {
    const { bar } = setupGridAndBar('');
    for (const kind of ['apply', 'cancel'] as const) {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      button(bar, kind).dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
    }
  });

  it('applies what is typed in the cell, stays on it, and leaves the grid focused', () => {
    const { grid, bar, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    button(bar, 'apply').click();
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(tab.selection).toMatchObject({ row: 0, col: 0 });
    expect(grid.element.querySelector('.cell-editor')).toBeNull();
    expect(document.activeElement?.classList.contains('grid-sink')).toBe(true);
    expect(barText.value).toBe('7');
  });

  it("cancels what is typed in the cell and puts the cell's value back", () => {
    const { grid, bar, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    button(bar, 'cancel').click();
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(grid.element.querySelector('.cell-editor')).toBeNull();
    expect(barText.value).toBe('42');
  });

  it("applies or cancels what is typed in the formula bar's own field", () => {
    const { bar, tab, barText } = setupGridAndBar('42');
    barText.focus();
    typeInCell(barText, '7');
    button(bar, 'cancel').click();
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(document.activeElement).not.toBe(barText);

    barText.focus();
    typeInCell(barText, '8');
    button(bar, 'apply').click();
    expect(tab.doc.getValue(0, 0)).toBe('8');
    expect(document.activeElement?.classList.contains('grid-sink')).toBe(true);
  });

  it('discards only what is typed since the last Apply on the same cell', () => {
    const { bar, tab, barText } = setupGridAndBar('42');
    barText.focus();
    typeInCell(barText, '8');
    button(bar, 'apply').click();
    expect(tab.doc.getValue(0, 0)).toBe('8');

    barText.focus();
    typeInCell(barText, '9');
    button(bar, 'cancel').click();
    expect(tab.doc.getValue(0, 0)).toBe('8');
    expect(barText.value).toBe('8');
  });

  it('asks in the protection banner on a protected file, keeping the text and the editor', () => {
    const { state, grid, bar, tab } = setupGridAndBar('42');
    const asked = vi.fn();
    state.warnBlocked = asked;
    state.setReadOnly(tab, true);
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    button(bar, 'apply').click();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(grid.element.querySelector('.cell-editor')).toBe(input);
    expect(input.value).toBe('7');
    expect(document.activeElement).toBe(input);

    // Starting to edit commits the held text without moving.
    state.setReadOnly(tab, false);
    const start = asked.mock.calls[0][2] as () => void;
    start();
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(tab.selection).toMatchObject({ row: 0, col: 0 });
  });
});
