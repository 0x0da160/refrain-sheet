// SPDX-License-Identifier: MIT
/** How texts are read aloud: the kana of readings, and which of them a cell still has. */
import { describe, expect, it } from 'vitest';
import {
  inKana,
  kanaFormOf,
  readingForText,
  readingsEqual,
  spokenText,
} from '../../../src/core/formula/text-reading';

describe('kana in one form', () => {
  it.each([
    ['とうきょう', 'トウキョウ', 'とうきょう', 'ﾄｳｷｮｳ'],
    ['ガﾞギﾊﾟー', 'ガ゛ギパー', 'が゛ぎぱー', 'ｶﾞﾞｷﾞﾊﾟｰ'],
    ['ヴァゝヾ', 'ヴァヽヾ', 'ゔぁゝゞ', 'ｳﾞｧヽヾ'],
    ['A 1 漢字', 'A 1 漢字', 'A 1 漢字', 'A 1 漢字'],
  ])('%s', (text, katakana, hiragana, half) => {
    expect(inKana(text, 'katakana')).toBe(katakana);
    expect(inKana(text, 'hiragana')).toBe(hiragana);
    expect(inKana(text, 'half')).toBe(half);
  });

  it('is found from readings that are all in it', () => {
    const of = (...readings: string[]) => kanaFormOf(readings.map((reading) => ({ text: 'x', reading })));
    expect(of('トウ', 'ア')).toBe('katakana');
    expect(of('とう', 'あ')).toBe('hiragana');
    expect(of('ﾄｳ')).toBe('half');
    expect(of('トウ', 'あ')).toBeNull();
    expect(kanaFormOf([{ text: 'x' }])).toBe('katakana');
  });
});

describe('the reading of a cell', () => {
  const parts = [{ text: '東京', reading: 'とうきょう' }, { text: 'タワー' }];

  it('counts while its parts spell the text out', () => {
    expect(readingForText(parts, '東京タワー')).toBe(parts);
    expect(readingForText(parts, '東京')).toBeNull();
    expect(readingForText([{ text: '=A1' }], '=A1')).toBeNull();
    expect(readingForText(undefined, '')).toBeNull();
  });

  it('reads a part without one as itself, in the kana of the others', () => {
    expect(spokenText('東京タワー', parts)).toBe('とうきょうたわー');
    expect(spokenText('東京たわー', null)).toBe('東京タワー');
  });

  it('is the same only part for part', () => {
    expect(readingsEqual(parts, [...parts])).toBe(true);
    expect(readingsEqual(parts, parts.slice(0, 1))).toBe(false);
    expect(readingsEqual(parts, [{ text: '東京' }, parts[1]])).toBe(false);
    expect(readingsEqual(parts, undefined)).toBe(false);
    expect(readingsEqual(undefined, undefined)).toBe(true);
  });
});
