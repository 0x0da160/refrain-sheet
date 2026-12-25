// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What the data-validation rule of the selected cell shows beside it: the
 * button and the list of its values, by pointer and by keyboard, and its message.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/app/i18n';
import { parsePrintArea } from '../../../src/core/workbook/print-area';
import type { CellValidation } from '../../../src/core/workbook/validation/rule';
import { Grid } from '../../../src/ui/grid';
import { openRsfSheet } from '../../support/command-sheet';

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

const LISTED = { kind: 'list' as const, values: ['Red', 'Green', 'Dark red'] };

/** A drawn sheet of 6 × 4 cells with a list of numbers in column D, whose cells are 100 × 20 and start at 100, 100. */
function open(rules: Record<string, Omit<CellValidation, 'top' | 'left' | 'bottom' | 'right'>>) {
  const values = Array.from({ length: 6 }, (_, r) => ['', '', '', String(r + 1)]);
  const sheet = openRsfSheet(values);
  const { state, commands, tab, doc } = sheet;
  doc.setValidationsOn(
    undefined,
    Object.entries(rules).map(([cells, own]) => ({ ...parsePrintArea(cells)!, ...own })),
  );
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 500, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const { row, col } = this.dataset;
    return row !== undefined && col !== undefined
      ? new DOMRect(100 + Number(col) * 100, 100 + Number(row) * 20, 100, 20)
      : new DOMRect(0, 0, 900, 500);
  });
  state.subscribe((event) => (event === 'selection' ? grid.refreshSelection() : grid.refresh()));
  grid.refresh();
  const sink = grid.element.querySelector<HTMLTextAreaElement>('.grid-input-sink, textarea')!;
  return {
    ...sheet,
    grid,
    sink,
    button: grid.element.querySelector<HTMLButtonElement>('.cell-list-button')!,
    note: grid.element.querySelector<HTMLElement>('.cell-rule-note')!,
    select(text: string): void {
      const { top, left, bottom, right } = parsePrintArea(text)!;
      state.setSelection(tab, { row: top, col: left }, { row: bottom, col: right });
    },
    press(target: EventTarget, key: string, more: KeyboardEventInit = {}): KeyboardEvent {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
      target.dispatchEvent(event);
      return event;
    },
    type(text: string): void {
      sink.value = text;
      sink.dispatchEvent(new Event('input', { bubbles: true }));
    },
  };
}

/** The values on show, the chosen one marked. */
const listed = (): string[] =>
  [...document.querySelectorAll('[role="listbox"]:not([hidden]) [role="option"]')].map(
    (item) => `${item.getAttribute('aria-selected') === 'true' ? '>' : ''}${item.textContent}`,
  );
const pick = (text: string): void => {
  const item = [...document.querySelectorAll('[role="option"]')].find((own) => own.textContent === text)!;
  item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
};

describe('the button of a cell with a list', () => {
  it('is beside the selected cell when its rule lists values and does not hide them', () => {
    const { button, select } = open({
      B2: { rule: LISTED },
      B3: { rule: LISTED, hidesList: true },
      B4: { rule: { kind: 'number' } },
    });
    expect(button.hidden).toBe(true);
    select('B2');
    expect(button.hidden).toBe(false);
    expect(button.getAttribute('aria-label')).toBe(t('dialog.dataValidation.pickerLabel'));
    expect(parseFloat(button.style.left)).toBe(301);
    for (const cells of ['B3', 'B4', 'A1', 'B2:C2']) {
      select(cells);
      expect(button.hidden, cells).toBe(true);
    }
  });

  it('opens every value with the one of the cell chosen, and a value picked goes into the cell', () => {
    const { state, tab, doc, button, select } = open({ B2: { rule: LISTED } });
    state.editCell(tab, 1, 1, 'Green');
    select('B2');
    button.click();
    expect(listed()).toEqual(['Red', '>Green', 'Dark red']);
    pick('Dark red');
    expect(doc.getValue(1, 1)).toBe('Dark red');
    expect(listed()).toEqual([]);
    expect(tab.selection).toMatchObject({ row: 1, col: 1 });
    state.undo(tab);
    expect(doc.getValue(1, 1)).toBe('Green');
  });

  it('gives a cell the value of the cells a list comes from', () => {
    const { doc, button, select } = open({
      'B2:B3': { rule: { kind: 'source', formula: '=$D$2:$D$4' } },
    });
    select('B3');
    button.click();
    expect(listed()).toEqual(['2', '3', '4']);
    pick('3');
    expect(doc.getValue(2, 1)).toBe('3');
  });
});

