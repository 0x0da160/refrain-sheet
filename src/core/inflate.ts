// SPDX-License-Identifier: MIT
/**
 * Raw DEFLATE (RFC 1951) decompression in plain TypeScript, for the app's own
 * packed data in a browser without `DecompressionStream` (Safari before 16.4,
 * Firefox before 113): the data holds the Rust core, which reads DEFLATE
 * everywhere else. Input is data the build made, so a broken stream is an
 * error, not a case to report.
 */

/** The shortest length, and how many bits add to it, of the length symbols 257 to 285. */
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195,
  227, 258,
];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
/** The shortest distance of each distance symbol; symbol n > 1 has (n >> 1) - 1 bits to add. */
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097,
  6145, 8193, 12289, 16385, 24577,
];
/** The order a block gives the lengths of its code-length codes in. */
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const MAX_CODE_BITS = 15;

/** A Huffman code: for each value of the next bits, `symbol << 4 | length of its code`. */
type Code = Uint16Array;

/** The canonical Huffman code with these code lengths (0: the symbol is not used). */
function buildCode(lengths: Uint8Array): Code {
  const longest = lengths.reduce((most, length) => Math.max(most, length), 1);
  const table = new Uint16Array(1 << longest);
  let code = 0;
  for (let length = 1; length <= longest; length++) {
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      if (lengths[symbol] !== length) continue;
      // The first bit of a code is the lowest bit read, so its place in the table is the code mirrored.
      let place = 0;
      for (let bit = 0; bit < length; bit++) {
        place |= ((code >> bit) & 1) << (length - 1 - bit);
      }
      for (let at = place; at < table.length; at += 1 << length) {
        table[at] = (symbol << 4) | length;
      }
      code++;
    }
    code <<= 1;
  }
  return table;
}

/** Reads a stream bit by bit, lowest bit first. */
class BitReader {
  private at = 0;
  private held = 0;
  private count = 0;

  constructor(private readonly bytes: Uint8Array) {}

  private hold(count: number): void {
    while (this.count < count) {
      // Zeros past the end: the last code is looked up with 15 bits, however short it is.
      // That takes two bytes at most, so a third means that the data was cut short.
      if (this.at > this.bytes.length + 1) throw new Error('inflate: the data ends early');
      this.held |= (this.at < this.bytes.length ? this.bytes[this.at] : 0) << this.count;
      this.at++;
      this.count += 8;
    }
  }

  private drop(count: number): void {
    this.held >>>= count;
    this.count -= count;
  }

  bits(count: number): number {
    this.hold(count);
    const value = this.held & ((1 << count) - 1);
    this.drop(count);
    return value;
  }

  symbol(code: Code): number {
    this.hold(MAX_CODE_BITS);
    const entry = code[this.held & (code.length - 1)];
    if (entry === 0) throw new Error('inflate: no such code');
    this.drop(entry & 15);
    return entry >> 4;
  }

  /** The bytes of a stored block, which starts at the next whole byte with its length twice. */
  stored(): Uint8Array {
    this.at -= this.count >> 3;
    this.held = 0;
    this.count = 0;
    const length = this.bytes[this.at] | (this.bytes[this.at + 1] << 8);
    const start = this.at + 4;
    this.at = start + length;
    return this.bytes.subarray(start, this.at);
  }
}

/** The codes for literals and lengths, and for distances, that a block of type 1 always has. */
function fixedCodes(): [Code, Code] {
  const lengths = new Uint8Array(288).fill(8);
  lengths.fill(9, 144, 256);
  lengths.fill(7, 256, 280);
  return [buildCode(lengths), buildCode(new Uint8Array(30).fill(5))];
}

/** The same two codes as a block of type 2 writes them at its start. */
function readCodes(input: BitReader): [Code, Code] {
  const literals = input.bits(5) + 257;
  const distances = input.bits(5) + 1;
  const given = input.bits(4) + 4;
  const codeLengths = new Uint8Array(19);
  for (let i = 0; i < given; i++) {
    codeLengths[CODE_LENGTH_ORDER[i]] = input.bits(3);
  }
  const code = buildCode(codeLengths);
  const lengths = new Uint8Array(literals + distances);
  for (let at = 0; at < lengths.length;) {
    const symbol = input.symbol(code);
    if (symbol < 16) {
      lengths[at++] = symbol;
      continue;
    }
    // 16 repeats the length before it, 17 and 18 a run of zeros.
    const value = symbol === 16 ? lengths[at - 1] : 0;
    const times = symbol === 16 ? 3 + input.bits(2) : symbol === 17 ? 3 + input.bits(3) : 11 + input.bits(7);
    lengths.fill(value, at, at + times);
    at += times;
  }
  return [buildCode(lengths.subarray(0, literals)), buildCode(lengths.subarray(literals))];
}

/** `packed` decompressed; `size` is how many bytes that gives. */
export function inflate(packed: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const input = new BitReader(packed);
  const out = new Uint8Array(size);
  let at = 0;
  let last = false;
  while (!last) {
    last = input.bits(1) === 1;
    const type = input.bits(2);
    if (type === 0) {
      const stored = input.stored();
      out.set(stored, at);
      at += stored.length;
      continue;
    }
    const [literalCode, distanceCode] = type === 1 ? fixedCodes() : readCodes(input);
    for (let symbol = input.symbol(literalCode); symbol !== 256; symbol = input.symbol(literalCode)) {
      if (symbol < 256) {
        out[at++] = symbol;
        continue;
      }
      const length = LENGTH_BASE[symbol - 257] + input.bits(LENGTH_BITS[symbol - 257]);
      const step = input.symbol(distanceCode);
      const distance = DISTANCE_BASE[step] + input.bits(step > 1 ? (step >> 1) - 1 : 0);
      // Byte by byte: a match may reach into what it is writing.
      for (const end = at + length; at < end; at++) {
        out[at] = out[at - distance];
      }
    }
  }
  if (at !== size) throw new Error(`inflate: ${at} bytes, not the ${size} expected`);
  return out;
}
