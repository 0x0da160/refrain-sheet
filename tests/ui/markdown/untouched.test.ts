// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** A formatted document that has just opened shows no tools until the reader takes hold of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdUntouched } from '../../../src/ui/markdown/untouched';
import { formattedSheet } from '../../support/markdown-sheet';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.textContent = '';
});

const move = (element: HTMLElement, x: number) =>
  element.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: 5, bubbles: true }));
const isHeld = (element: HTMLElement) => element.dataset.untouched !== undefined;

describe('a document that has just opened', () => {
  it('is held until the pointer really moves, past the press that opened it', () => {
    const page = document.createElement('div');
    holdUntouched(page);
    move(page, 10);
    move(page, 40); // still the press that opened it
    expect(isHeld(page)).toBe(true);
    vi.advanceTimersByTime(500);
    move(page, 40);
    expect(isHeld(page)).toBe(true);
    move(page, 41);
    expect(isHeld(page)).toBe(false);
  });

  it('is let go of by the first move to it after that', () => {
    const page = document.createElement('div');
    holdUntouched(page);
    vi.advanceTimersByTime(500);
    move(page, 10);
    expect(isHeld(page)).toBe(false);
  });

  it.each(['pointerdown', 'keydown', 'focusin'])('is let go of at once by %s', (type) => {
    const page = document.createElement('div');
    holdUntouched(page);
    page.dispatchEvent(new Event(type));
    expect(isHeld(page)).toBe(false);
  });

  it('has no block that is being edited', async () => {
    vi.useRealTimers();
    const { view } = await formattedSheet('# Title\n\nText\n');
    expect(view.element.querySelector('[data-untouched]')).not.toBeNull();
    expect(view.element.contains(document.activeElement)).toBe(false);
  });
});
