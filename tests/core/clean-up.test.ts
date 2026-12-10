// SPDX-License-Identifier: MIT
/**
 * The Data > Clean Up Values transforms (`src/core/clean-up.ts`): each is a
 * pure function of one value that leaves anything it does not apply to
 * exactly as it was.
 */
import { describe, expect, it } from 'vitest';
import {
  convertWidth,
  digitsOnlyLength,
  makeCleaner,
  removeLineBreaks,
  zeroPad,
  type CleanUpOptions,
} from '../../src/core/clean-up';

function clean(options: CleanUpOptions, value: string): string {
  const cleaner = makeCleaner(options);
  if (!cleaner.ok) throw new Error(`cannot clean: ${cleaner.error}`);
  return cleaner.clean(value);
}

describe('trim', () => {
  it('removes half-width and full-width spaces, tabs and line breaks at either end only', () => {
    expect(clean({ tool: 'trim' }, '  山田　太郎　\t\r\n')).toBe('山田　太郎');
    expect(clean({ tool: 'trim' }, 'a  b')).toBe('a  b');
    expect(clean({ tool: 'trim' }, '　 ')).toBe('');
    expect(clean({ tool: 'trim' }, ' x ')).toBe('x');
  });
});

describe('character width', () => {
  it('makes letters, digits, symbols and spaces half-width, and katakana full-width', () => {
    expect(convertWidth('ＡＢＣ　１２３－４５！', 'half', 'full')).toBe('ABC 123-45!');
    expect(convertWidth('ﾔﾏﾀﾞ ﾀﾛｳ', 'half', 'full')).toBe('ヤマダ タロウ');
  });

  it('joins a half-width kana and its sound mark into one character', () => {
    expect(convertWidth('ｶﾞｷﾞｸﾞｹﾞｺﾞ', 'keep', 'full')).toBe('ガギグゲゴ');
    expect(convertWidth('ﾊﾟﾋﾟﾌﾟﾍﾟﾎﾟ ﾊﾞﾋﾞ ｳﾞ', 'keep', 'full')).toBe('パピプペポ バビ ヴ');
    expect(convertWidth('ｯｬｭｮｰ･｢｣｡､', 'keep', 'full')).toBe('ッャュョー・「」。、');
    // A sound mark after a kana that does not take it stays a separate mark.
    expect(convertWidth('ｱﾞﾜﾞﾟ', 'keep', 'full')).toBe('ア゛ワ゛゜');
  });

  it('splits a voiced kana into the half-width kana and its mark, keeping Japanese punctuation', () => {
    expect(convertWidth('ガッコウ・パン「ヴ」。', 'keep', 'half')).toBe('ｶﾞｯｺｳ･ﾊﾟﾝ「ｳﾞ」。');
  });

  it('makes letters, digits, symbols and spaces full-width', () => {
    expect(convertWidth('A-1 b~', 'full', 'keep')).toBe('Ａ－１　ｂ～');
  });

  it('leaves kanji, hiragana and the yen sign alone, and returns the same string when nothing changes', () => {
    expect(convertWidth('漢字ひらがな￥', 'half', 'half')).toBe('漢字ひらがな￥');
    const value = 'abc';
    expect(convertWidth(value, 'half', 'full')).toBe(value);
  });

  it('round-trips every half-width katakana character', () => {
    let half = '';
    for (let code = 0xff61; code <= 0xff9d; code++) half += String.fromCharCode(code);
    const full = convertWidth(half, 'keep', 'full');
    // 。「」、 stay full-width on the way back; everything else returns.
    expect(convertWidth(full, 'keep', 'half')).toBe(`。「」、${half.slice(4)}`);
  });
});

describe('case', () => {
  it('changes half-width and full-width letters', () => {
    expect(clean({ tool: 'case', to: 'upper' }, 'abc ｄｅｆ 123')).toBe('ABC ＤＥＦ 123');
    expect(clean({ tool: 'case', to: 'lower' }, 'ABC ＤＥＦ')).toBe('abc ｄｅｆ');
  });
});

describe('line breaks inside a value', () => {
  it('removes them at the ends and replaces each run inside', () => {
    expect(removeLineBreaks('\r\n東京都\r\n\r\n千代田区\n', '')).toBe('東京都千代田区');
    expect(removeLineBreaks('1 Main St\rSuite 4', ' ')).toBe('1 Main St Suite 4');
    expect(removeLineBreaks('one line', ' ')).toBe('one line');
  });
});

describe('zero padding', () => {
  it('pads only values made of the digits 0 to 9 that are shorter than the digit count', () => {
    expect(zeroPad('123', 5)).toBe('00123');
    expect(zeroPad('00123', 5)).toBe('00123');
    expect(zeroPad('1234567', 5)).toBe('1234567');
    for (const value of ['', '-12', '1.5', '12a', '１２', '123-45', ' 12']) {
      expect(zeroPad(value, 5)).toBe(value);
    }
  });

  it('measures digits-only values', () => {
    expect(digitsOnlyLength('0042')).toBe(4);
    expect(digitsOnlyLength('42 ')).toBe(0);
  });

  it('refuses a digit count out of range', () => {
    for (const digits of [0, 31, 2.5, NaN]) {
      expect(makeCleaner({ tool: 'zeroPad', digits })).toMatchObject({
        ok: false,
        error: 'digitsOutOfRange',
      });
    }
  });
});

describe('replace', () => {
  const replace = (find: string, replacement: string, more: Partial<CleanUpOptions> = {}) =>
    ({ tool: 'replace', find, replacement, matchCase: false, regex: false, ...more }) as CleanUpOptions;

  it('replaces every match, as Find and Replace does', () => {
    expect(clean(replace('株式会社', '(株)'), '株式会社A 株式会社B')).toBe('(株)A (株)B');
    expect(clean(replace('abc', 'x'), 'ABC abc')).toBe('x x');
    expect(clean(replace('abc', 'x', { matchCase: true }), 'ABC abc')).toBe('ABC x');
    expect(clean(replace('(\\d{3})(\\d{4})', '$1-$2', { regex: true }), '1000001')).toBe('100-0001');
  });

  it('says why a search cannot run', () => {
    expect(makeCleaner(replace('', 'x'))).toMatchObject({ ok: false, error: 'emptyFind' });
    expect(makeCleaner(replace('(', 'x', { regex: true }))).toMatchObject({
      ok: false,
      error: 'invalidPattern',
    });
    expect(makeCleaner(replace('a'.repeat(1025), 'x'))).toMatchObject({ ok: false, error: 'findTooLong' });
  });
});
