// SPDX-License-Identifier: MIT
/**
 * The compound file ([MS-CFB]) a password-protected `.xlsx` file is wrapped
 * in: a small file system of storages (folders) and streams (files). It is
 * read whole into a tree and written whole again, so a save keeps the streams
 * it does not change. The input is untrusted: every chain is bounded by the
 * number of sectors, and nothing recurses into what the file says.
 */
const MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HEADER_SIZE = 512;
const ENTRY_SIZE = 128;
/** The FAT sectors the header has room to name; the others are named by sectors of their own. */
const HEADER_FATS = 109;
const HEADER_FATS_AT = 76;
/** Streams shorter than this are kept together, in sectors of 64 bytes. */
const MINI_CUTOFF = 4096;
const MINI_SHIFT = 6;

const FREE = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const DIFAT_SECTOR = 0xfffffffc;
const NO_ENTRY = 0xffffffff;

const TYPE_STORAGE = 1;
const TYPE_STREAM = 2;
const TYPE_ROOT = 5;

/** The class id, state bits and times of an entry stand together in its record. */
const ABOUT_AT = 80;
const ABOUT_SIZE = 36;

export interface CompoundEntry {
  name: string;
  /** What a stream holds; null for a storage. */
  data: Uint8Array | null;
  /** What a storage holds; none for a stream. */
  children: CompoundEntry[];
  /** The class id, the state bits and the times, as the file has them. */
  about: Uint8Array;
}

const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export const isCompoundFile = (bytes: Uint8Array): boolean =>
  bytes.length >= HEADER_SIZE && MAGIC.every((byte, i) => bytes[i] === byte);

/** The entry of `storage` named `name`, as the format compares names. */
export const entryNamed = (storage: CompoundEntry, name: string): CompoundEntry | undefined =>
  storage.children.find((entry) => entry.name.toUpperCase() === name.toUpperCase());

/** The sectors of `bytes` and the table that says which one follows which. */
class Sectors {
  private readonly next: Uint32Array;
  readonly count: number;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly shift: number,
    /** Where the first sector starts. */
    private readonly from: number,
    next: Uint32Array,
  ) {
    this.next = next;
    this.count = next.length;
  }

  /** The bytes of a chain up to `size`, or fewer when it ends before that; null when it is broken. */
  read(start: number, size = Infinity): Uint8Array | null {
    const sector = 1 << this.shift;
    const pieces: Array<[from: number, to: number]> = [];
    let length = 0;
    let at = start;
    for (let steps = 0; length < size && at !== END_OF_CHAIN; steps++) {
      const from = this.from + at * sector;
      if (at >= this.count || steps > this.count || from >= this.bytes.length) {
        return null;
      }
      const to = Math.min(from + Math.min(sector, size - length), this.bytes.length);
      const last = pieces[pieces.length - 1];
      if (last?.[1] === from) {
        last[1] = to;
      } else {
        pieces.push([from, to]);
      }
      length += to - from;
      if (to - from < sector) {
        break; // the end of the stream, or of a file cut short
      }
      at = this.next[at];
    }
    if (pieces.length === 1) {
      return this.bytes.subarray(pieces[0][0], pieces[0][1]);
    }
    const out = new Uint8Array(length);
    let written = 0;
    for (const [from, to] of pieces) {
      out.set(this.bytes.subarray(from, to), written);
      written += to - from;
    }
    return out;
  }
}

/** The numbers `bytes` holds, four bytes each. */
function words(bytes: Uint8Array): Uint32Array {
  const view = viewOf(bytes);
  return Uint32Array.from({ length: bytes.length >> 2 }, (_, i) => view.getUint32(i * 4, true));
}

