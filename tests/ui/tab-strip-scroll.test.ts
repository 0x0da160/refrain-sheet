// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { TabBar } from '../../src/ui/tab-bar';
import { doc } from '../support/helpers';
import { stubUi } from '../support/stub-ui';

const scrolledTo: string[] = [];

beforeEach(() => {
  document.body.textContent = '';
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = vi.fn(function (this: HTMLElement) {
    scrolledTo.push(this.querySelector('.tab-label')?.textContent ?? '');
  });
});

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function strip() {
  const state = new AppState();
  const bar = new TabBar(state, new Commands(state, stubUi(), document));
  state.subscribe(() => bar.render());
  document.body.append(bar.element);
  return { state, bar };
}

describe('more file tabs than the strip holds', () => {
  it('brings the tab of the file that comes to the front into view', () => {
    const { state } = strip();
    const first = state.addTab('a.csv', doc('a\n'), null);
    state.addTab('b.csv', doc('b\n'), null);
    state.activateTab(first.id);

    expect(scrolledTo).toEqual(['a.csv', 'b.csv', 'a.csv']);
  });

  it('stays where it was scrolled while the file in front is the same', () => {
    const { state, bar } = strip();
    state.addTab('a.csv', doc('a\n'), null);
    bar.element.scrollLeft = 120;
    bar.render();

    expect(scrolledTo).toEqual(['a.csv']);
    expect(bar.element.scrollLeft).toBe(120);
  });
});
