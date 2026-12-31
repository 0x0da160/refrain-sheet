// SPDX-License-Identifier: MIT
import Encoding from 'encoding-japanese';
import { describe, expect, it } from 'vitest';
import {
  decodeBytes,
  decodesCleanly,
  detectEncoding,
  encodeText,
  findUnrepresentableChars,
  hasUtf8Bom,
  replaceUnrepresentableChars,
  UTF8_BOM,
  type EncodingId,
} from '../../../src/core/csv/encoding';
import { concat, doc, enc, utf8 } from '../../support/helpers';

describe('encoding detection', () => {
  it('detects a UTF-8 BOM reliably', () => {
    const detected = detectEncoding(concat(UTF8_BOM, utf8('a,b\n')));
    expect(detected).toMatchObject({ encoding: 'utf-8', hasBom: true, uncertain: false });
    expect(hasUtf8Bom(concat(UTF8_BOM))).toBe(true);
    expect(hasUtf8Bom(utf8('abc'))).toBe(false);
  });

  it('validates UTF-8 strictly', () => {
    expect(detectEncoding(utf8('名前,値\n'))).toMatchObject({ encoding: 'utf-8', hasBom: false });
  });

  /** The UTF-8 bytes of `text` with the last byte of its first `ch` missing. */
  const withCut = (text: string, ch: string): Uint8Array => {
    const end = utf8(text.slice(0, text.indexOf(ch) + ch.length)).length;
    const bytes = utf8(text);
    return concat(bytes.subarray(0, end - 1), bytes.subarray(end));
  };

  it.each([
    ['among Japanese text', withCut('番号,市区町村\n1,大阪府堺市\n2,北海道札幌市\n', '堺')],
    [
      'in a file that is mostly ASCII',
      withCut(`id,city\n${'1,abc\n'.repeat(500)}${'2,大阪\n'.repeat(9)}`, '大'),
    ],
    ['at the end of the file', withCut('番号,市区町村\n1,大阪府堺市\n2,北海道札幌', '幌')],
    ['among letters with accents', withCut(`nom\n${'é\nà\n'.repeat(20)}ê\n`, 'ê')],
    ['after more than one part of a long file', withCut(`${'大阪,1\n'.repeat(150_000)}札\n`, '札')],
    ['among few characters that no other encoding has', withCut('都市,堺', '堺')],
  ])('detects UTF-8 with a character cut in half %s', (_, bytes) => {
    expect(decodesCleanly(bytes, 'utf-8')).toBe(false);
    expect(detectEncoding(bytes)).toEqual({
      encoding: 'utf-8',
      hasBom: false,
      uncertain: false,
      unsupportedCandidate: null,
    });
  });

  it.each(['shift_jis', 'euc-jp'] as const)('takes no %s text for broken UTF-8', (encoding) => {
    for (const text of [
      '東京',
      '大阪府',
      '佐藤,鈴木',
      'ひらがな',
      'カタカナ,漢字',
      '積み上げ',
      '赤石井松',
      '田吉高森',
      '遙か,瑤子,凜',
      'ﾃﾞｰﾀ',
      'ｻﾄｳ ﾀﾛｳ,ｽｽﾞｷ ﾊﾅｺ',
    ]) {
      const bytes = enc(`id,name\n${text}\n`, encoding);
      expect(detectEncoding(bytes).encoding, text).not.toBe('utf-8');
    }
  });

  it('detects Shift_JIS', () => {
    expect(detectEncoding(enc('日本語の長いテキスト,カタカナ,ひらがな\n', 'shift_jis')).encoding).toBe(
      'shift_jis',
    );
  });

  it('detects EUC-JP', () => {
    expect(detectEncoding(enc('日本語の長いテキスト,漢字とかな\n', 'euc-jp')).encoding).toBe('euc-jp');
  });

  it('flags ISO-2022-JP as an unsupported candidate', () => {
    const jis = new Uint8Array([0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x1b, 0x28, 0x42, 0x0a, 0x80]);
    const detected = detectEncoding(jis);
    expect(detected.unsupportedCandidate).toBe('ISO-2022-JP');
    expect(detected.uncertain).toBe(true);
  });

  it('presents CP932 as the candidate when detection is uncertain', () => {
    const junk = new Uint8Array([0xff, 0xff, 0xff, 0xff]);
    const detected = detectEncoding(junk);
    expect(detected.encoding).toBe('shift_jis');
    expect(detected.uncertain).toBe(true);
  });
});