/** The table of the sectors that follow one another, or null when the file does not hold all of it. */
function readFat(bytes: Uint8Array, shift: number): Uint32Array | null {
  const view = viewOf(bytes);
  const sector = 1 << shift;
  const total = Math.ceil(bytes.length / sector) - 1;
  const at: number[] = [];
  for (let i = 0; i < HEADER_FATS; i++) {
    at.push(view.getUint32(HEADER_FATS_AT + i * 4, true));
  }
  let more = view.getUint32(68, true);
  for (let steps = 0; more < DIFAT_SECTOR; steps++) {
    const from = (more + 1) * sector;
    if (steps > total || from + sector > bytes.length) {
      return null;
    }
    const named = words(bytes.subarray(from, from + sector));
    more = named[named.length - 1];
    at.push(...named.subarray(0, -1));
  }
  const fat = new Uint32Array(total).fill(FREE);
  const per = sector >> 2;
  let filled = 0;
  for (const place of at) {
    if (place >= DIFAT_SECTOR || filled >= total) {
      continue;
    }
    const from = (place + 1) * sector;
    if (from + sector > bytes.length) {
      return null;
    }
    fat.set(words(bytes.subarray(from, from + sector)).subarray(0, total - filled), filled);
    filled += per;
  }
  return fat;
}

/** The tree of `bytes`, or null when they are not a compound file that can be read. */
export function readCompoundFile(bytes: Uint8Array): CompoundEntry | null {
  if (!isCompoundFile(bytes)) {
    return null;
  }
  const header = viewOf(bytes);
  const shift = header.getUint16(30, true);
  if ((shift !== 9 && shift !== 12) || header.getUint16(32, true) !== MINI_SHIFT) {
    return null;
  }
  const fat = readFat(bytes, shift);
  const sectors = fat && new Sectors(bytes, shift, 1 << shift, fat);
  const directory = sectors?.read(header.getUint32(48, true));
  if (!sectors || !directory || directory.length < ENTRY_SIZE) {
    return null;
  }
  const records = viewOf(directory);
  const count = Math.floor(directory.length / ENTRY_SIZE);
  const startOf = (id: number): number => records.getUint32(id * ENTRY_SIZE + 116, true);
  const sizeOf = (id: number): number => records.getUint32(id * ENTRY_SIZE + 120, true);

  const miniFat = header.getUint32(64, true) > 0 ? sectors.read(header.getUint32(60, true)) : null;
  const miniData = miniFat && sectors.read(startOf(0), sizeOf(0));
  const mini = miniFat && miniData && new Sectors(miniData, MINI_SHIFT, 0, words(miniFat));

  // Streams of one file do not share sectors, so together they are never longer than it.
  let room = bytes.length;
  const entryAt = (id: number): CompoundEntry | null => {
    const at = id * ENTRY_SIZE;
    const type = records.getUint8(at + 66);
    const length = Math.min(Math.max(records.getUint16(at + 64, true) / 2 - 1, 0), 31);
    let name = '';
    for (let i = 0; i < length; i++) {
      name += String.fromCharCode(records.getUint16(at + i * 2, true));
    }
    const about = directory.slice(at + ABOUT_AT, at + ABOUT_AT + ABOUT_SIZE);
    const entry: CompoundEntry = { name, data: null, children: [], about };
    if (type === TYPE_STREAM) {
      const size = sizeOf(id);
      room -= size;
      const from = size < MINI_CUTOFF ? mini : sectors;
      entry.data = size === 0 ? new Uint8Array() : room < 0 ? null : (from?.read(startOf(id), size) ?? null);
      return entry.data && entry;
    }
    return entry;
  };

  const root = entryAt(0);
  if (!root || records.getUint8(66) !== TYPE_ROOT) {
    return null;
  }
  const seen = new Set([0]);
  const open: Array<[id: number, parent: CompoundEntry]> = [[records.getUint32(76, true), root]];
  for (let next = open.pop(); next; next = open.pop()) {
    const [id, parent] = next;
    if (id === NO_ENTRY) {
      continue;
    }
    const entry = id < count && !seen.has(id) ? entryAt(id) : null;
    if (!entry) {
      return null;
    }
    seen.add(id);
    parent.children.push(entry);
    const at = id * ENTRY_SIZE;
    open.push([records.getUint32(at + 68, true), parent], [records.getUint32(at + 72, true), parent]);
    if (!entry.data) {
      open.push([records.getUint32(at + 76, true), entry]);
    }
  }
  return root;
}

