// SPDX-License-Identifier: MIT
/** What the build does to the scripts it writes: data packed small, and nothing past ASCII. */
import { describe, expect, it } from 'vitest';
import { toAsciiScript } from '../../scripts/lib/ascii-script.mjs';
import { embeddedBinary, packedCatalogs } from '../../scripts/lib/packed-data.mjs';

describe('packedCatalogs', () => {
  it('writes the keys once and the texts of each language in their order', () => {
    const packed = packedCatalogs(['{"a":"A","b":"B"}', '{"b":"い","a":"あ"}']);
    expect(JSON.parse(packed.toString())).toEqual([
      ['a', 'b'],
      ['A', 'B'],
      ['あ', 'い'],
    ]);
  });

  it('refuses languages with different keys, so no text can go missing', () => {
    expect(() => packedCatalogs(['{"a":"A","b":"B"}', '{"a":"あ"}'])).toThrow('"b"');
    expect(() => packedCatalogs(['{"a":"A"}', '{"a":"あ","c":"う"}'])).toThrow('"c"');
  });
});

describe('embeddedBinary', () => {
  it('reads the payload of a generated module', () => {
    expect([...embeddedBinary("export const X_BASE64 =\n  'AGFzbQ==';\n")]).toEqual([0, 0x61, 0x73, 0x6d]);
  });

  it('refuses a module without one', () => {
    expect(() => embeddedBinary('export const X = 1;')).toThrow('src/generated/');
  });
});

describe('toAsciiScript', () => {
  it('means the same as before in a string, a template, a regular expression and a name', () => {
    const script = '({ s: "é漢😀", t: `が${1}`, r: /^[ぁ-ん😀]+$/u.test("あ😀"), 名: 1 })';
    const ascii = toAsciiScript(script);
    expect([...ascii].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    // eslint-disable-next-line no-eval -- runs the literal above, to compare what both spellings mean
    const run = (code: string): unknown => (0, eval)(code);
    expect(run(ascii)).toEqual({ s: 'é漢😀', t: 'が1', r: true, 名: 1 });
  });

  it('refuses a raw template that would keep the escape', () => {
    expect(() => toAsciiScript('String.raw`\\d円`')).toThrow('String.raw');
    expect(toAsciiScript('String.raw`\\d` + "円"')).toBe('String.raw`\\d` + "\\u5186"');
  });
});
