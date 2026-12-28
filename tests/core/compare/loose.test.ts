// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  cellDifference,
  isAmount,
  looksNumeric,
  looseText,
  numericChange,
  styleReason,
  withInvisibleShown,
  withSpacesShown,
} from '../../../src/core/compare/loose';

describe('looseText', () => {
  it.each([
    ['1,480', '1480'],
    ['1480.50', '1480.5'],
    ['10.0', '10'],
    ['ＡＢＣ　１２', 'abc 12'],
    ['  x ', 'x'],
    ['2026/1/5', '2026-01-05'],
    ['2026年1月5日', '2026-01-05'],
    ['2026-01-05T10:20:30Z', '2026-01-05 10:20:30z'],
    ['ab\u200bc', 'abc'],
  ])('%s and %s are the same value', (value, loose) => {
    expect(looseText(value)).toBe(loose);
  });

  it.each([
    // Which part is the month is not known, so the writing is kept.
    ['12/8', '12/8'],
    // A code, not a number.
    ['007.50', '007.50'],
    ['1,48', '1,48'],
    ['2026-13-05', '2026-13-05'],
    ['', ''],
  ])('%s keeps its writing', (value, loose) => {
    expect(looseText(value)).toBe(loose);
  });
});

describe('cellDifference', () => {
  it('tells a value from its writing', () => {
    expect(cellDifference('a', 'a')).toBeNull();
    expect(cellDifference('a', 'b')).toBe('value');
    expect(cellDifference('1,000', '1000')).toBe('style');
    expect(cellDifference('0012', '12')).toBe('zeros');
    expect(cellDifference('0', '')).toBe('value');
  });

  it('says what about the writing differs', () => {
    expect(styleReason('a', 'a ')).toBe('spaces');
    expect(styleReason('a', 'a\u200b')).toBe('invisible');
    expect(styleReason('Ａ', 'A')).toBe('width');
    expect(styleReason('Yes', 'YES')).toBe('case');
    expect(styleReason('2026-01-05', '2026/1/5')).toBe('date');
    expect(styleReason('1,000', '1000')).toBe('separators');
    expect(styleReason('1.0', '1')).toBe('fraction');
  });
});

describe('reading a value', () => {
  it('knows numbers and dates', () => {
    expect(['12', '-1,200.5', '2026/1/5', ' 7 '].every(looksNumeric)).toBe(true);
    expect(['', 'x', '1,2', '12 yen'].some(looksNumeric)).toBe(false);
  });

  it('tells amounts from dates and codes', () => {
    expect(['12', '-1,200.5', '0', '0.5'].every(isAmount)).toBe(true);
    expect(['', 'x', '2026/1/5', '0123'].some(isAmount)).toBe(false);
  });

  it('gives the change between two numbers', () => {
    expect(numericChange('43', '12')).toBe(-31);
    expect(numericChange('1,000', '1000.5')).toBe(0.5);
    expect(numericChange('0.1', '0.3')).toBe(0.2);
    expect(numericChange('007', '8')).toBeNull();
    expect(numericChange('x', '8')).toBeNull();
    expect(numericChange('8', '8.0')).toBeNull();
  });
});

describe('what cannot be seen', () => {
  it('is written out', () => {
    expect(withInvisibleShown('a\u200bb')).toBe('a⟨200B⟩b');
    expect(withSpacesShown(' a b\u3000')).toBe('␣a b␣');
    expect(withSpacesShown('   ')).toBe('␣␣␣');
  });
});
