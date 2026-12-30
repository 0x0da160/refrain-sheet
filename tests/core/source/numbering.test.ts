// SPDX-License-Identifier: MIT
/** The numbers of Edit > Lines > Insert Numbers… (`src/core/source/numbering.ts`). */
import { describe, expect, it } from 'vitest';
import { numbersFrom } from '../../../src/core/source/numbering';

describe('numbersFrom', () => {
  it('counts on by the step', () => {
    expect(numbersFrom('1', 1, 3)).toEqual(['1', '2', '3']);
    expect(numbersFrom('10', 5, 3)).toEqual(['10', '15', '20']);
    expect(numbersFrom('1', -1, 3)).toEqual(['1', '0', '-1']);
    expect(numbersFrom('5', 0, 2)).toEqual(['5', '5']);
  });

  it('keeps leading zeros, and goes past them', () => {
    expect(numbersFrom('008', 1, 3)).toEqual(['008', '009', '010']);
    expect(numbersFrom('09', 45, 3)).toEqual(['09', '54', '99']);
    expect(numbersFrom('099', 1, 2)).toEqual(['099', '100']);
    expect(numbersFrom('99', 1, 2)).toEqual(['99', '100']);
    expect(numbersFrom('0', 1, 2)).toEqual(['0', '1']);
  });

  it('counts the last number of a text, and keeps the rest', () => {
    expect(numbersFrom('No.9) ', 1, 2)).toEqual(['No.9) ', 'No.10) ']);
    expect(numbersFrom('2026年1月', 1, 2)).toEqual(['2026年1月', '2026年2月']);
    expect(numbersFrom('第１回', 1, 2)).toEqual(['第１回', '第２回']);
    expect(numbersFrom('第０９回', 1, 2)).toEqual(['第０９回', '第１０回']);
  });

  it('takes a minus only where it can be no hyphen', () => {
    expect(numbersFrom('-1', 1, 3)).toEqual(['-1', '0', '1']);
    expect(numbersFrom('A-1', 1, 2)).toEqual(['A-1', 'A-2']);
  });

  it('is exact for long numbers', () => {
    expect(numbersFrom('9007199254740993', 1, 2)).toEqual(['9007199254740993', '9007199254740994']);
  });

  it('has nothing to count without a number', () => {
    expect(numbersFrom('abc', 1, 3)).toBeNull();
    expect(numbersFrom('', 1, 3)).toBeNull();
  });
});
