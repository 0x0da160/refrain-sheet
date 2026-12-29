// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { installTouchFocus } from '../../src/ui/touch-focus';

const root = document.documentElement;
const touched = (): boolean => root.hasAttribute('data-touched');
const press = (pointerType: string): boolean =>
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
const key = (name: string): boolean =>
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: name }));

// The design system draws no focus ring on a button while the page is marked.
describe('installTouchFocus', () => {
  installTouchFocus();
  beforeEach(() => root.removeAttribute('data-touched'));

  it('marks the page after a touch, not after a press of the mouse or a pen', () => {
    press('mouse');
    expect(touched()).toBe(false);
    press('pen');
    expect(touched()).toBe(false);
    press('touch');
    expect(touched()).toBe(true);
  });

  it('takes the mark away at the next press of the mouse', () => {
    press('touch');
    press('mouse');
    expect(touched()).toBe(false);
  });

  it('takes the mark away at a key that moves the focus, and keeps it while text is typed', () => {
    press('touch');
    for (const name of ['a', 'あ', 'Enter', 'Backspace', ' ']) {
      key(name);
      expect(touched(), name).toBe(true);
    }
    for (const name of ['Tab', 'Escape', 'ArrowDown', 'Home', 'PageUp', 'F6']) {
      press('touch');
      key(name);
      expect(touched(), name).toBe(false);
    }
  });
});
