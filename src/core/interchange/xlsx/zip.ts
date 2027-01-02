// SPDX-License-Identifier: MIT
/**
 * The ZIP container an `.xlsx` file is: a reader for archives made by any
 * application (STORE and DEFLATE entries, ZIP64 fields, sizes only in the
 * central directory) and a writer whose output depends on nothing but its
 * input (every timestamp is the DOS epoch), so exporting the same document
 * twice gives identical bytes.
 *
 * An archive is untrusted input. Every offset is checked against the file,
 * an entry is decompressed only when it is asked for, never past the size it
 * declares, and its CRC-32 must match.
 */
import {
  crc32Next,
  type DeflateBlock,
  deflateRaw,
  getRsfCodec,
  inflateBlocks,
  inflateRaw,
  newZipPacker,
  type ZipData,
} from '../../csv/engine';
import { sliceTimer } from '../../scheduler';

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
export const EOCD_SIZE = 22;
/** A central directory record up to its name. */
export const DIRECTORY_RECORD_SIZE = 46;
const ZIP64_LOCATOR_SIZE = 20;
const MAX_ZIP_COMMENT_LENGTH = 0xffff;
const ZIP64_EXTRA_ID = 0x0001;
export const U32_MAX = 0xffffffff;

const METHOD_STORE = 0;
export const METHOD_DEFLATE = 8;
/** General purpose bit 0: the entry is encrypted. */
const FLAG_ENCRYPTED = 0x1;
/** General purpose bit 11: the name is UTF-8. */
export const FLAG_UTF8_NAME = 0x800;

/**
 * Largest decompressed entry, independent of the worksheet limits: it guards
 * the decompression itself (a decompression bomb) before any cell is parsed.
 */
const MAX_INFLATED_ENTRY_BYTES = 512 * 1024 * 1024;
/**
 * Most bytes one archive may be decompressed to in all. Parts can be named
 * many times over, and entries can share their compressed bytes, so a limit
 * for each entry alone does not bound the work.
 */
const MAX_INFLATED_BYTES = 4 * MAX_INFLATED_ENTRY_BYTES;
/** Most entries an archive may list (a workbook has a few per worksheet). */
const MAX_ENTRIES = 100_000;

interface RawZipEntry {
  method: number;
  encrypted: boolean;
  compressedSize: number;
  uncompressedSize: number;
  dataOffset: number;
  crc32: number;
}

/** An entry from this size on is compressed in pieces, so the page stays live meanwhile. */
export const PIECE = 1 << 18;

/** Why a part could not be read. */
type ZipPartError = 'missing' | 'corrupt' | 'too-large';

/** A compressed entry as the archive holds it, and where its blocks are. */
export interface DeflatedEntry {
  readonly payload: Uint8Array;
  /** Every block, and the end of the entry after the last. */
  readonly blocks: readonly DeflateBlock[];
}

/** The part's bytes, with the entry they come from when that is a large one, or why there are none. */
export type ZipPart =
  { ok: true; bytes: Uint8Array; entry?: DeflatedEntry } | { ok: false; error: ZipPartError };

/** An opened archive. Part names are matched without regard to case, as OPC asks. */
export class ZipArchive {
  private inflated = 0;

  private constructor(
    private readonly bytes: Uint8Array,
    private readonly entries: ReadonlyMap<string, RawZipEntry>,
  ) {}

  /** Open an archive, or null when `bytes` is not one or its directory is damaged. */
  static open(bytes: Uint8Array): ZipArchive | null {
    const directory = readDirectory(bytes);
    return directory
      ? new ZipArchive(bytes, new Map(directory.records.map((entry) => [entry.name.toLowerCase(), entry])))
      : null;
  }

  has(path: string): boolean {
    return this.entries.has(path.toLowerCase());
  }

  /** Every part name, in lower case. */
  names(): Iterable<string> {
    return this.entries.keys();
  }

  /** Decompress an entry, unless it says it holds more than `most` bytes. */
  read(path: string, most = MAX_INFLATED_ENTRY_BYTES): ZipPart {
    const entry = this.entries.get(path.toLowerCase());
    if (!entry) {
      return { ok: false, error: 'missing' };
    }
    if (entry.uncompressedSize > most || this.inflated + entry.uncompressedSize > MAX_INFLATED_BYTES) {
      return { ok: false, error: 'too-large' };
    }
    this.inflated += entry.uncompressedSize;
    return unpackEntry(this.bytes, entry);
  }

