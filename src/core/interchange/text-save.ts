// SPDX-License-Identifier: MIT
/**
 * Saving an edited text file so that only what was edited changes. The lines
 * of the new text are matched with those of the file, and a line that is
 * still there is copied as bytes: with its own line ending, and with bytes
 * that are no character. Only new text is encoded.
 *
 * The editor gives back plain text, so this goes by what the lines say: of
 * two lines that read the same, it cannot tell which one was deleted.
 */
import { matchSameNow } from '../compare/sequence';
import { encodeText, isUtf16, type EncodingId } from '../csv/encoding';

/** A part of a file to write: bytes copied from the file as it was, or text to encode. */
export type TextPart = Uint8Array | string;

const LF = 10;
const CR = 13;

/** Where the lines of a file stand in its bytes. */
interface LineBounds {
  /** Per line, where it starts. */
  starts: number[];
  /** Per line, where its text ends and its line ending starts. */
  ends: number[];
}

/**
 * Cuts the bytes into lines. In every supported encoding a CR or LF is a line
 * break wherever it stands, also after half a character, so these are the
 * lines the decoded text has.
 */
function lineBounds(bytes: Uint8Array, encoding: EncodingId, from: number): LineBounds {
  const width = isUtf16(encoding) ? 2 : 1;
  const low = encoding === 'utf-16be' ? 1 : 0;
  const isBreak = (at: number, code: number): boolean =>
    bytes[at + low] === code && (width === 1 || bytes[at + 1 - low] === 0);
  const starts = [from];
  const ends: number[] = [];
  for (let at = from; at + width <= bytes.length; at += width) {
    const cr = isBreak(at, CR);
    if (cr || isBreak(at, LF)) {
      ends.push(at);
      if (cr && isBreak(at + width, LF)) at += width;
      starts.push(at + width);
    }
  }
  ends.push(bytes.length);
  return { starts, ends };
}

/** The lines of a file, with the text of each. */
function readLines(
  bytes: Uint8Array,
  encoding: EncodingId,
  from: number,
  decoder: TextDecoder,
): LineBounds & { texts: string[] } {
  const texts = decoder.decode(bytes.subarray(from)).split(/\r\n|\r|\n/);
  return { texts, ...lineBounds(bytes, encoding, from) };
}

const isBetween = (byte: number, low: number, high: number): boolean => byte >= low && byte <= high;

function utf8Length(bytes: Uint8Array, at: number, end: number): number {
  const first = bytes[at];
  const more = first < 0xc2 || first > 0xf4 ? 0 : first < 0xe0 ? 1 : first < 0xf0 ? 2 : 3;
  // After these four, the second byte has a narrower range.
  let low = first === 0xe0 ? 0xa0 : first === 0xf0 ? 0x90 : 0x80;
  let high = first === 0xed ? 0x9f : first === 0xf4 ? 0x8f : 0xbf;
  let length = 1;
  while (length <= more && at + length < end && isBetween(bytes[at + length], low, high)) {
    length++;
    [low, high] = [0x80, 0xbf];
  }
  return length;
}

function utf16Length(bytes: Uint8Array, at: number, end: number, encoding: EncodingId): number {
  const top = at + (encoding === 'utf-16be' ? 0 : 1);
  const isHigh = (bytes[top] & 0xfc) === 0xd8;
  if (end - at < 4) return isHigh ? end - at : Math.min(2, end - at);
  return isHigh && (bytes[top + 2] & 0xfc) === 0xdc ? 4 : 2;
}

function japaneseLength(
  bytes: Uint8Array,
  at: number,
  end: number,
  encoding: EncodingId,
  decoder: TextDecoder,
): number {
  const first = bytes[at];
  if (first < 0x80 || at + 1 === end) return 1;
  if (encoding === 'shift_jis') {
    // Of a pair that is no character, a second byte below 0x80 is read again.
    const leads = isBetween(first, 0x81, 0x9f) || isBetween(first, 0xe0, 0xfc);
    return leads && decoder.decode(bytes.subarray(at, at + 2)).length === 1 ? 2 : 1;
  }
  const leads = first === 0x8e || first === 0x8f || isBetween(first, 0xa1, 0xfe);
  if (!leads || bytes[at + 1] < 0x80) return 1;
  // 0x8F starts a character of three bytes.
  const three = first === 0x8f && isBetween(bytes[at + 1], 0xa1, 0xfe);
  return three && at + 2 < end && bytes[at + 2] >= 0x80 ? 3 : 2;
}

