// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The new look's switch: off by default, kept in this browser, set on the root. */
import { beforeEach, describe, expect, it } from 'vitest';
import { applyPaperLook, getPaperLook, setPaperLook } from '../../src/app/appearance';

const look = (): string | null => document.documentElement.getAttribute('data-look');

beforeEach(() => {
  localStorage.clear();
  applyPaperLook();
});

describe('the new look', () => {
  it('is off until it is chosen', () => {
    expect(getPaperLook()).toBe(false);
    expect(look()).toBeNull();
  });

  it('is applied at once, kept, and can be turned off again', () => {
    setPaperLook(true);
    expect(look()).toBe('paper');
    document.documentElement.removeAttribute('data-look');
    applyPaperLook();
    expect(look()).toBe('paper');
    setPaperLook(false);
    expect(getPaperLook()).toBe(false);
    expect(look()).toBeNull();
  });
});
