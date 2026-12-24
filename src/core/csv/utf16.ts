// SPDX-License-Identifier: MIT
/**
 * UTF-16 files as the bytes the CSV engine reads, and back, one to one.
 *
 * The engine (Rust/WASM and its JS fallback) finds delimiters, quotes and
 * line breaks as single ASCII bytes. In UTF-16 those take two bytes, and
 * either byte can also be half of another character. So a UTF-16 file is
 * turned into *table bytes* first: UTF-8, in which every offset, edit and
 * deletion works as in any other file, and a save turns the result back.
 *
 * The two are one to one for every input, so whatever was not edited comes
 * back byte for byte:
 *
 * - The BOM becomes the UTF-8 BOM.
 * - A surrogate without its pair, which UTF-8 has no form for, becomes the
 *   three bytes its number would take (`ED A0 80` to `ED BF BF`). A UTF-8
 *   decoder refuses them, so the cell counts as holding bytes that cannot
 *   be read, as a broken UTF-8 or Shift_JIS file's does.
 * - The last byte of a file cut off in the middle of a unit becomes
 *   {@link CUT_UNIT} and two bytes that hold it: also nothing UTF-8 reads.
 */

/** A file in UTF-16, by the order of the two bytes of a unit. */
export type Utf16Encoding = 'utf-16le' | 'utf-16be';

/** Starts the three table bytes that hold a cut-off last byte. No UTF-8 text has this byte. */
const CUT_UNIT = 0xfe;

/** The bytes a UTF-16 file starts with to say it is one. */
export const UTF16_BOMS: Record<Utf16Encoding, Uint8Array> = {
  'utf-16le': new Uint8Array([0xff, 0xfe]),
  'utf-16be': new Uint8Array([0xfe, 0xff]),
};

/** The table bytes of a UTF-16 file. See the module comment. */
export function utf16ToTableBytes(bytes: Uint8Array, encoding: Utf16Encoding): Uint8Array {
  const lowAt = encoding === 'utf-16le' ? 0 : 1;
  const highAt = 1 - lowAt;
  const units = bytes.length >> 1;
  const unitAt = (i: number): number => bytes[i * 2 + lowAt] | (bytes[i * 2 + highAt] << 8);
  // Three bytes a unit is the most any unit takes (a pair of units takes four).
  const out = new Uint8Array(units * 3 + 3);
  let n = 0;
  for (let i = 0; i < units; i++) {
    const unit = unitAt(i);
    if (unit < 0x80) {
      out[n++] = unit;
    } else if (unit < 0x800) {
      out[n++] = 0xc0 | (unit >> 6);
      out[n++] = 0x80 | (unit & 0x3f);
    } else {
      const next = unit >= 0xd800 && unit < 0xdc00 && i + 1 < units ? unitAt(i + 1) : 0;
      if (next >= 0xdc00 && next < 0xe000) {
        const cp = 0x10000 + ((unit - 0xd800) << 10) + (next - 0xdc00);
        out[n++] = 0xf0 | (cp >> 18);
        out[n++] = 0x80 | ((cp >> 12) & 0x3f);
        out[n++] = 0x80 | ((cp >> 6) & 0x3f);
        out[n++] = 0x80 | (cp & 0x3f);
        i += 1;
      } else {
        out[n++] = 0xe0 | (unit >> 12);
        out[n++] = 0x80 | ((unit >> 6) & 0x3f);
        out[n++] = 0x80 | (unit & 0x3f);
      }
    }
  }
  if (bytes.length % 2 === 1) {
    const last = bytes[bytes.length - 1];
    out[n++] = CUT_UNIT;
    out[n++] = 0x80 | (last >> 4);
    out[n++] = 0x80 | (last & 0x0f);
  }
  return out.slice(0, n);
}

/**
 * The UTF-16 file that `table` stands for: the inverse of
 * {@link utf16ToTableBytes}. `table` is that function's output with ranges of
 * it replaced by UTF-8 text, so it holds nothing else.
 */
export function tableBytesToUtf16(table: Uint8Array, encoding: Utf16Encoding): Uint8Array {
  const lowAt = encoding === 'utf-16le' ? 0 : 1;
  const highAt = 1 - lowAt;
  // A byte becomes at most one unit (ASCII), and longer sequences fewer.
  const out = new Uint8Array(table.length * 2);
  let n = 0;
  const put = (unit: number): void => {
    out[n + lowAt] = unit & 0xff;
    out[n + highAt] = unit >> 8;
    n += 2;
  };
  let i = 0;
  while (i < table.length) {
    const b = table[i];
    if (b < 0x80) {
      put(b);
      i += 1;
    } else if (b === CUT_UNIT) {
      out[n++] = ((table[i + 1] & 0x0f) << 4) | (table[i + 2] & 0x0f);
      i += 3;
    } else if (b < 0xe0) {
      put(((b & 0x1f) << 6) | (table[i + 1] & 0x3f));
      i += 2;
    } else if (b < 0xf0) {
      put(((b & 0x0f) << 12) | ((table[i + 1] & 0x3f) << 6) | (table[i + 2] & 0x3f));
      i += 3;
    } else {
      const cp =
        (((b & 0x07) << 18) |
          ((table[i + 1] & 0x3f) << 12) |
          ((table[i + 2] & 0x3f) << 6) |
          (table[i + 3] & 0x3f)) -
        0x10000;
      put(0xd800 | (cp >> 10));
      put(0xdc00 | (cp & 0x3ff));
      i += 4;
    }
  }
  return out.slice(0, n);
}

/** How much of a file {@link utf16WithoutBom} reads. */
const SNIFF_BYTES = 64 * 1024;

/**
 * The byte order of a UTF-16 file that has no BOM, or null when the bytes do
 * not look like one. Text in the other supported encodings holds no NUL
 * byte, and every ASCII character in UTF-16 (a delimiter, a line break, a
 * digit) has one, always on the same side. Asks for a line break in that
 * form and for one side to have nearly all of them, so a binary file with
 * scattered NUL bytes is not taken for text.
 */
export function utf16WithoutBom(bytes: Uint8Array): Utf16Encoding | null {
  if (bytes.length < 4 || bytes.length % 2 === 1) {
    return null;
  }
  const end = Math.min(bytes.length, SNIFF_BYTES);
  const ascii = { le: 0, be: 0 };
  const breaks = { le: 0, be: 0 };
  for (let i = 0; i + 1 < end; i += 2) {
    const [first, second] = [bytes[i], bytes[i + 1]];
    const side = second === 0 && first !== 0 ? 'le' : first === 0 && second !== 0 ? 'be' : null;
    if (side === null) {
      continue;
    }
    const code = first | second;
    if (code === 0x0a || code === 0x0d) {
      breaks[side] += 1;
    }
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code < 0x7f)) {
      ascii[side] += 1;
    }
  }
  for (const [side, other, encoding] of [
    ['le', 'be', 'utf-16le'],
    ['be', 'le', 'utf-16be'],
  ] as const) {
    if (breaks[side] > 0 && ascii[side] > 10 * ascii[other]) {
      return encoding;
    }
  }
  return null;
}