describe('a file of more than a megabyte, which is looked at in parts', () => {
  /** What the library says of all of the bytes at once, and what is made of it. */
  const MEANING = {
    SJIS: { encoding: 'shift_jis', uncertain: false, unsupportedCandidate: null },
    EUCJP: { encoding: 'euc-jp', uncertain: false, unsupportedCandidate: null },
    UNICODE: { encoding: 'shift_jis', uncertain: true, unsupportedCandidate: 'UTF-16/UTF-32' },
    BINARY: { encoding: 'shift_jis', uncertain: true, unsupportedCandidate: null },
  } as const;
  const MEGABYTE = 1024 * 1024;

  /** Lines of `text` in `encoding`, somewhat more than a megabyte of them. */
  function many(text: string, encoding: EncodingId): Uint8Array {
    const line = enc(text, encoding);
    const count = Math.ceil((1.1 * MEGABYTE) / line.length);
    const bytes = new Uint8Array(line.length * count);
    for (let i = 0; i < count; i++) {
      bytes.set(line, i * line.length);
    }
    return bytes;
  }

  const SJIS = many('日本語の長いテキスト,カタカナ,ひらがな\n', 'shift_jis');
  const EUC = many('日本語の長いテキスト,漢字とかな\n', 'euc-jp');
  /** Half-width katakana in Shift_JIS, whose bytes are kanji in EUC-JP. */
  const EITHER = many('ｱｲ,ｴｵ\n', 'shift_jis');

  it.each([
    ['SJIS', 'Shift_JIS', SJIS],
    ['EUCJP', 'EUC-JP', EUC],
    ['EUCJP', 'EUC-JP with lines that end with a CR', many('日本語,漢字とかな\r', 'euc-jp')],
    ['EUCJP', 'EUC-JP without a line break', many('日本語,漢字とかな,', 'euc-jp')],
    ['SJIS', 'Shift_JIS without a line break', many('日本語,カタカナ,', 'shift_jis')],
    ['EUCJP', 'text that could be either to its end', EITHER],
    ['SJIS', 'text that could be either, and then is Shift_JIS', concat(EITHER, SJIS)],
    ['EUCJP', 'text that could be either, and then is EUC-JP', concat(EITHER, EUC)],
    ['UNICODE', 'Shift_JIS, and then EUC-JP', concat(SJIS, EUC)],
    ['UNICODE', 'EUC-JP that ends in half a character', concat(EUC, enc('東', 'euc-jp').subarray(0, 1))],
    ['BINARY', 'Shift_JIS with a zero byte near its end', concat(SJIS, enc('あ\0あ', 'shift_jis'))],
    ['SJIS', 'Shift_JIS with an escape character', concat(SJIS, utf8('\x1b$B\n'), SJIS)],
  ] as const)('is %s when it is %s', (name, _what, bytes) => {
    expect(Encoding.detect(bytes)).toBe(name);
    expect(detectEncoding(bytes)).toEqual({ ...MEANING[name], hasBom: false });
  });

  it('is clean when a character lies across two of the parts', () => {
    // The first part ends after 1, 2 and 3 of the 4 bytes of a character.
    for (const before of [1, 2, 3]) {
      const bytes = utf8(`${'x'.repeat(MEGABYTE - before)}😀,東京\n`);
      expect(doc(bytes).hasUndecodableAnywhere()).toBe(false);
      expect(detectEncoding(bytes)).toMatchObject({ encoding: 'utf-8', uncertain: false });
    }
  });

  it('is not clean when a character is cut at the end of the file or between two parts', () => {
    const cutAtEnd = utf8(`${'x\n'.repeat(MEGABYTE / 2)}東`).subarray(0, -1);
    const cutBetween = utf8(`${'大阪\n'.repeat(20)}${'x'.repeat(MEGABYTE - 142)}東京\n`);
    expect(doc(cutAtEnd, { encoding: 'utf-8' }).hasUndecodableAnywhere()).toBe(true);
    expect(doc(cutBetween).hasUndecodableAnywhere()).toBe(false);
    const broken = concat(cutBetween.subarray(0, MEGABYTE), cutBetween.subarray(MEGABYTE + 1));
    expect(doc(broken, { encoding: 'utf-8' }).hasUndecodableAnywhere()).toBe(true);
  });
});

describe('decode / encode round-trips', () => {
  it.each(['utf-8', 'shift_jis', 'euc-jp'] as const)('%s round-trips Japanese text', (encoding) => {
    const original = '名前,住所,カタカナ、句読点。ABC 123';
    expect(decodeBytes(encodeText(original, encoding), encoding)).toBe(original);
  });

  it('reports undecodable sequences', () => {
    expect(decodesCleanly(new Uint8Array([0xff, 0xfe]), 'utf-8')).toBe(false);
    expect(decodesCleanly(utf8('ok'), 'utf-8')).toBe(true);
  });

  it('reuses one decoder per encoding without leaking state across interleaved calls', () => {
    // decodeBytes/decodesCleanly are called once per field on every document
    // load and save, so the decoder instances are cached and reused; this
    // exercises that the reused decoders never carry state between calls.
    expect(decodeBytes(utf8('a'), 'utf-8')).toBe('a');
    expect(decodeBytes(enc('あ', 'shift_jis'), 'shift_jis')).toBe('あ');
    expect(decodeBytes(enc('か', 'euc-jp'), 'euc-jp')).toBe('か');
    expect(decodeBytes(utf8('b'), 'utf-8')).toBe('b');
    expect(decodesCleanly(new Uint8Array([0xff, 0xfe]), 'utf-8')).toBe(false);
    expect(decodeBytes(utf8('c'), 'utf-8')).toBe('c');
    expect(decodesCleanly(utf8('ok'), 'utf-8')).toBe(true);
  });
});

describe('unrepresentable characters', () => {
  it('UTF-8 can represent everything', () => {
    expect(findUnrepresentableChars('😀日本語\u{1F984}', 'utf-8')).toEqual([]);
  });

  it('CP932 cannot represent emoji', () => {
    expect(findUnrepresentableChars('a😀b', 'shift_jis')).toEqual(['😀']);
  });

  it('replacement uses numeric character references and counts occurrences', () => {
    const result = replaceUnrepresentableChars('😀a😀', 'shift_jis');
    expect(result.text).toBe('&#128512;a&#128512;');
    expect(result.count).toBe(2);
  });

  it('representable text is returned untouched', () => {
    const result = replaceUnrepresentableChars('日本語', 'shift_jis');
    expect(result).toEqual({ text: '日本語', count: 0 });
  });
});
