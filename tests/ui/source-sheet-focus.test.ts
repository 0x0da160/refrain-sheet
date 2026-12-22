// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A text worksheet that has just appeared (a new Markdown document, a JSON
 * sheet) takes the keyboard when nothing else holds it, so typing goes into
 * the text, as it goes into a new grid's selected cell. On a touch screen
 * the Markdown editor is left alone, so the on-screen keyboard stays down,
 * and a sheet tab tapped to another sheet never raises it either.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../src/app/commands';
import { AppState } from '../../src/app/state';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import type { Dialogs } from '../../src/ui/dialogs';
import type { Toasts } from '../../src/ui/toasts';
import { createSurfaces } from '../../src/ui/shell/surfaces';

function setup() {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
  const commands = new Commands(state, ui, document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  document.body.append(
    surfaces.grid.element,
    surfaces.markdownSheetView.element,
    surfaces.jsonSheetView.element,
  );
  state.subscribe(() => surfaces.refreshSourceSheetViews());
  return { state, commands, surfaces };
}

let coarse = false;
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
  vi.unstubAllGlobals();
});

describe('a new text worksheet takes the keyboard', () => {
  // jsdom cannot focus the formatted view's editable text, so these ask
  // the view to take the keyboard and check that it was asked.
  it('puts the keyboard in a new Markdown document, once', () => {
    const { state, commands, surfaces } = setup();
    const focusEditor = vi.spyOn(surfaces.markdownSheetView, 'focusEditor');
    expect(document.activeElement).toBe(document.body);
    commands.newTextDocument('markdown');
    expect(focusEditor).toHaveBeenCalledTimes(1);
    // A repaint of the same document leaves the keyboard alone.
    state.emit('doc');
    expect(focusEditor).toHaveBeenCalledTimes(1);
  });

  it('puts the keyboard in a new JSON document', () => {
    const { commands, surfaces } = setup();
    commands.newTextDocument('json');
    expect(document.activeElement).toBe(surfaces.jsonSheetView.editor.textarea);
  });

  it('leaves the keyboard where it is when something already holds it', () => {
    const { commands, surfaces } = setup();
    const focusEditor = vi.spyOn(surfaces.markdownSheetView, 'focusEditor');
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    commands.newTextDocument('markdown');
    commands.newTextDocument('json');
    expect(focusEditor).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  it('does not focus the Markdown editor on a touch screen', () => {
    coarse = true;
    const { commands, surfaces } = setup();
    const focusEditor = vi.spyOn(surfaces.markdownSheetView, 'focusEditor');
    commands.newTextDocument('markdown');
    expect(focusEditor).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('a tapped sheet tab leaves the on-screen keyboard down', () => {
  /** A workbook of a grid sheet and a JSON sheet, with its sheet tabs shown, on the grid sheet. */
  function workbook() {
    const harness = setup();
    const { state, surfaces } = harness;
    const tab = state.addTab('book.rsf', RsfDocument.empty('book.rsf', 3, 3, 'Grid'), null);
    state.addJsonSheet(tab, 'Data');
    const book = tab.doc as RsfDocument;
    state.setActiveSheet(tab, book.sheets[0].id);
    document.body.append(surfaces.sheetBar.element);
    surfaces.sheetBar.render(true);
    const sheetTab = (name: string): HTMLElement =>
      surfaces.sheetBar.element.querySelector<HTMLElement>(
        `.sheet-tab[data-sheet-id="${book.sheetByName(name)!.id}"]`,
      )!;
    return { ...harness, sheetTab };
  }

  /** A tap as iOS Safari reports it: a touch press, then a click that says "mouse" (WebKit bug 282988). */
  function tap(target: HTMLElement): void {
    target.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    target.dispatchEvent(new PointerEvent('click', { pointerType: 'mouse', bubbles: true }));
  }

  it('does not put the keyboard in a text sheet tapped to', () => {
    coarse = true;
    const { surfaces, sheetTab } = workbook();
    // The text field may take focus only read-only, which keeps the on-screen keyboard down.
    const textarea = surfaces.jsonSheetView.editor.textarea;
    const focusedWritable: boolean[] = [];
    const focus = textarea.focus.bind(textarea);
    vi.spyOn(textarea, 'focus').mockImplementation((options) => {
      focusedWritable.push(!textarea.readOnly);
      focus(options);
    });
    tap(sheetTab('Data'));
    expect(surfaces.jsonSheetView.active).toBe(true);
    expect(focusedWritable).not.toContain(true);
  });

  it('gives a tapped grid sheet the keyboard without the on-screen one', () => {
    coarse = true;
    const { surfaces, sheetTab } = workbook();
    tap(sheetTab('Data'));
    const focusGrid = vi.spyOn(surfaces.grid, 'focusGrid');
    const focusGridSilently = vi.spyOn(surfaces.grid, 'focusGridSilently');
    tap(sheetTab('Grid'));
    expect(focusGrid).not.toHaveBeenCalled();
    expect(focusGridSilently).toHaveBeenCalledTimes(1);
  });

  it('still puts the keyboard in a text sheet clicked with a mouse', () => {
    const { surfaces, sheetTab } = workbook();
    const data = sheetTab('Data');
    data.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
    data.dispatchEvent(new PointerEvent('click', { pointerType: 'mouse', bubbles: true }));
    expect(document.activeElement).toBe(surfaces.jsonSheetView.editor.textarea);
  });
});