  /**
   * The part as the archive holds it, to be decompressed elsewhere, which counts
   * as {@link read} does; null when that would not read it.
   */
  data(path: string): ZipData | null {
    const entry = this.entries.get(path.toLowerCase());
    if (
      !entry ||
      entry.encrypted ||
      entry.uncompressedSize > MAX_INFLATED_ENTRY_BYTES ||
      this.inflated + entry.uncompressedSize > MAX_INFLATED_BYTES ||
      (entry.method !== METHOD_STORE && entry.method !== METHOD_DEFLATE)
    ) {
      return null;
    }
    this.inflated += entry.uncompressedSize;
    return {
      payload: this.bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize),
      deflated: entry.method === METHOD_DEFLATE,
      size: entry.uncompressedSize,
      crc32: entry.crc32,
    };
  }
}

/** What an entry of the archive `bytes` holds. The caller has looked at how much that is. */
export function unpackEntry(bytes: Uint8Array, entry: RawZipEntry): ZipPart {
  const payload = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === METHOD_DEFLATE && !entry.encrypted && entry.uncompressedSize >= PIECE) {
    const read = inflateBlocks(payload, entry.uncompressedSize);
    return read && read.blocks[read.blocks.length - 1].crc === entry.crc32
      ? { ok: true, bytes: read.bytes, entry: { payload, blocks: read.blocks } }
      : { ok: false, error: 'corrupt' };
  }
  const data = entry.encrypted ? null : decompress(payload, entry);
  return data && getRsfCodec().crc32(data) === entry.crc32
    ? { ok: true, bytes: data }
    : { ok: false, error: 'corrupt' };
}

function decompress(payload: Uint8Array, entry: RawZipEntry): Uint8Array | null {
  switch (entry.method) {
    case METHOD_STORE:
      return entry.compressedSize === entry.uncompressedSize ? payload.slice() : null;
    case METHOD_DEFLATE:
      return entry.uncompressedSize === 0 ? new Uint8Array(0) : inflateRaw(payload, entry.uncompressedSize);
    default:
      return null; // a method this reader does not implement
  }
}

/** A 64-bit little-endian field as a number, or NaN when it is too large to address. */
function readU64(view: DataView, pos: number): number {
  const high = view.getUint32(pos + 4, true);
  return high > 0x1fffff ? NaN : high * 0x1_0000_0000 + view.getUint32(pos, true);
}

/** Find the End Of Central Directory record, searching back past any archive comment. */
function findEndOfCentralDirectory(view: DataView, length: number): number | null {
  const searchStart = Math.max(0, length - EOCD_SIZE - MAX_ZIP_COMMENT_LENGTH);
  for (let pos = length - EOCD_SIZE; pos >= searchStart; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIGNATURE) {
      return pos;
    }
  }
  return null;
}

/** Where the central directory starts and how many entries it lists. */
function directoryAt(view: DataView, eocd: number): { offset: number; count: number } | null {
  const count = view.getUint16(eocd + 10, true);
  const offset = view.getUint32(eocd + 16, true);
  if (count !== 0xffff && offset !== U32_MAX) {
    return { offset, count };
  }
  const locator = eocd - ZIP64_LOCATOR_SIZE;
  if (locator < 0 || view.getUint32(locator, true) !== ZIP64_LOCATOR_SIGNATURE) {
    return { offset, count }; // an archive that really holds 65,535 entries
  }
  const record = readU64(view, locator + 8);
  if (!(record + 56 <= view.byteLength) || view.getUint32(record, true) !== ZIP64_EOCD_SIGNATURE) {
    return null;
  }
  return { offset: readU64(view, record + 48), count: readU64(view, record + 32) };
}

/** An entry as the central directory lists it, and where that record and the entry itself are. */
export interface DirectoryRecord extends RawZipEntry {
  /** The path, with `/` between folders and none in front. */
  name: string;
  /** Where its record starts, and the offset after it. */
  from: number;
  to: number;
  /** Where its local header starts. */
  local: number;
}

export interface Directory {
  records: DirectoryRecord[];
  /** Where the directory starts, and the offset after its last record. */
  from: number;
  to: number;
  /** Where the End Of Central Directory record starts. */
  end: number;
}

