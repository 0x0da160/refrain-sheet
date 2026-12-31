// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { TabBar } from '../../src/ui/tab-bar';
import { doc } from '../support/helpers';
import { stubUi } from '../support/stub-ui';

function setup() {
  const state = new AppState();
  const ui = stubUi();
  const commands = new Commands(state, ui, document);
  const bar = new TabBar(state, commands);
  state.subscribe(() => bar.render());
  document.body.append(bar.element);
  return { state, commands, bar };
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('TabBar storage-source indicator', () => {
  it('marks a plain tab as local', () => {
    const { state, bar } = setup();
    state.addTab('local.csv', doc('a\n'), null);
    bar.render();
    const source = bar.element.querySelector('.tab .tab-source');
    expect(source?.getAttribute('aria-label')).toBe('Local file');
    expect(bar.element.querySelector('.tab')?.getAttribute('data-tooltip')).toBe('local.csv — Local file');
  });

  it('marks a Drive-linked tab as Drive', () => {
    const { state, bar } = setup();
    const tab = state.addTab('drive.csv', doc('a\n'), null);
    tab.drive = { fileId: 'abc123', name: 'drive.csv' };
    bar.render();
    const source = bar.element.querySelector('.tab .tab-source');
    expect(source?.getAttribute('aria-label')).toBe('Google Drive file');
    expect(bar.element.querySelector('.tab')?.getAttribute('data-tooltip')).toBe(
      'drive.csv — Google Drive file',
    );
  });

  it('appends the dirty marker after the source in the tooltip', () => {
    const { state, bar } = setup();
    const tab = state.addTab('local.csv', doc('a\n'), null);
    state.editCell(tab, 0, 0, 'edited');
    bar.render();
    expect(bar.element.querySelector('.tab')?.getAttribute('data-tooltip')).toBe(
      'local.csv — Local file — Unsaved changes',
    );
  });
});

describe('the mark of a file whose save cannot be confirmed', () => {
  const markOf = (bar: TabBar): (string | null)[] => {
    const mark = bar.element.querySelector('.tab :is(.dirty-mark, .unconfirmed-mark)')!;
    return [mark.className, mark.textContent, mark.getAttribute('aria-label')];
  };
  const hintOf = (bar: TabBar): string | null | undefined =>
    bar.element.querySelector('.tab')?.getAttribute('data-tooltip');

  it('is a ring, until the file is edited again', () => {
    const { state, bar } = setup();
    const tab = state.addTab('a.csv', doc('a\n'), null);
    expect(markOf(bar)).toEqual(['dirty-mark', '', null]);

    tab.isUnconfirmed = true;
    state.emit('doc');
    expect(markOf(bar)).toEqual(['unconfirmed-mark', '○ ', 'Save not confirmed']);
    expect(hintOf(bar)).toBe('a.csv — Local file — Save not confirmed');

    state.editCell(tab, 0, 0, 'edited');
    expect(markOf(bar)).toEqual(['dirty-mark', '● ', 'Unsaved changes']);
    expect(hintOf(bar)).toBe('a.csv — Local file — Unsaved changes');
    state.undo(tab);
    expect(markOf(bar)[1]).toBe('○ ');
  });
});

describe('TabBar redrawing', () => {
  it('keeps its tabs through an edit that changes nothing they show', () => {
    const { state, bar } = setup();
    const tab = state.addTab('local.csv', doc('a\n'), null);
    const shown = (): Element | null => bar.element.querySelector('.tab');
    const saved = shown();
    state.editCell(tab, 0, 0, 'edited');
    const edited = shown();
    expect(edited).not.toBe(saved);
    state.editCell(tab, 0, 0, 'edited again');
    expect(shown()).toBe(edited);
    tab.name = 'renamed.csv';
    bar.render();
    expect(shown()?.querySelector('.tab-label')?.textContent).toBe('renamed.csv');
  });
});

describe('TabBar protection indicator', () => {
  it('shows a lock on a protected tab and names it in the tooltip', () => {
    const { state, bar } = setup();
    const tab = state.addTab('opened.csv', doc('a\n'), null);
    state.setReadOnly(tab, true);
    const lock = bar.element.querySelector('.tab .tab-lock');
    expect(lock?.getAttribute('aria-label')).toBe('Protected');
    expect(lock?.querySelector('svg')).not.toBeNull();
    expect(bar.element.querySelector('.tab')?.getAttribute('data-tooltip')).toBe(
      'opened.csv — Local file — Protected',
    );
  });

  it('removes the lock as soon as protection is turned off', () => {
    const { state, bar } = setup();
    const tab = state.addTab('opened.csv', doc('a\n'), null);
    state.setReadOnly(tab, true);
    expect(bar.element.querySelector('.tab .tab-lock')).not.toBeNull();
    state.setReadOnly(tab, false);
    expect(bar.element.querySelector('.tab .tab-lock')).toBeNull();
  });
});
