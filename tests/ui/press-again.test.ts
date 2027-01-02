// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The button that opened a popup closes it when pressed again (design system
 * D-121): the press closes it by being outside, and the click it ends in must
 * not open it once more. Nor does touching show a tooltip where the focus goes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { closesOnly } from '../../src/ui/press-again';
import { StatusBar } from '../../src/ui/status-bar';
import { installTooltips, SHOW_DELAY_MS } from '../../src/ui/tooltip';
import { doc } from '../support/helpers';

/** A press of a finger or a mouse, as the browser sends it. */
function press(target: Element, pointerType = 'mouse'): void {
  const pointer = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
  Object.defineProperty(pointer, 'pointerType', { value: pointerType });
  target.dispatchEvent(pointer);
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('pressing the button of an open popup', () => {
  it('closes the details of the status bar, and the press after that opens them', () => {
    const state = new AppState();
    state.addTab('a.csv', doc('1,2\n'), null);
    const nothing = (): void => undefined;
    const statusBar = new StatusBar(state, nothing, nothing);
    document.body.append(statusBar.element);
    statusBar.render();
    const shown = (): boolean => document.querySelector('.status-details-popover') !== null;
    for (const isShown of [true, false, true, false]) {
      press(statusBar.element.querySelector('.status-more')!, 'touch');
      expect(shown()).toBe(isShown);
    }
  });

  it('takes only the click of that press, and only on that button', () => {
    const [button, other] = [document.createElement('button'), document.createElement('button')];
    document.body.append(button, other);
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    other.addEventListener('click', clicked);
    const down = (target: Element): void => {
      const event = new MouseEvent('mousedown', { bubbles: true });
      target.addEventListener('mousedown', () => closesOnly(event, button), { once: true });
      target.dispatchEvent(event);
    };

    down(button);
    button.click();
    expect(clicked).not.toHaveBeenCalled();
    button.click();
    expect(clicked).toHaveBeenCalledTimes(1);

    down(other);
    other.click();
    expect(clicked).toHaveBeenCalledTimes(2);

    // Held and let go elsewhere, then pressed with the keyboard.
    down(button);
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    button.click();
    expect(clicked).toHaveBeenCalledTimes(3);
  });
});

describe('a tooltip where the focus goes', () => {
  it('shows after a key, and not after a touch', () => {
    vi.useFakeTimers();
    installTooltips();
    const [opener, title] = [document.createElement('button'), document.createElement('button')];
    title.dataset.tooltip = 'Drag to move the window';
    document.body.append(opener, title);
    // jsdom knows no :focus-visible; Safari says yes to it here either way.
    vi.spyOn(title, 'matches').mockImplementation((selector) => selector === ':focus-visible');
    const shown = (): boolean => {
      title.blur();
      title.focus();
      vi.advanceTimersByTime(SHOW_DELAY_MS * 2);
      const tip = document.querySelector<HTMLElement>('.app-tooltip');
      return tip !== null && !tip.hidden;
    };
    press(opener, 'touch');
    expect(shown()).toBe(false);
    opener.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(shown()).toBe(true);
    vi.useRealTimers();
  });
});