/**
 * How many bytes from `at` a decoder reads as one character, or gives up on
 * as one broken one (https://encoding.spec.whatwg.org/).
 */
function characterLength(
  bytes: Uint8Array,
  at: number,
  end: number,
  encoding: EncodingId,
  decoder: TextDecoder,
): number {
  if (encoding === 'utf-8') return utf8Length(bytes, at, end);
  if (isUtf16(encoding)) return utf16Length(bytes, at, end, encoding);
  return japaneseLength(bytes, at, end, encoding, decoder);
}

/** The file in `bytes` with each of its line endings written as `ending`. All else stays, bytes that are no character too. */
export function withLineEndings(bytes: Uint8Array, encoding: EncodingId, ending: string): Uint8Array {
  const { starts, ends } = lineBounds(bytes, encoding, 0);
  const encoded = encodeText(ending, encoding);
  const last = ends.length - 1;
  const written = new Uint8Array(ends.reduce((sum, end, i) => sum + end - starts[i], last * encoded.length));
  let at = 0;
  ends.forEach((end, i) => {
    written.set(bytes.subarray(starts[i], end), at);
    at += end - starts[i];
    if (i < last) {
      written.set(encoded, at);
      at += encoded.length;
    }
  });
  return written;
}

/** A character, and the bytes of the file it was read from (`from` is -1 for new text). */
interface Token {
  text: string;
  from: number;
  to: number;
}

const BREAK: Token = { text: '\n', from: -1, to: -1 };

/** Collects the parts of the file to write, joining bytes that stood together and texts that follow. */
class PartList {
  readonly parts: TextPart[] = [];
  private from = 0;
  private to = 0;
  private text = '';

  constructor(private readonly bytes: Uint8Array) {}

  copy(from: number, to: number): void {
    if (from === to) return;
    if (this.text !== '' || from !== this.to) {
      this.flush();
      this.from = from;
    }
    this.to = to;
  }

  add(text: string): void {
    if (text === '') return;
    if (this.text === '') this.flush();
    this.text += text;
  }

  flush(): void {
    if (this.text !== '') this.parts.push(this.text);
    else if (this.to > this.from) this.parts.push(this.bytes.subarray(this.from, this.to));
    this.text = '';
    this.from = this.to = -1;
  }
}

/** True when encoding `text` gives back exactly the bytes it was read from. */
function encodesBack(text: string, bytes: Uint8Array, encoding: EncodingId): boolean {
  if (encoding === 'utf-8' || isUtf16(encoding)) {
    return !text.includes('\ufffd');
  }
  const encoded = encodeText(text, encoding);
  return encoded.length === bytes.length && encoded.every((byte, i) => byte === bytes[i]);
}

/**
 * The parts to write so that the file in `bytes` holds `text` (with `\n` line
 * breaks). A new line takes the line ending of the line above it, or `ending`
 * at the top. `from` is the length of the byte-order mark, which is kept.
 */