/** Names go by their length first, and then letter by letter without their case. */
function compareNames(a: CompoundEntry, b: CompoundEntry): number {
  const [one, other] = [a.name.toUpperCase(), b.name.toUpperCase()];
  return one.length - other.length || (one < other ? -1 : one > other ? 1 : 0);
}

/** One record of the directory while the file is laid out. */
interface Slot {
  entry: CompoundEntry;
  type: number;
  /** What a stream holds; nothing for a storage. */
  data: Uint8Array;
  left: number;
  right: number;
  child: number;
  red: boolean;
  start: number;
  size: number;
}

/** The entries of `root` in the order of their records, each storage's children linked as a balanced tree. */
function layOutDirectory(root: CompoundEntry): Slot[] {
  const slots: Slot[] = [];
  const add = (entry: CompoundEntry): number =>
    slots.push({
      entry,
      type: entry === root ? TYPE_ROOT : entry.data ? TYPE_STREAM : TYPE_STORAGE,
      data: entry.data ?? new Uint8Array(),
      left: NO_ENTRY,
      right: NO_ENTRY,
      child: NO_ENTRY,
      red: false,
      start: 0,
      size: 0,
    }) - 1;
  const link = (entries: readonly CompoundEntry[], ids: readonly number[]): number => {
    // Only the last level can have gaps, so making that one red keeps the tree valid.
    const deepest = Math.floor(Math.log2(entries.length));
    const tree = (from: number, to: number, depth: number): number => {
      if (from >= to) {
        return NO_ENTRY;
      }
      const middle = (from + to) >> 1;
      const slot = slots[ids[middle]];
      slot.red = depth > 0 && depth === deepest;
      slot.left = tree(from, middle, depth + 1);
      slot.right = tree(middle + 1, to, depth + 1);
      return ids[middle];
    };
    return tree(0, entries.length, 0);
  };
  add(root);
  for (let i = 0; i < slots.length; i++) {
    const children = slots[i].entry.children.slice().sort(compareNames);
    if (children.length > 0) {
      slots[i].child = link(children, children.map(add));
    }
  }
  return slots;
}

const unitsFor = (size: number, unit: number): number => Math.ceil(size / unit);

