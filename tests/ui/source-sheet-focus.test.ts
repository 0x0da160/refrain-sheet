// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A text worksheet that has just appeared (a new Markdown document, a JSON
 * sheet) takes the keyboard when nothing else holds it, so typing goes into
 * the text, as it goes into a new grid's selected cell. On a touch screen
 * the Markdown editor is left alone, so the on-screen keyboard stays down.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../src/app/commands';
import { AppState } from '../../src/app/state';
import type { Dialogs, Toasts } from '../../src/ui/dialogs';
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
