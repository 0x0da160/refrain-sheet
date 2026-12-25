// SPDX-License-Identifier: MIT
/** The text of a shape with parts that look different: typed over, set as a whole, and read by character. */
import { describe, expect, it } from 'vitest';
import {
  charLooks,
  insetsValid,
  objectRuns,
  originsOf,
  type TextInsets,
  withObjectText,
  withTextLook,
} from '../../../../src/core/workbook/sheet/object-text';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';

const RED = '#ff0000';

function shape(own: Partial<SheetObject> = {}): SheetObject {
  return { id: 's', name: 's', kind: 'rect', row: 0, col: 0, dx: 0, dy: 0, width: 100, height: 50, ...own };
}

/** Each character of `after`: the one of `before` it comes from, in capitals where it is new. */
const traced = (before: string, after: string): string =>
  originsOf(before, after)
    .map(({ from, isKept }) => (isKept ? before[from] : (before[from] ?? '?').toUpperCase()))
    .join('');

describe('the characters of a text after a change', () => {
  it('stay before and after what is typed, which looks like what it replaces or follows', () => {
    expect(traced('abcdef', 'abXYef')).toBe('abCCef');
    expect(traced('abc', 'abcXY')).toBe('abcCC');
    expect(traced('abc', 'Xabc')).toBe('Aabc');
    expect(traced('abc', 'aXbc')).toBe('aAbc');
    expect(traced('abc', 'ac')).toBe('ac');
    expect(traced('aaa', 'aa')).toBe('aa');
    expect(traced('', 'ab')).toBe('??');
    expect(traced('ab', '')).toBe('');
  });
});

describe('the text of a shape', () => {
  const runs = [{ text: 'one ' }, { text: 'two', bold: true }, { text: ' three', textColor: RED }];
  const mixed = shape({ text: 'one two three', runs, italic: true });

  it('keeps the looks of its parts when it is typed over', () => {
    expect(withObjectText(mixed, 'one twenty three').runs).toEqual([
      { text: 'one ' },
      { text: 'twenty', bold: true },
      { text: ' three', textColor: RED },
    ]);
    expect(withObjectText(mixed, 'one ')).toEqual(shape({ text: 'one ', italic: true }));
    expect(withObjectText(mixed, '')).toEqual(shape({ italic: true }));
    expect(withObjectText(shape(), 'new')).toEqual(shape({ text: 'new' }));
  });

  it('gives one look to all of it, whatever its parts had', () => {
    expect(withTextLook(mixed, 'bold', true)).toEqual(
      shape({
        ...{ text: 'one two three', italic: true, bold: true },
        runs: [{ text: 'one two' }, { text: ' three', textColor: RED }],
      }),
    );
    const double = shape({
      text: 'ab',
      runs: [{ text: 'a', underline: true, doubleUnderline: true }, { text: 'b' }],
    });
    expect(withTextLook(double, 'underline', undefined)).toEqual(shape({ text: 'ab' }));
  });

  it('says how each character looks: as its part, and else as all of the text', () => {
    const looks = charLooks(mixed);
    expect(looks).toHaveLength(13);
    expect(looks[0]).toMatchObject({ italic: true, bold: undefined });
    expect(looks[4]).toMatchObject({ italic: true, bold: true });
    expect(looks[12]).toMatchObject({ italic: true, textColor: RED });
    expect(looks[4]).toBe(looks[6]);
    expect(charLooks(shape())).toEqual([]);
  });

  it('has no parts when they do not spell it', () => {
    expect(objectRuns({ ...mixed, text: 'other' })).toBeNull();
    expect(charLooks({ ...mixed, text: 'other' })).toHaveLength(5);
  });

  it('stays from the edges by four sizes that are not below zero', () => {
    expect(insetsValid([0, 1.5, 2, 1000])).toBe(true);
    for (const bad of [
      [0, 1, 2],
      [0, 1, 2, -1],
      [0, 1, 2, NaN],
      [0, 1, 2, 1001],
      [0, 1, 2, '3'],
    ]) {
      expect(insetsValid(bad as unknown as TextInsets)).toBe(false);
    }
  });
});
