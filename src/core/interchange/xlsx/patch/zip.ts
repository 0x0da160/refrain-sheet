// SPDX-License-Identifier: MIT
/**
 * Changes some entries of a ZIP archive and keeps the rest of it as it is:
 * every other entry's header, compressed data and data descriptor are copied
 * byte for byte, in their order, with whatever stands between them. Only the
 * offsets in the central directory are worked out again.
 */
import {
  buildZip,
  type Directory,
  DIRECTORY_RECORD_SIZE,
  type DirectoryRecord,
  EOCD_SIZE,
  FLAG_UTF8_NAME,
  type MadePart,
  planEntry,
  type PlannedEntry,
  readDirectory,
  U32_MAX,
  ZIP_VERSION,
} from '../zip';

const LOCAL_HEADER_SIZE = 30;

/** An entry in the order the archive holds the entries, with the offset where what follows it starts. */
interface Region {
  record: DirectoryRecord;
  end: number;
}

/** The entries by their place in the file, or null when they overlap or share their data. */
function regionsOf({ records, from }: Directory): Region[] | null {
  const inOrder = [...records].sort((a, b) => a.local - b.local);
  const regions = inOrder.map((record, i) => ({ record, end: inOrder[i + 1]?.local ?? from }));
  return regions.every(({ record, end }) => record.dataOffset + record.compressedSize <= end)
    ? regions
    : null;
}

/**
 * The directory of an archive whose entries can be changed one by one, or
 * null: a damaged or encrypted one, one that names an entry twice, or one so
 * large that its directory is written another way (ZIP64).
 */
function patchable(bytes: Uint8Array): { directory: Directory; regions: Region[] } | null {
  const directory = readDirectory(bytes);
  if (!directory || directory.records.length === 0 || directory.to !== directory.end) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { records, end } = directory;
  const plain =
    view.getUint16(end + 10, true) !== 0xffff &&
    view.getUint32(end + 16, true) !== U32_MAX &&
    records.every((r) => !r.encrypted && view.getUint32(r.from + 42, true) !== U32_MAX) &&
    new Set(records.map((r) => r.name.toLowerCase())).size === records.length;
  const regions = plain ? regionsOf(directory) : null;
  return regions && { directory, regions };
}

/** Whether {@link patchZip} can change entries of this archive. */
export function canPatchZip(bytes: Uint8Array): boolean {
  return patchable(bytes) !== null;
}

/** Write what a changed entry's local header and its directory record share, from the version needed on. */
function writeFields(view: DataView, at: number, entry: PlannedEntry): void {
  view.setUint16(at, ZIP_VERSION, true);
  view.setUint16(at + 2, view.getUint16(at + 2, true) & FLAG_UTF8_NAME, true);
  view.setUint16(at + 4, entry.method, true);
  // The time and date stay (at + 6, at + 8).
  view.setUint32(at + 10, entry.crc, true);
  view.setUint32(at + 14, entry.packedSize, true);
  view.setUint32(at + 18, entry.size, true);
  view.setUint16(at + 24, 0, true); // no extra field: the one there tells of the old data
}

function join(pieces: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

const viewOf = ({ buffer, byteOffset, byteLength }: Uint8Array): DataView =>
  new DataView(buffer, byteOffset, byteLength);

/** The local header of a changed entry, with the old one's name, date and time. */
function localHeader(bytes: Uint8Array, { local }: DirectoryRecord, entry: PlannedEntry): Uint8Array {
  const nameLength = viewOf(bytes).getUint16(local + 26, true);
  const header = bytes.slice(local, local + LOCAL_HEADER_SIZE + nameLength);
  writeFields(viewOf(header), 4, entry);
  return header;
}

/** The directory record of an entry that now starts at `offset`; `entry` when its data changed. */
function directoryRecord(
  bytes: Uint8Array,
  { from, to }: DirectoryRecord,
  offset: number,
  entry: PlannedEntry | undefined,
): Uint8Array {
  let record = bytes.slice(from, to);
  if (entry) {
    const old = viewOf(record);
    const nameEnd = DIRECTORY_RECORD_SIZE + old.getUint16(28, true);
    const comment = record.subarray(nameEnd + old.getUint16(30, true));
    record = join([record.subarray(0, nameEnd), comment]);
    writeFields(viewOf(record), 6, entry);
  }
  viewOf(record).setUint32(42, offset, true);
  return record;
}

/**
 * `bytes` with the entries in `parts` (by name, in lower case) holding new
 * data, or gone where it is null; one it does not have is added at the end,
 * spelled as in `names`. Null when the archive cannot be changed this way.
 */
export async function patchZip(
  bytes: Uint8Array,
  parts: ReadonlyMap<string, Uint8Array | MadePart | null>,
  names: ReadonlyMap<string, string> = new Map(),
): Promise<Uint8Array | null> {
  const archive = patchable(bytes);
  if (!archive) {
    return null;
  }
  const { directory, regions } = archive;
  const pieces: Uint8Array[] = [];
  let length = 0;
  const push = (piece: Uint8Array): void => {
    pieces.push(piece);
    length += piece.length;
  };
  const offsets = new Map<DirectoryRecord, number>();
  const changed = new Map<DirectoryRecord, PlannedEntry>();
  let copied = 0;
  for (const { record, end } of regions) {
    const part = parts.get(record.name.toLowerCase());
    const data = part && 'packed' in part ? ((await part.packed()) ?? part.bytes()) : part;
    if (data === undefined) {
      offsets.set(record, length + record.local - copied);
      continue;
    }
    push(bytes.subarray(copied, record.local));
    copied = end;
    if (data !== null) {
      const entry = await planEntry({ name: record.name, data });
      offsets.set(record, length);
      changed.set(record, entry);
      push(localHeader(bytes, record, entry));
      entry.pieces.forEach(push);
    }
  }
  push(bytes.subarray(copied, directory.from));
  const known = new Set(directory.records.map((record) => record.name.toLowerCase()));
  const added = [...parts].flatMap(([name, part]) =>
    part && !known.has(name)
      ? [{ name: names.get(name) ?? name, data: 'packed' in part ? part.bytes() : part }]
      : [],
  );
  // The new entries as an archive of their own, whose entries and records go into this one.
  const extra = added.length > 0 ? await buildZip(added) : null;
  const others = extra && readDirectory(extra);
  const start = length;
  if (extra && others) push(extra.subarray(0, others.from));
  const from = length;
  let count = 0;
  for (const record of directory.records) {
    const offset = offsets.get(record);
    if (offset !== undefined) {
      push(directoryRecord(bytes, record, offset, changed.get(record)));
      count += 1;
    }
  }
  for (const record of extra && others ? others.records : []) {
    push(directoryRecord(extra!, record, start + record.local, undefined));
    count += 1;
  }
  const end = bytes.slice(directory.end);
  const fields = viewOf(end);
  fields.setUint16(8, count, true);
  fields.setUint16(10, count, true);
  fields.setUint32(12, length - from, true);
  fields.setUint32(16, from, true);
  push(end);
  return length - EOCD_SIZE < U32_MAX ? join(pieces) : null;
}
