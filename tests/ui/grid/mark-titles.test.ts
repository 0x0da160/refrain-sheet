// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A cell's tooltip says what its marks mean: "Formula: …" for the green text
 * and bottom-left mark of a formula, "Comment: …" for the top-right mark, and
 * "Before the change: …" for a changed CSV cell.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Grid } from '../../../src/ui/grid';

beforeEach(() => setLocale('en'));

function setup(book: RsfDocument) {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
  const grid = new Grid(state, new Commands(state, ui, document));
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.replaceChildren(grid.element);
  state.addTab('b.rsf', book, null);
  grid.refresh();
  return (row: number, col: number) =>
    grid.element.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)!.dataset.tooltip ?? '';
}

describe('cell tooltips', () => {
  it('label a formula and a comment', () => {
    const book = RsfDocument.empty('b.rsf', 2, 3, 'Sheet1');
    book.setCell(0, 0, '=1+2');
    book.setCell(0, 1, 'note');
    book.setCommentOn(undefined, 0, 1, 'check this');
    book.setCell(0, 2, '=A1*2');
    book.setCommentOn(undefined, 0, 2, 'doubled');
    const title = setup(book);
    expect(title(0, 0)).toBe(t('grid.formulaTitle', { formula: '=1+2' }));
    expect(title(0, 0)).toBe('Formula: =1+2');
    expect(title(0, 1)).toBe('Comment: check this');
    expect(title(0, 2)).toBe('Formula: =A1*2\nComment: doubled');
    expect(title(1, 0)).toBe('');
  });

  it('keeps braces in the formula as they are', () => {
    const book = RsfDocument.empty('b.rsf', 1, 1, 'Sheet1');
    book.setCell(0, 0, '="{formula}"&1');
    expect(setup(book)(0, 0)).toBe('Formula: ="{formula}"&1');
  });
});