describe('the keyboard on a cell with a list', () => {
  it('opens it with Alt+Down, chooses with the arrows and takes the value with Enter', () => {
    const { tab, doc, grid, sink, select, press } = open({ B2: { rule: LISTED } });
    select('B2');
    const event = press(grid.element, 'ArrowDown', { altKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(listed()).toEqual(['Red', 'Green', 'Dark red']);
    press(sink, 'ArrowUp');
    expect(listed()).toEqual(['Red', 'Green', '>Dark red']);
    press(sink, 'ArrowDown');
    press(sink, 'ArrowDown');
    expect(listed()).toEqual(['Red', '>Green', 'Dark red']);
    press(sink, 'Enter');
    expect(doc.getValue(1, 1)).toBe('Green');
    expect(tab.selection).toMatchObject({ row: 1, col: 1 });
  });

  it('leaves the cell as it is with Escape, and does nothing where there is no list', () => {
    const { doc, grid, sink, select, press } = open({ B2: { rule: LISTED } });
    select('B2');
    press(grid.element, 'ArrowDown', { altKey: true });
    press(sink, 'Escape');
    expect(listed()).toEqual([]);
    expect(sink.classList.contains('cell-editor')).toBe(false);
    // The list that comes with an edit closes, and the edit goes on.
    press(grid.element, 'F2');
    press(sink, 'Escape');
    expect(listed()).toEqual([]);
    expect(sink.classList.contains('cell-editor')).toBe(true);
    press(sink, 'Escape');
    expect(doc.getValue(1, 1)).toBe('');
    select('A1');
    press(grid.element, 'ArrowDown', { altKey: true });
    expect(listed()).toEqual([]);
  });

  it('narrows the values to the ones that hold what is typed, and Enter enters the likeliest', () => {
    const { tab, doc, grid, sink, select, press, type } = open({ 'B2:B6': { rule: LISTED } });
    const listedFor = (text: string): string[] => {
      type(text);
      return listed();
    };
    select('B2');
    press(grid.element, 'F2');
    expect(listed()).toEqual(LISTED.values);
    expect(listedFor('dar')).toEqual(['>Dark red']);
    press(sink, 'Enter');
    expect(doc.getValue(1, 1)).toBe('Dark red');
    expect(tab.selection).toMatchObject({ row: 2, col: 1 });
    press(grid.element, 'F2');
    // The one that is the text comes before the ones that hold it.
    expect(listedFor('red')).toEqual(['>Red', 'Dark red']);
    expect(listedFor('blue')).toEqual([]);
    expect(listedFor('=1')).toEqual([]);
    press(sink, 'Escape');
    expect(doc.getValue(2, 1)).toBe('');
  });

  it('keeps a value that is refused in the editor, to be put right', () => {
    const { tab, doc, grid, sink, select, press, type } = open({ 'B2:B6': { rule: LISTED } });
    select('B2');
    press(grid.element, 'F2');
    type('blue');
    press(sink, 'Enter');
    expect(doc.getValue(1, 1)).toBe('');
    expect(tab.selection).toMatchObject({ row: 1, col: 1 });
    expect(sink.classList.contains('cell-editor')).toBe(true);
    expect([sink.value, sink.selectionStart, sink.selectionEnd]).toEqual(['blue', 4, 4]);
    type('gre');
    press(sink, 'Enter');
    expect(doc.getValue(1, 1)).toBe('Green');
    expect(tab.selection).toMatchObject({ row: 2, col: 1 });
  });

  it('leaves a cell blank that was blank, and blanks one whose text was deleted', () => {
    const { state, tab, doc, grid, sink, select, press, type } = open({ 'B2:B3': { rule: LISTED } });
    select('B2');
    press(grid.element, 'F2');
    press(sink, 'Enter');
    expect(doc.getValue(1, 1)).toBe('');
    state.editCell(tab, 2, 1, 'Red');
    select('B3');
    press(grid.element, 'F2');
    expect(listed()[0]).toBe('>Red');
    type('');
    press(sink, 'Enter');
    expect(doc.getValue(2, 1)).toBe('');
  });
});

describe('the message of a rule', () => {
  it('shows as text while one of its cells is selected', () => {
    const { note, select } = open({
      'B2:B3': { rule: { kind: 'any' }, prompt: { title: 'Color', text: '<b>One</b>\nof ours' } },
      C2: { rule: LISTED, prompt: { text: 'No title' } },
    });
    expect(note.hidden).toBe(true);
    select('B3');
    expect(note.hidden).toBe(false);
    expect(note.getAttribute('role')).toBe('status');
    expect([...note.children].map((own) => own.textContent)).toEqual(['Color', '<b>One</b>\nof ours']);
    expect(note.querySelector('b')).toBeNull();
    select('C2');
    expect([...note.children].map((own) => own.textContent)).toEqual(['No title']);
    select('D1');
    expect(note.hidden).toBe(true);
  });
});
