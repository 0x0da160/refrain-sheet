// SPDX-License-Identifier: MIT
/**
 * A large part of the file with a few places of its text replaced.
 *
 * What the archive holds of a part is a run of compressed blocks, and a block
 * says how to make its bytes from themselves and the 32 KB before them. So a
 * block with no change that near stays right in the new part, and only the
 * others are compressed again: saving one changed cell of a worksheet with
 * millions of them compresses about a hundredth of it.
 */
import { newZipPacker } from '../../../csv/engine';
import { sliceTimer } from '../../../scheduler';
import { type Splice, spliced } from '../raw-xml';
import { XmlSink } from '../write/package';
import { type DeflatedEntry, type MadePart, type PackedPart, PIECE } from '../zip';

/** How far back a compressed block can copy from. */
const WINDOW = 1 << 15;

/** The places replaced as offsets of the encoded part, and what is encoded between two of them. */
interface EncodedSource {
  readonly splices: readonly Splice[];
  slice(from: number, to: number): Uint8Array;
}

/** `src` in the `size` bytes the file has it in, or null when it takes another number. */
function encodedSource(src: string, splices: readonly Splice[], size: number): EncodedSource | null {
  const encoder = new TextEncoder();
  if (src.length === size) {
    // One byte for each character: the offsets are the same.
    return { splices, slice: (from, to) => encoder.encode(src.slice(from, to)) };
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  let written = 0;
  const encodeTo = (offset: number): number => {
    const text = src.slice(at, offset);
    const done = encoder.encodeInto(text, bytes.subarray(written));
    // What does not fit is not read, and then the last offset is not the size either.
    at = offset;
    written += done.read === text.length ? done.written : NaN;
    return written;
  };
  const inBytes = splices.map(({ from, to, text }) => ({ from: encodeTo(from), to: encodeTo(to), text }));
  return encodeTo(src.length) === size ? { splices: inBytes, slice: (a, b) => bytes.subarray(a, b) } : null;
}

export class SplicedPart implements MadePart {
  private readonly splices: readonly Splice[];
  private made: Uint8Array | null = null;

  /** `src` with `splices` made to it; `entry` is what the archive holds of `src`, when its blocks are known. */
  constructor(
    private readonly src: string,
    splices: readonly Splice[],
    private readonly entry: DeflatedEntry | null,
  ) {
    this.splices = [...splices].sort((a, b) => a.from - b.from);
  }

  bytes(): Uint8Array {
    if (!this.made) {
      const sink = new XmlSink('');
      spliced(this.src, this.splices).forEach((text) => sink.push(text));
      this.made = sink.bytes();
    }
    return this.made;
  }

  async packed(): Promise<PackedPart | null> {
    const { entry } = this;
    const source = entry && encodedSource(this.src, this.splices, entry.blocks[entry.blocks.length - 1].byte);
    const packer = source && newZipPacker();
    if (!packer) {
      return null;
    }
    const { payload, blocks } = entry;
    const { splices, slice } = source;
    const pieces: Uint8Array[] = [];
    const pause = sliceTimer();
    const encoder = new TextEncoder();
    // Replaced places can be many and short, and are given to the packer together.
    const waiting = new Uint8Array(PIECE);
    let used = 0;
    const flush = async (): Promise<void> => {
      pieces.push(packer.add(waiting.subarray(0, used)));
      used = 0;
      await pause();
    };
    const add = async (bytes: Uint8Array): Promise<void> => {
      for (let at = 0; at < bytes.length;) {
        const some = bytes.subarray(at, at + PIECE - used);
        waiting.set(some, used);
        used += some.length;
        at += some.length;
        if (used === PIECE) {
          await flush();
        }
      }
    };
    const count = blocks.length - 1;
    const changes = changedBlocks(entry, splices);
    let next = 0;
    try {
      for (let from = 0, to = 0; from < count; from = to) {
        while (to < count && changes[to] === changes[from]) to += 1;
        const [start, end] = [blocks[from], blocks[to]];
        if (!changes[from]) {
          await flush();
          const stream = payload.subarray(Math.floor(start.bit / 8), Math.ceil(end.bit / 8));
          const [bits, bytes] = [end.bit - start.bit, end.byte - start.byte];
          pieces.push(packer.copy(stream, start.bit % 8, bits, bytes, start.crc, end.crc, to === count));
          await pause();
          continue;
        }
        let at = start.byte;
        for (; next < splices.length && (splices[next].from < end.byte || to === count); next++) {
          await add(slice(at, splices[next].from));
          await add(encoder.encode(splices[next].text));
          at = splices[next].to;
        }
        await add(slice(at, end.byte));
      }
      await flush();
      pieces.push(packer.finish());
      return { pieces, size: packer.size(), crc: packer.crc() };
    } finally {
      packer.free();
    }
  }
}

/** For each block, whether it has to be compressed again: a place replaced is in it or where it may copy from. */
function changedBlocks({ blocks }: DeflatedEntry, splices: readonly Splice[]): boolean[] {
  let next = 0;
  return blocks.slice(0, -1).map(({ byte, stored }, i) => {
    while (next < splices.length && splices[next].to <= byte - WINDOW) next += 1;
    const isLast = i === blocks.length - 2;
    // One that is not compressed starts at a whole byte, which may be another bit now.
    return stored || (next < splices.length && (isLast || splices[next].from < blocks[i + 1].byte));
  });
}
