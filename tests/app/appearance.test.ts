// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The look: its default, what is kept in this browser, and what is set on the root. */
import { beforeEach, describe, expect, it } from 'vitest';
import { applyAppearance, getPreviousLook, setPreviousLook } from '../../src/app/appearance';
import { forgetRetiredPreferences } from '../../src/app/retired-prefs';

const look = (): string | null => document.documentElement.getAttribute('data-look');

beforeEach(() => {
  localStorage.clear();
  applyAppearance();
});

describe('the look', () => {
  it('is the paper look until the one before it is chosen', () => {
    expect(getPreviousLook()).toBe(false);
    expect(look()).toBe('paper');
  });

  it('keeps the look before it for whoever chooses it, and goes back', () => {
    setPreviousLook(true);
    expect(look()).toBeNull();
    expect(getPreviousLook()).toBe(true);
    document.documentElement.setAttribute('data-look', 'paper');
    applyAppearance();
    expect(look()).toBeNull();
    setPreviousLook(false);
    expect(look()).toBe('paper');
    expect(localStorage).toHaveLength(0);
  });

  it('shows a look without storing it', () => {
    applyAppearance(true);
    expect(look()).toBeNull();
    expect(getPreviousLook()).toBe(false);
  });
});

describe('retired preferences', () => {
  it('removes what 0.11.0 stored for features that are gone, and nothing else', () => {
    localStorage.setItem('refrain-csv-html.density', 'compact');
    localStorage.setItem('refrain-csv-html.pets', 'true');
    // Saving Settings in 0.11.0 stored "off" here for everyone who had not tried the look.
    localStorage.setItem('refrain-csv-html.paperLook', '0');
    localStorage.setItem('refrain-csv-html.theme', 'dark');
    forgetRetiredPreferences();
    expect(Object.keys(localStorage)).toEqual(['refrain-csv-html.theme']);
    applyAppearance();
    expect(look()).toBe('paper');
  });
});