/** Walk the central directory; null when `bytes` is no archive or its directory is damaged. */
export function readDirectory(bytes: Uint8Array): Directory | null {
  if (bytes.length < EOCD_SIZE) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEndOfCentralDirectory(view, bytes.length);
  const directory = end === null ? null : directoryAt(view, end);
  if (
    end === null ||
    !directory ||
    !(directory.offset <= bytes.length) ||
    !(directory.count <= MAX_ENTRIES)
  ) {
    return null;
  }
  const records: DirectoryRecord[] = [];
  const decoder = new TextDecoder();
  let pos = directory.offset;
  for (let i = 0; i < directory.count; i++) {
    if (pos + DIRECTORY_RECORD_SIZE > bytes.length || view.getUint32(pos, true) !== CENTRAL_DIR_SIGNATURE) {
      return null;
    }
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const nameStart = pos + DIRECTORY_RECORD_SIZE;
    const extraStart = nameStart + nameLen;
    if (extraStart + extraLen > bytes.length) {
      return null;
    }
    const entry = readEntry(view, pos, extraStart, extraLen);
    if (!entry) {
      return null;
    }
    const name = decoder
      .decode(bytes.subarray(nameStart, extraStart))
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    const to = extraStart + extraLen + commentLen;
    records.push({ ...entry, name, from: pos, to });
    pos = to;
  }
  return { records, from: directory.offset, to: pos, end };
}

/** One central directory record at `pos`, with its data located through the local header. */
function readEntry(
  view: DataView,
  pos: number,
  extraStart: number,
  extraLen: number,
): (RawZipEntry & { local: number }) | null {
  const sizes = {
    uncompressed: view.getUint32(pos + 24, true),
    compressed: view.getUint32(pos + 20, true),
    offset: view.getUint32(pos + 42, true),
  };
  // Fields too large for the record (or written so by a streaming writer) are in the ZIP64 extra field.
  for (let at = extraStart; at + 4 <= extraStart + extraLen;) {
    const size = view.getUint16(at + 2, true);
    if (view.getUint16(at, true) === ZIP64_EXTRA_ID) {
      const end = Math.min(at + 4 + size, extraStart + extraLen);
      let field = at + 4;
      for (const key of ['uncompressed', 'compressed', 'offset'] as const) {
        if (sizes[key] === U32_MAX && field + 8 <= end) {
          sizes[key] = readU64(view, field);
          field += 8;
        }
      }
    }
    at += 4 + size;
  }
  const local = sizes.offset;
  if (!(local + 30 <= view.byteLength) || view.getUint32(local, true) !== LOCAL_FILE_SIGNATURE) {
    return null;
  }
  const dataOffset = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  if (!(dataOffset + sizes.compressed <= view.byteLength) || Number.isNaN(sizes.uncompressed)) {
    return null;
  }
  return {
    method: view.getUint16(pos + 10, true),
    encrypted: (view.getUint16(pos + 8, true) & FLAG_ENCRYPTED) !== 0,
    compressedSize: sizes.compressed,
    uncompressedSize: sizes.uncompressed,
    dataOffset,
    crc32: view.getUint32(pos + 16, true),
    local,
  };
}

// ----- Writing -----

/** A part compressed while it was written: one DEFLATE stream in pieces, and what it holds. */
export interface PackedPart {
  pieces: readonly Uint8Array[];
  /** The length and CRC-32 of the part itself. */
  size: number;
  crc: number;
}

/** New content of an entry that is put together only when it is asked for. */
export interface MadePart {
  bytes(): Uint8Array;
  /** The same compressed, or null when that is not faster than compressing {@link bytes}. */
  packed(): Promise<PackedPart | null>;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array | PackedPart;
}

/** 1980-01-01, the first DOS date. */
const DOS_DATE = 0x21;
export const ZIP_VERSION = 20;

/** Entries already compressed (pictures) gain nothing from DEFLATE. */
const COMPRESSED_NAME = /\.(?:png|jpe?g|gif|webp)$/i;

/** `data` with its checksum, taken in and compressed in the same pass; null without the WASM engine. */
async function packInPieces(data: Uint8Array): Promise<{ pieces: Uint8Array[]; crc: number } | null> {
  const packer = newZipPacker();
  if (!packer) {
    return null;
  }
  try {
    const pieces: Uint8Array[] = [];
    const pause = sliceTimer();
    for (let at = 0; at < data.length; at += PIECE) {
      pieces.push(packer.add(data.subarray(at, at + PIECE)));
      await pause();
    }
    pieces.push(packer.finish());
    return { pieces, crc: packer.crc() };
  } finally {
    packer.free();
  }
}

/** The browser's own compression as raw DEFLATE, or null where it has none. */
function deflateStream(): CompressionStream | null {
  try {
    return new CompressionStream('deflate-raw');
  } catch {
    return null;
  }
}

/**
 * `data` as raw DEFLATE made piece by piece by the browser, or null where it
 * cannot. Its files are smaller by a few percent than those of
 * {@link packInPieces}, and take several times as long.
 */
