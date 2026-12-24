// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The small find bar above the table (D-53): Ctrl+F opens it, it says where
 * the find is ("1 of 2"), steps with Enter and Shift+Enter, widens into the
 * Find and Replace panel, and closes with Esc back to where the keyboard was.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { Grid } from '../../../src/ui/grid';
import { FindBar } from '../../../src/ui/find/bar';
import { findStripStatus } from '../../../src/ui/find/strip';
import { compileQuery } from '../../../src/core/search';
import { doc } from '../../support/helpers';

function setup() {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
  const commands = new Commands(state, ui, document);
  const grid = new Grid(state, commands);
  const tab = state.addTab('data.csv', doc('foo,x\nbar,foo\nfoo,y\n'), null);
  const findBar = new FindBar(state, commands, grid);
  const outside = document.createElement('button');
  document.body.append(outside, findBar.strip.element, grid.element, findBar.element);
  const strip = findBar.strip.element;
  const input = strip.querySelector<HTMLInputElement>('.find-strip-input')!;
  const status = () => strip.querySelector('.find-strip-status')!.textContent;
  return { state, tab, findBar, strip, input, status, outside };
}

function type(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new Event('input'));
  vi.advanceTimersByTime(200);
}

function key(target: HTMLElement, init: KeyboardEventInit): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
}

beforeEach(() => {
  document.body.textContent = '';
  vi.useFakeTimers();
});

describe('the small find bar', () => {
  it('opens for Find instead of the panel, with the keyboard in its field', () => {
    const { findBar, strip, input } = setup();
    findBar.find();
    expect(strip.hidden).toBe(false);
    expect(findBar.element.hidden).toBe(true);
    expect(findBar.isOpen).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(strip.getAttribute('role')).toBe('search');
  });

  it('goes to the first match as you type and says where it is, then steps with Enter and Shift+Enter', () => {
    const { tab, findBar, input, status } = setup();
    findBar.find();
    type(input, 'foo');
    expect(tab.selection).toMatchObject({ row: 0, col: 0 });
    expect(status()).toBe(t('find.strip.position', { index: 1, total: 3 }));
    key(input, { key: 'Enter' });
    expect(tab.selection).toMatchObject({ row: 1, col: 1 });
    expect(status()).toBe(t('find.strip.position', { index: 2, total: 3 }));
    key(input, { key: 'Enter', shiftKey: true });
    expect(tab.selection).toMatchObject({ row: 0, col: 0 });
    // The buttons do the same.
    findBar.strip.element.querySelector<HTMLButtonElement>('.find-strip-next')!.click();
    expect(status()).toBe(t('find.strip.position', { index: 2, total: 3 }));
  });

  it('says when nothing matches', () => {
    const { findBar, strip, input, status } = setup();
    findBar.find();
    type(input, 'zzz');
    expect(status()).toBe(t('find.none'));
    expect(strip.classList.contains('find-strip-none')).toBe(true);
    type(input, '');
    expect(status()).toBe('');
  });

  it('widens into the Find and Replace panel with the same text, ready to replace', () => {
    const { findBar, strip, input } = setup();
    findBar.find();
    type(input, 'foo');
    strip.querySelector<HTMLButtonElement>('.find-strip-more')!.click();
    expect(strip.hidden).toBe(true);
    expect(findBar.element.hidden).toBe(false);
    const [find, replace] = findBar.element.querySelectorAll<HTMLInputElement>('input[type="text"]');
    expect(find.value).toBe('foo');
    expect(document.activeElement).toBe(replace);
    // Find again while the panel is open goes to the panel's field, not the bar.
    findBar.find();
    expect(strip.hidden).toBe(true);
    expect(document.activeElement).toBe(find);
  });

  it('closes with Esc and puts the keyboard back where it was', () => {
    const { findBar, strip, input, outside } = setup();
    outside.focus();
    findBar.find();
    type(input, 'foo');
    key(input, { key: 'Escape' });
    expect(strip.hidden).toBe(true);
    expect(findBar.isOpen).toBe(false);
    expect(document.activeElement).toBe(outside);
  });

  it('opens with the last text for Find Next while closed, and closes from ×', () => {
    const { findBar, strip, input } = setup();
    findBar.find();
    type(input, 'bar');
    strip.querySelector<HTMLButtonElement>('.find-strip-close')!.click();
    expect(strip.hidden).toBe(true);
    findBar.next(1);
    expect(strip.hidden).toBe(false);
    expect(input.value).toBe('bar');
    expect(input.getAttribute('aria-label')).toBe(t('find.find'));
  });
});

describe('findStripStatus', () => {
  const ok = compileQuery({ text: 'a', matchCase: false, regex: false });
  it('reads nothing, no match, a count, a place, or a query that cannot run', () => {
    expect(findStripStatus(null, 0, -1, '')).toEqual({ kind: 'empty' });
    expect(findStripStatus(ok, 0, -1, '')).toEqual({ kind: 'none' });
    expect(findStripStatus(ok, 4, -1, '')).toEqual({ kind: 'total', total: 4 });
    expect(findStripStatus(ok, 4, 1, '')).toEqual({ kind: 'position', index: 2, total: 4 });
    const bad = compileQuery({ text: '(', matchCase: false, regex: true });
    expect(findStripStatus(bad, 0, -1, 'why')).toEqual({ kind: 'invalid', detail: 'why' });
  });
});
