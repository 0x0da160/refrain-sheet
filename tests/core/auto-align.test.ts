// SPDX-License-Identifier: MIT
/**
 * The automatic alignment of a cell that sets none (the design system's grid
 * conventions): numbers and dates on the right, TRUE/FALSE and errors in the
 * middle, other text on the left. A number is what the status bar's sum,
 * sorting and formulas count as one.
 */
import { describe, expect, it } from 'vitest';
import { autoAlign, autoAlignText } from '../../src/core/auto-align';

describe('autoAlign', () => {
  it('puts a number on the right, as the app counts one', () => {
    for (const text of ['12', '-3.5', ' 42 ', '1e3', '0.25', '007']) {
      expect(autoAlignText(text), text).toBe('right');
    }
    // Not numbers to the app: a thousands comma, a percent sign, a currency symbol.
    for (const text of ['1,234', '12%', '$5', 'Infinity', 'abc', '']) {
      expect(autoAlignText(text), text).toBe('left');
    }
  });

  it('puts a date on the right, with or without a time of day', () => {
    for (const text of [
      '2026-12-08',
      '2026/12/8',
      '2024-02-29',
      '2026-12-08 10:30',
      '2026-12-08T10:30:15.5Z',
      '2026-12-08T10:30+09:00',
      '2026年12月8日',
      '2026年12月8日 9:05',
    ]) {
      expect(autoAlignText(text), text).toBe('right');
    }
    for (const text of ['2026-13-01', '2025-02-29', '2026-12/08', '2026-12-08 noon', '12/08/2026', 'Dec 8']) {
      expect(autoAlignText(text), text).toBe('left');
    }
  });

  it('follows a formula result by its type: TRUE/FALSE and errors in the middle', () => {
    expect(autoAlign({ type: 'number', value: 3 })).toBe('right');
    expect(autoAlign({ type: 'string', value: '3' })).toBe('left');
    expect(autoAlign({ type: 'string', value: '2026-12-08' })).toBe('right');
    expect(autoAlign({ type: 'boolean', value: true })).toBe('center');
    expect(autoAlign({ type: 'error', code: '#DIV/0!' })).toBe('center');
    expect(autoAlign({ type: 'empty' })).toBe('left');
  });
});
