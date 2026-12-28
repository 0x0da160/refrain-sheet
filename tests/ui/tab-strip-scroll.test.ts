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

  /** A strip `width` px wide holding 900px of tabs, and what a wheel event on it does. */
  function wheel(width: number, init: WheelEventInit): { left: number; taken: boolean } {
    const { bar } = strip();
    Object.defineProperties(bar.element, {
      scrollWidth: { value: 900 },
      clientWidth: { value: width },
    });
    const event = new WheelEvent('wheel', { cancelable: true, ...init });
    bar.element.dispatchEvent(event);
    return { left: bar.element.scrollLeft, taken: event.defaultPrevented };
  }

  it('moves sideways with an ordinary mouse wheel', () => {
    expect(wheel(300, { deltaY: 100 })).toEqual({ left: 100, taken: true });
    const threeLines = { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE };
    expect(wheel(300, threeLines)).toEqual({ left: 96, taken: true });
  });

  it('leaves a sideways scroll, Ctrl+wheel and a strip that holds every tab to the browser', () => {
    const untouched = { left: 0, taken: false };
    expect(wheel(300, { deltaX: 40, deltaY: 5 })).toEqual(untouched);
    expect(wheel(300, { deltaY: 100, ctrlKey: true })).toEqual(untouched);
    expect(wheel(900, { deltaY: 100 })).toEqual(untouched);
  });
});
