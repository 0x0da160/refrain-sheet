// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getFavoriteColors,
  getRecentColors,
  getSwatchPalette,
  MAX_RECENT_COLORS,
  rememberColor,
  setSwatchPalette,
  toggleFavoriteColor,
} from '../../../src/app/prefs/color';

describe('color picker memory', () => {
  beforeEach(() => localStorage.clear());

  it('keeps recent colors newest first, without repeats, up to the limit', () => {
    rememberColor('#AABBCC');
    rememberColor('#112233');
    rememberColor('#aabbcc');
    expect(getRecentColors()).toEqual(['#aabbcc', '#112233']);
    for (let i = 0; i < MAX_RECENT_COLORS + 3; i++) {
      rememberColor(`#0000${i.toString(16).padStart(2, '0')}`);
    }
    expect(getRecentColors()).toHaveLength(MAX_RECENT_COLORS);
  });

  it('toggles favorites and ignores anything that is not a color', () => {
    expect(toggleFavoriteColor('#123456')).toBe(true);
    expect(toggleFavoriteColor('not a color')).toBe(false);
    expect(getFavoriteColors()).toEqual(['#123456']);
    expect(toggleFavoriteColor('#123456')).toBe(false);
    expect(getFavoriteColors()).toEqual([]);
  });

  it('reads damaged storage as empty', () => {
    localStorage.setItem('refrain-csv-html.recentColors', '{oops');
    localStorage.setItem('refrain-csv-html.favoriteColors', JSON.stringify(['#abc', 1, '#a1b2c3']));
    expect(getRecentColors()).toEqual([]);
    expect(getFavoriteColors()).toEqual(['#a1b2c3']);
  });

  it('shows the standard palette until the vivid one is chosen', () => {
    expect(getSwatchPalette()).toBe('standard');
    setSwatchPalette('vivid');
    expect(getSwatchPalette()).toBe('vivid');
    setSwatchPalette('standard');
    expect(localStorage).toHaveLength(0);
    localStorage.setItem('refrain-csv-html.swatchPalette', 'neon');
    expect(getSwatchPalette()).toBe('standard');
  });
});
