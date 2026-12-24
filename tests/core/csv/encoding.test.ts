// SPDX-License-Identifier: MIT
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
} from '../../../src/core/csv/encoding';
import { concat, enc, utf8 } from '../../support/helpers';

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