async function deflateInPieces(data: Uint8Array): Promise<Uint8Array[] | null> {
  const stream = deflateStream();
  if (!stream) {
    return null;
  }
  const out: Uint8Array[] = [];
  const read = async (): Promise<void> => {
    const reader = stream.readable.getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      out.push(next.value);
    }
  };
  const write = async (): Promise<void> => {
    const writer = stream.writable.getWriter();
    const pause = sliceTimer();
    for (let at = 0; at < data.length; at += PIECE) {
      await writer.write(data.subarray(at, at + PIECE) as Uint8Array<ArrayBuffer>);
      await pause();
    }
    await writer.close();
  };
  await Promise.all([read(), write()]);
  return out;
}

async function crc32(data: Uint8Array): Promise<number> {
  if (data.length < PIECE) {
    return getRsfCodec().crc32(data);
  }
  const pause = sliceTimer();
  let crc = 0;
  for (let at = 0; at < data.length; at += PIECE) {
    crc = crc32Next(crc, data.subarray(at, at + PIECE));
    await pause();
  }
  return crc;
}

/** `data` compressed, in one piece or several, or null when it cannot be; and its checksum. */
async function compress(data: Uint8Array): Promise<{ pieces: Uint8Array[] | null; crc: number }> {
  if (data.length < PIECE) {
    const whole = deflateRaw(data);
    return { pieces: whole && [whole], crc: await crc32(data) };
  }
  return (await packInPieces(data)) ?? { pieces: await deflateInPieces(data), crc: await crc32(data) };
}

const lengthOf = (pieces: readonly Uint8Array[]): number =>
  pieces.reduce((sum, piece) => sum + piece.length, 0);

export interface PlannedEntry {
  name: Uint8Array;
  /** What the archive holds of it, in pieces. */
  pieces: readonly Uint8Array[];
  packedSize: number;
  method: number;
  size: number;
  crc: number;
}

/** An entry as the archive holds it: compressed when that makes it smaller. */
export async function planEntry({ name, data }: ZipEntry): Promise<PlannedEntry> {
  if ('pieces' in data) {
    return {
      name: new TextEncoder().encode(name),
      pieces: data.pieces,
      packedSize: lengthOf(data.pieces),
      method: METHOD_DEFLATE,
      size: data.size,
      crc: data.crc,
    };
  }
  const { pieces: packed, crc } =
    data.length === 0 || COMPRESSED_NAME.test(name)
      ? { pieces: null, crc: await crc32(data) }
      : await compress(data);
  const smaller = packed !== null && lengthOf(packed) < data.length;
  return {
    name: new TextEncoder().encode(name),
    pieces: smaller ? packed : [data],
    packedSize: smaller ? lengthOf(packed) : data.length,
    method: smaller ? METHOD_DEFLATE : METHOD_STORE,
    size: data.length,
    crc,
  };
}

/** Build an archive of `entries`. */
export async function buildZip(entries: readonly ZipEntry[]): Promise<Uint8Array> {
  const planned: PlannedEntry[] = [];
  for (const entry of entries) {
    planned.push(await planEntry(entry));
  }
  const total = planned.reduce((sum, e) => sum + 30 + 46 + 2 * e.name.length + e.packedSize, EOCD_SIZE);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let pos = 0;
  const u16 = (n: number): void => {
    view.setUint16(pos, n, true);
    pos += 2;
  };
  const u32 = (n: number): void => {
    view.setUint32(pos, n, true);
    pos += 4;
  };
  const put = (bytes: Uint8Array): void => {
    out.set(bytes, pos);
    pos += bytes.length;
  };
  /** The fields a local header and a central directory record share. */
  const common = (e: PlannedEntry): void => {
    u16(ZIP_VERSION);
    u16(FLAG_UTF8_NAME);
    u16(e.method);
    u16(0); // time
    u16(DOS_DATE);
    u32(e.crc);
    u32(e.packedSize);
    u32(e.size);
    u16(e.name.length);
    u16(0); // extra field length
  };
  const offsets = planned.map((e) => {
    const offset = pos;
    u32(LOCAL_FILE_SIGNATURE);
    common(e);
    put(e.name);
    e.pieces.forEach(put);
    return offset;
  });
  const directory = pos;
  planned.forEach((e, i) => {
    u32(CENTRAL_DIR_SIGNATURE);
    u16(ZIP_VERSION); // version made by
    common(e);
    u16(0); // comment length
    u16(0); // disk number
    u16(0); // internal attributes
    u32(0); // external attributes
    u32(offsets[i]);
    put(e.name);
  });
  const end = pos;
  u32(EOCD_SIGNATURE);
  u16(0);
  u16(0);
  u16(planned.length);
  u16(planned.length);
  u32(end - directory);
  u32(directory);
  u16(0);
  return out;
}