/** The bytes of a compound file with the tree `root`. */
export function writeCompoundFile(root: CompoundEntry): Uint8Array {
  const SECTOR = HEADER_SIZE;
  const PER_FAT = SECTOR / 4;
  const slots = layOutDirectory(root);
  const small = slots.filter(({ data }) => data.length > 0 && data.length < MINI_CUTOFF);
  const large = slots.filter(({ data }) => data.length >= MINI_CUTOFF);

  const miniNext: number[] = [];
  for (const slot of small) {
    slot.start = miniNext.length;
    slot.size = slot.data.length;
    const units = unitsFor(slot.size, 1 << MINI_SHIFT);
    for (let i = 1; i <= units; i++) {
      miniNext.push(i === units ? END_OF_CHAIN : miniNext.length + 1);
    }
  }
  const miniSize = miniNext.length << MINI_SHIFT;

  const directorySectors = unitsFor(slots.length * ENTRY_SIZE, SECTOR);
  const miniFatSectors = unitsFor(miniNext.length, PER_FAT);
  const miniSectors = unitsFor(miniSize, SECTOR);
  const used =
    directorySectors +
    miniFatSectors +
    miniSectors +
    large.reduce((sum, { data }) => sum + unitsFor(data.length, SECTOR), 0);
  let fats = 0;
  let difats = 0;
  for (let before = -1; before !== fats;) {
    before = fats;
    fats = unitsFor(used + fats + difats, PER_FAT);
    difats = unitsFor(Math.max(fats - HEADER_FATS, 0), PER_FAT - 1);
  }

  const out = new Uint8Array((1 + fats + difats + used) * SECTOR);
  const view = viewOf(out);
  const placeOf = (sector: number): number => (sector + 1) * SECTOR;
  const setNext = (sector: number, next: number): void => view.setUint32(SECTOR + sector * 4, next, true);
  // The table comes first, so sector `n` is said at the `n`th number after the header.
  for (let i = 0; i < fats * PER_FAT; i++) {
    setNext(i, i < fats ? FAT_SECTOR : i < fats + difats ? DIFAT_SECTOR : FREE);
  }
  let free = fats + difats;
  /** The next `count` sectors as one chain; where it starts, or the end of a chain for none. */
  const take = (count: number): number => {
    const start = free;
    for (let i = 1; i <= count; i++) {
      setNext(free, i === count ? END_OF_CHAIN : free + 1);
      free += 1;
    }
    return count === 0 ? END_OF_CHAIN : start;
  };
  const directoryAt = take(directorySectors);
  const miniFatAt = take(miniFatSectors);
  slots[0].start = take(miniSectors);
  slots[0].size = miniSize;
  for (const slot of large) {
    slot.size = slot.data.length;
    slot.start = take(unitsFor(slot.size, SECTOR));
    out.set(slot.data, placeOf(slot.start));
  }
  for (const { data, start } of small) {
    out.set(data, placeOf(slots[0].start) + (start << MINI_SHIFT));
  }
  for (let i = 0; i < miniFatSectors * PER_FAT; i++) {
    view.setUint32(placeOf(miniFatAt) + i * 4, miniNext[i] ?? FREE, true);
  }

  MAGIC.forEach((byte, i) => (out[i] = byte));
  view.setUint16(24, 0x3e, true);
  view.setUint16(26, 3, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, 9, true);
  view.setUint16(32, MINI_SHIFT, true);
  view.setUint32(44, fats, true);
  view.setUint32(48, directoryAt, true);
  view.setUint32(56, MINI_CUTOFF, true);
  view.setUint32(60, miniFatAt, true);
  view.setUint32(64, miniFatSectors, true);
  view.setUint32(68, difats > 0 ? fats : END_OF_CHAIN, true);
  view.setUint32(72, difats, true);
  for (let i = 0; i < HEADER_FATS; i++) {
    view.setUint32(HEADER_FATS_AT + i * 4, i < fats ? i : FREE, true);
  }
  for (let i = 0; i < difats; i++) {
    const at = placeOf(fats + i);
    for (let j = 0; j < PER_FAT - 1; j++) {
      const fat = HEADER_FATS + i * (PER_FAT - 1) + j;
      view.setUint32(at + j * 4, fat < fats ? fat : FREE, true);
    }
    view.setUint32(at + SECTOR - 4, i + 1 < difats ? fats + i + 1 : END_OF_CHAIN, true);
  }

  for (let i = 0; i < (directorySectors * SECTOR) / ENTRY_SIZE; i++) {
    writeRecord(view, placeOf(directoryAt) + i * ENTRY_SIZE, slots[i]);
  }
  return out;
}

/** One record of the directory, or an unused one. */
function writeRecord(view: DataView, at: number, slot: Slot | undefined): void {
  if (!slot) {
    for (const link of [68, 72, 76]) {
      view.setUint32(at + link, NO_ENTRY, true);
    }
    return;
  }
  const { entry, type, left, right, child, red, start, size } = slot;
  const name = entry.name.slice(0, 31);
  for (let i = 0; i < name.length; i++) {
    view.setUint16(at + i * 2, name.charCodeAt(i), true);
  }
  view.setUint16(at + 64, (name.length + 1) * 2, true);
  view.setUint8(at + 66, type);
  view.setUint8(at + 67, red ? 0 : 1);
  view.setUint32(at + 68, left, true);
  view.setUint32(at + 72, right, true);
  view.setUint32(at + 76, child, true);
  entry.about.forEach((byte, i) => view.setUint8(at + ABOUT_AT + i, byte));
  view.setUint32(at + 116, start, true);
  view.setUint32(at + 120, size, true);
}
