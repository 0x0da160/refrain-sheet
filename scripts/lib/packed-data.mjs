// SPDX-License-Identifier: MIT
// The large data the app carries, packed small: a Vite plugin that serves it to
// src/ as `packed:<name>` modules (declared in src/core/packed-data.d.ts).
//
//   packed:csv-core  the Rust core's WebAssembly binary
//   packed:sqlite    sql.js's WebAssembly binary
//   packed:catalogs  the texts of every language, their keys once
//
// Each module exports the data as raw DEFLATE in Base64, and its size unpacked;
// src/core/unpack.ts reads it. Base64 alone makes a binary a third larger;
// packed first, the three take well under half the room. The committed sources
// (src/generated/, src/locales/) stay as they are: the build, the dev server and
// the tests all pack them here, so what the tests read is what ships.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const PREFIX = 'packed:';
/** Rollup's mark for a module that is no file, so that no other plugin looks for one. */
const RESOLVED = `\0${PREFIX}`;

/** @typedef {{ sources: string[], read: (texts: string[]) => Buffer }} PackedSource */

/**
 * The binary in a module that scripts/build/embed-wasm.mjs or embed-sqljs.mjs wrote.
 *
 * @param {string} source
 * @returns {Buffer}
 */
export function embeddedBinary(source) {
  const base64 = /_BASE64\s*=\s*'([A-Za-z0-9+/=]+)'/.exec(source)?.[1];
  if (!base64) {
    throw new Error('no Base64 payload found: did the shape of the files in src/generated/ change?');
  }
  return Buffer.from(base64, 'base64');
}

/**
 * The catalogs as [keys, English texts, Japanese texts], in the order of the keys.
 * Every language has the same keys (tests/app/i18n.test.ts).
 *
 * @param {string[]} texts en.json, then the other languages
 * @returns {Buffer}
 */
export function packedCatalogs(texts) {
  /** @type {Array<Record<string, string>>} */
  const catalogs = texts.map((text) => JSON.parse(text));
  const keys = Object.keys(catalogs[0]);
  for (const catalog of catalogs) {
    const odd = [...keys, ...Object.keys(catalog)].find((key) => !(key in catalog) || !(key in catalogs[0]));
    if (odd !== undefined) {
      throw new Error(`src/locales/: "${odd}" is not in every language`);
    }
  }
  return Buffer.from(JSON.stringify([keys, ...catalogs.map((catalog) => keys.map((key) => catalog[key]))]));
}

/** @type {Record<string, PackedSource>} */
export const PACKED = {
  'csv-core': { sources: ['src/generated/wasm-payload.ts'], read: ([text]) => embeddedBinary(text) },
  sqlite: { sources: ['src/generated/sqljs-wasm-payload.ts'], read: ([text]) => embeddedBinary(text) },
  catalogs: { sources: ['src/locales/en.json', 'src/locales/ja.json'], read: packedCatalogs },
};

/**
 * What a `packed:<name>` module holds, unpacked.
 *
 * @param {string} root the repository
 * @param {string} name
 * @returns {Buffer}
 */
export function readPackedSource(root, name) {
  const { sources, read } = PACKED[name];
  return read(sources.map((file) => readFileSync(join(root, file), 'utf8')));
}

/**
 * @param {string} root the repository
 * @returns {import('vite').Plugin}
 */
export function packedData(root) {
  return {
    name: 'packed-data',
    resolveId(id) {
      if (!id.startsWith(PREFIX)) return null;
      if (!(id.slice(PREFIX.length) in PACKED)) throw new Error(`unknown module ${id}`);
      return `\0${id}`;
    },
    load(id) {
      if (!id.startsWith(RESOLVED)) return null;
      const name = id.slice(RESOLVED.length);
      for (const file of PACKED[name].sources) this.addWatchFile(join(root, file));
      const bytes = readPackedSource(root, name);
      const packed = deflateRawSync(bytes, { level: 9, memLevel: 9 }).toString('base64');
      return `export const size = ${bytes.length};\nexport const data = '${packed}';\n`;
    },
  };
}