export function textParts(
  text: string,
  bytes: Uint8Array,
  encoding: EncodingId,
  from: number,
  ending: string,
): TextPart[] {
  const decoder = new TextDecoder(encoding, { ignoreBOM: true });
  const old = readLines(bytes, encoding, from, decoder);
  const lines = text.split('\n');
  const lastOld = old.texts.length - 1;
  const out = new PartList(bytes);
  out.copy(0, from);

  /** The line of the file that the last line ending was copied from. */
  let above = -1;
  const endingOf = (i: number): string =>
    i < 0 ? ending : decoder.decode(bytes.subarray(old.ends[i], old.starts[i + 1]));
  /** Ends new line `j` as line `i` of the file does, or, with -1, as the line above does. */
  const endLine = (j: number, i: number): void => {
    if (j === lines.length - 1) return;
    // The LF of a line left empty after a lone CR would make one CRLF of the two.
    const joins = lines[j] === '' && j > 0 && endingOf(above) === '\r' && i >= 0 && endingOf(i) === '\n';
    if (i >= 0 && i < lastOld && !joins) {
      out.copy(old.ends[i], old.starts[i + 1]);
      above = i;
    } else {
      out.add(endingOf(above));
    }
  };
  const copyLine = (i: number): void => out.copy(old.starts[i], old.ends[i]);

  // Most of the file stands unchanged before and after what was edited.
  const shorter = Math.min(old.texts.length, lines.length);
  let head = 0;
  while (head < shorter && old.texts[head] === lines[head]) head++;
  let tail = 0;
  while (tail < shorter - head && old.texts[lastOld - tail] === lines[lines.length - 1 - tail]) tail++;
  const oldMiddle = old.texts.slice(head, old.texts.length - tail);
  const middle = lines.slice(head, lines.length - tail);
  const pairs = matchSameNow(oldMiddle, middle);

  // A line that was moved, sorted or pasted again is found by what it says.
  const matched = new Set(pairs.map((pair) => pair[1]));
  const wanted = new Set(middle.filter((_, j) => !matched.has(j)));
  const elsewhere = new Map<string, number>();
  if (wanted.size > 0) {
    old.texts.forEach((line, i) => {
      if (wanted.has(line) && !elsewhere.has(line)) elsewhere.set(line, i);
    });
  }

  /** The characters of the file's lines `a0` to `a1`, or null when encoding them gives the same bytes. */
  const readTokens = (a0: number, a1: number): Token[] | null => {
    let special = false;
    for (let i = a0; i < a1 && !special; i++) {
      special = !encodesBack(old.texts[i], bytes.subarray(old.starts[i], old.ends[i]), encoding);
    }
    if (!special) return null;
    const tokens: Token[] = [];
    for (let i = a0; i < a1; i++) {
      for (let at = old.starts[i]; at < old.ends[i];) {
        const to = at + characterLength(bytes, at, old.ends[i], encoding, decoder);
        for (const char of decoder.decode(bytes.subarray(at, to))) {
          tokens.push({ text: char, from: at, to });
          at = to;
        }
      }
      tokens.push(BREAK);
    }
    return tokens;
  };

  /**
   * Whether the bytes of `token` still read as its character before `next`,
   * which did not follow it in the file: half a character may take the first
   * byte of what comes after it.
   */
  const readsAlone = (token: Token, next: Token | undefined): boolean => {
    if (token.text !== '\ufffd' || next?.from === token.to) return true;
    const own = bytes.subarray(token.from, token.to);
    if (!next || next === BREAK) return decoder.decode(own) === token.text;
    const after = next.from < 0 ? encodeText(next.text, encoding) : bytes.subarray(next.from, next.to);
    return decoder.decode(Uint8Array.from([...own, ...after])).startsWith(token.text + next.text);
  };

  /** Writes new lines `b0` to `b1`, which stand where the file has lines `a0` to `a1`. */
  const writeEdited = (a0: number, a1: number, b0: number, b1: number): void => {
    const read = a0 < a1 && b0 < b1 ? readTokens(a0, a1) : null;
    const written: Token[] = [];
    if (read) {
      for (let j = b0; j < b1; j++) {
        if (!elsewhere.has(lines[j])) {
          for (const char of lines[j]) written.push({ text: char, from: -1, to: -1 });
        }
        written.push(BREAK);
      }
      const textOf = (token: Token): string => token.text;
      for (const [i, j] of matchSameNow(read.map(textOf), written.map(textOf))) written[j] = read[i];
    }
    let at = 0;
    for (let j = b0; j < b1; j++) {
      const same = elsewhere.get(lines[j]);
      if (same !== undefined) copyLine(same);
      else if (!read) out.add(lines[j]);
      for (; at < written.length && written[at] !== BREAK; at++) {
        const token = written[at];
        if (token.from >= 0 && readsAlone(token, written[at + 1])) out.copy(token.from, token.to);
        else out.add(token.text);
      }
      at++;
      endLine(j, a0 + j - b0 < a1 ? a0 + j - b0 : -1);
    }
  };

  let i = head;
  let j = head;
  for (let n = 0; n < head; n++) {
    copyLine(n);
    endLine(n, n);
  }
  for (const pair of [...pairs, [oldMiddle.length, middle.length]]) {
    const [a, b] = [pair[0] + head, pair[1] + head];
    writeEdited(i, a, j, b);
    if (a < old.texts.length && b < lines.length) {
      copyLine(a);
      endLine(b, a);
    }
    [i, j] = [a + 1, b + 1];
  }
  for (; i <= lastOld; i++, j++) {
    copyLine(i);
    endLine(j, i);
  }
  out.flush();
  return out.parts;
}
