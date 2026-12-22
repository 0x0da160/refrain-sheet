// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The look and its colours: defaults, what is kept in this browser, and what is set on the root. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyAppearance,
  getPalette,
  getPreviousLook,
  PALETTES,
  paletteLabelKey,
  setAppearance,
} from '../../src/app/appearance';
import { forgetRetiredPreferences } from '../../src/app/retired-prefs';
import en from '../../src/locales/en.json';

const root = document.documentElement;
const attributes = (): [string | null, string | null] => [
  root.getAttribute('data-look'),
  root.getAttribute('data-palette'),
];

beforeEach(() => {
  localStorage.clear();
  applyAppearance();
});

describe('the look and its colours', () => {
  it('is the paper look in its quiet colours until something else is chosen', () => {
    expect(getPreviousLook()).toBe(false);
    expect(getPalette()).toBe('calm');
    expect(attributes()).toEqual(['paper', null]);
  });

  it('applies a palette at once and keeps it', () => {
    setAppearance(false, 'sky');
    expect(attributes()).toEqual(['paper', 'sky']);
    root.removeAttribute('data-palette');
    applyAppearance();
    expect(attributes()).toEqual(['paper', 'sky']);
    setAppearance(false, 'calm');
    expect(attributes()).toEqual(['paper', null]);
    expect(localStorage).toHaveLength(0);
  });

  it('keeps the look before it for whoever chooses it, without its palettes', () => {
    setAppearance(true, 'violet');
    expect(attributes()).toEqual([null, null]);
    expect(getPreviousLook()).toBe(true);
    // Back to the current look, the colours chosen before are still there.
    setAppearance(false, getPalette());
    expect(attributes()).toEqual(['paper', 'violet']);
  });

  it('shows a look without storing it, and reads an unknown palette as the default', () => {
    applyAppearance(false, 'leaf');
    expect(attributes()).toEqual(['paper', 'leaf']);
    expect(getPalette()).toBe('calm');
    localStorage.setItem('refrain-csv-html.palette', 'neon');
    expect(getPalette()).toBe('calm');
  });

  it('names every palette', () => {
    for (const id of PALETTES) {
      expect(en).toHaveProperty([paletteLabelKey(id)]);
    }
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
    expect(attributes()).toEqual(['paper', null]);
  });
});
