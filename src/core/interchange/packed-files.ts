// SPDX-License-Identifier: MIT
/**
 * The files in a `.zip` file, and the one in a `.gz` file: tables are often
 * handed over in one of these. They are only read. What is opened from one is
 * a file of its own, and the packed file stays as it is.
 *
 * Both are untrusted input. A file is unpacked only when it is asked for and
 * never past the size it declares, which the caller looks at first, and its
 * CRC-32 must match.
 */
import { decodeBytes, decodesCleanly } from '../csv/encoding';
import {
  DIRECTORY_RECORD_SIZE,
  FLAG_UTF8_NAME,
  METHOD_DEFLATE,
  readDirectory,
  unpackEntry,
} from './xlsx/zip';

/** A file in a packed file. */
export interface PackedFile {
  /** The folders it is in, with `/` between them; empty at the top. */
  folder: string;
  name: string;
  /** How many bytes it is once unpacked, as the packed file says. */
  size: number;
  /** It has a password, so it cannot be unpacked here. */
  isLocked: boolean;
  /** Its bytes, or null when they are damaged or packed in a way this reader does not know. */
  unpack(): Uint8Array | null;
}

/** The bytes of a gzip member before its optional fields, and after its compressed data (RFC 1952). */
const GZIP_HEADER_SIZE = 10;
const GZIP_TRAILER_SIZE = 8;
const GZIP_HAS_HEADER_CRC = 0x02;
const GZIP_HAS_EXTRA = 0x04;
const GZIP_HAS_NAME = 0x08;
const GZIP_HAS_COMMENT = 0x10;

/** True when the name of a file says that it holds other files, packed. */
export function isPackedName(name: string): boolean {
  return /\.(zip|gz)$/i.test(name);
}

/** The files in the packed file `name`, in its order, or null when it is damaged. */
export function packedFiles(name: string, bytes: Uint8Array): PackedFile[] | null {
  return /\.gz$/i.test(name) ? gzipFile(name, bytes) : zipFiles(bytes);
}

function zipFiles(bytes: Uint8Array): PackedFile[] | null {
  const directory = readDirectory(bytes);
  if (!directory) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return directory.records.flatMap((entry) => {
    const nameStart = entry.from + DIRECTORY_RECORD_SIZE;
    const raw = bytes.subarray(nameStart, nameStart + view.getUint16(entry.from + 28, true));
    const path = pathOf(raw, (view.getUint16(entry.from + 8, true) & FLAG_UTF8_NAME) !== 0);
    if (path.endsWith('/') || isSystemFile(path)) {
      return [];
    }
    return {
      ...placeOf(path),
      size: entry.uncompressedSize,
      isLocked: entry.encrypted,
      unpack: () => bytesOf(unpackEntry(bytes, entry)),
    };
  });
}

/**
 * The one file a `.gz` file holds. Its name is that of the `.gz` file without
 * the ending; the name kept inside is used only when that says no kind.
 */
function gzipFile(name: string, bytes: Uint8Array): PackedFile[] | null {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== METHOD_DEFLATE) {
    return null;
  }
  const flags = bytes[3];
  let at = GZIP_HEADER_SIZE;
  let kept = '';
  if (flags & GZIP_HAS_EXTRA) {
    at += 2 + (bytes[at] | (bytes[at + 1] << 8));
  }
  for (const field of [GZIP_HAS_NAME, GZIP_HAS_COMMENT]) {
    if (flags & field) {
      const end = bytes.indexOf(0, at);
      if (end < 0) {
        return null;
      }
      kept = field === GZIP_HAS_NAME ? placeOf(pathOf(bytes.subarray(at, end), false)).name : kept;
      at = end + 1;
    }
  }
  at += flags & GZIP_HAS_HEADER_CRC ? 2 : 0;
  const end = bytes.length - GZIP_TRAILER_SIZE;
  if (!(at <= end)) {
    return null;
  }
  const trailer = new DataView(bytes.buffer, bytes.byteOffset + end, GZIP_TRAILER_SIZE);
  const entry = {
    method: METHOD_DEFLATE,
    encrypted: false,
    compressedSize: end - at,
    uncompressedSize: trailer.getUint32(4, true),
    dataOffset: at,
    crc32: trailer.getUint32(0, true),
  };
  const outer = name.replace(/\.gz$/i, '');
  return [
    {
      folder: '',
      name: /\.[a-z\d]+$/i.test(outer) ? outer : kept || outer,
      size: entry.uncompressedSize,
      isLocked: false,
      unpack: () => bytesOf(unpackEntry(bytes, entry)),
    },
  ];
}

function bytesOf(part: ReturnType<typeof unpackEntry>): Uint8Array | null {
  return part.ok ? part.bytes : null;
}

/**
 * A path as people see it. Without the mark for UTF-8 its encoding is that of
 * the computer it was packed on, which in Japan is mostly Shift_JIS. A `\` is
 * looked for only once it is read: it is also half of some letters there.
 */
function pathOf(raw: Uint8Array, isUtf8: boolean): string {
  const encoding =
    isUtf8 || decodesCleanly(raw, 'utf-8') || !decodesCleanly(raw, 'shift_jis') ? 'utf-8' : 'shift_jis';
  return decodeBytes(raw, encoding).replace(/\\/g, '/').replace(/^\/+/, '');
}

function placeOf(path: string): { folder: string; name: string } {
  const slash = path.lastIndexOf('/');
  return { folder: path.slice(0, Math.max(0, slash)), name: path.slice(slash + 1) };
}

/** What macOS and Windows put beside the files of a folder, which nobody handed over on purpose. */
function isSystemFile(path: string): boolean {
  return /^__MACOSX\/|(^|\/)(\._[^/]*|\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path);
}
