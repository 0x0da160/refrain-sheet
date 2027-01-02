// SPDX-License-Identifier: MIT
/** `.zip` and `.gz` files as other tools make them, for tests of opening what is in them. */
import { gzipSync } from 'node:zlib';
import { buildZip, readDirectory } from '../../src/core/interchange/xlsx/zip';

const LOCAL_FLAGS = 6;
const LOCAL_NAME = 30;
const DIRECTORY_FLAGS = 8;
const DIRECTORY_NAME = 46;

/** A `.zip` file that holds `files`, by their paths; its names are marked as UTF-8. */
export function zipOf(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  return buildZip(
    Object.entries(files).map(([name, data]) => ({
      name,
      data: typeof data === 'string' ? new TextEncoder().encode(data) : data,
    })),
  );
}

/** The same archive with `change` made to the flags and the name of each entry, in both places they are in. */
function withEntries(
  zip: Uint8Array,
  change: (flags: number, name: Uint8Array, entry: number) => number,
): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer);
  for (const [i, { from, local, name }] of readDirectory(zip)!.records.entries()) {
    for (const [flagsAt, nameAt] of [
      [local + LOCAL_FLAGS, local + LOCAL_NAME],
      [from + DIRECTORY_FLAGS, from + DIRECTORY_NAME],
    ]) {
      const raw = out.subarray(nameAt, nameAt + name.length);
      view.setUint16(flagsAt, change(view.getUint16(flagsAt, true), raw, i), true);
    }
  }
  return out;
}

/** A `.zip` file with a password, as far as a reader can tell before it asks for one. */
export async function lockedZipOf(files: Record<string, string>): Promise<Uint8Array> {
  return withEntries(await zipOf(files), (flags) => flags | 0x1);
}

/** A `.zip` file whose names are these bytes, with nothing said about their encoding, as Windows makes it. */
export async function zipWithRawNames(
  files: ReadonlyArray<{ name: Uint8Array; text: string }>,
): Promise<Uint8Array> {
  // Any name of the same length: it is written over.
  const place = (i: number, length: number): string => String(i).padEnd(length, 'x');
  const zip = await zipOf(
    Object.fromEntries(files.map(({ name, text }, i) => [place(i, name.length), text])),
  );
  return withEntries(zip, (flags, raw, i) => {
    raw.set(files[i].name);
    return flags & ~0x800;
  });
}

/** A `.gz` file that holds `text`; `name` is the name kept in it. */
export function gzipOf(text: string, name?: string): Uint8Array {
  const plain = new Uint8Array(gzipSync(text));
  if (name === undefined) {
    return plain;
  }
  const field = [...new TextEncoder().encode(name), 0];
  const out = Uint8Array.from([...plain.subarray(0, 10), ...field, ...plain.subarray(10)]);
  out[3] |= 0x08;
  return out;
}
