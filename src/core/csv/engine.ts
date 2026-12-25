// SPDX-License-Identifier: MIT
import { detectDelimiterJs, parseCsvIndexJs, type DelimiterId, type ParsedIndex } from './byte-csv-parser';
import initWasm, {
  applyReplacements as wasmApplyReplacements,
  countLiteral as wasmCountLiteral,
  parseCsv as wasmParseCsv,
  planReplacements as wasmPlanReplacements,
  rsfArgon2id as wasmArgon2id,
  rsfCrc32 as wasmCrc32,
  rsfDeflate as wasmDeflate,
  rsfInflate as wasmInflate,
  rsfUnzstd as wasmUnzstd,
  rsfZstd as wasmZstd,
  sniffDelimiter as wasmSniffDelimiter,
  statsAggregate as wasmStatsAggregate,
  XlsxSheetReader,
  XlsxSheetWriter,
  XlsxStringsReader,
  XlsxStringsWriter,
  ZipBlocks,
  ZipPacker,
} from '../../generated/refrain_csv_core';
import { WASM_BASE64 } from '../../generated/wasm-payload';
import { readSimpleZstdFrame, writeRawZstdFrame } from '../rsf/zstd-frame';

/**
 * The performance-critical byte-level CSV operations (parsing, structural
 * validation, delimiter sniffing, row indexing, serialization planning) are
 * implemented in Rust and compiled to WebAssembly. The WASM binary is
 * embedded in the bundle as Base64 and instantiated locally — it is never
 * fetched from the filesystem, a server, or a CDN, so the app keeps working
 * when dist/index.html is opened directly via file://.
 *
 * A TypeScript fallback with identical semantics exists for environments
 * where WebAssembly is unavailable or blocked; parity between the two is
 * covered by tests.
 */
export type CsvEngineName = 'wasm' | 'js';

export interface CsvEngine {
  readonly name: CsvEngineName;
  sniffDelimiter(bytes: Uint8Array): DelimiterId;
  parseIndex(bytes: Uint8Array, delimiter: DelimiterId, treatUtf8Bom: boolean): ParsedIndex;
  /**
   * Serialization planning: ordered [kind, a, b] triples describing the
   * output as verbatim copies of the original bytes (kind 0, byte range
   * a..b) plus replacement payload segments (kind 1, payload range a..b).
   */
  planReplacements(bytesLength: number, ranges: Uint32Array, payloadLens: Uint32Array): Uint32Array;
  /** Execute the plan: replace byte ranges, copying all other bytes verbatim. */
  applyReplacements(
    bytes: Uint8Array,
    ranges: Uint32Array,
    payload: Uint8Array,
    payloadLens: Uint32Array,
  ): Uint8Array;
  /**
   * Reduce finite numbers (in cell order) to `[sum, min, max]` for selection
   * statistics. The summation order matches the JS fallback exactly.
   */
  statsAggregate(values: Float64Array): { sum: number; min: number; max: number };
  /** Count non-overlapping occurrences of a literal needle in a haystack. */
  countLiteral(haystack: Uint8Array, needle: Uint8Array): number;
}

/**
 * Compression + checksum primitives for the `.rsf` container, which is
 * Zstandard only (see `knowledge/formats/rsf/index.md`). The WASM-backed
 * codec compresses with `ruzstd` and reads any Zstandard frame. The JS
 * fallback writes a standard frame of Raw (stored) blocks — uncompressed,
 * but still a valid `.zst` frame — and reads frames made of Raw/RLE blocks
 * only, so a compressed file needs the WASM engine.
 */
export interface RsfCodec {
  /** True when {@link compress} actually shrinks the data (the WASM engine). */
  readonly compresses: boolean;
  /** One standard Zstandard frame holding `body`. */
  compress(body: Uint8Array): Uint8Array;
  /**
   * Decode one Zstandard frame to exactly `expectedLen` bytes (bounded by it
   * as a decompression-bomb guard). Null on corruption or a length mismatch;
   * `'needs-wasm'` when the JS fallback meets a compressed block.
   */
  decompress(frame: Uint8Array, expectedLen: number): Uint8Array | null | 'needs-wasm';
  /** CRC-32 (IEEE) of the uncompressed body. */
  crc32(bytes: Uint8Array): number;
}

let crcTable: Uint32Array | null = null;
/** CRC-32 of data read piece by piece: `before` is the value for what came before `bytes`, 0 at the start. */
export function crc32Next(before: number, bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = ~before;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const jsCodec: RsfCodec = {
  compresses: false,
  compress(body) {
    return writeRawZstdFrame(body);
  },
  decompress(frame, expectedLen) {
    const out = readSimpleZstdFrame(frame, expectedLen);
    return out === 'compressed' ? 'needs-wasm' : out;
  },
  crc32: (bytes) => crc32Next(0, bytes),
};

const wasmCodec: RsfCodec = {
  compresses: true,
  compress(body) {
    return wasmZstd(body);
  },
  decompress(frame, expectedLen) {
    const out = wasmUnzstd(frame, expectedLen);
    return out && out.length === expectedLen ? out : null;
  },
  crc32(bytes) {
    return wasmCrc32(bytes) >>> 0;
  },
};

/** The active `.rsf` codec (WASM when available, else the JS raw-block codec). */
export function getRsfCodec(): RsfCodec {
  return activeEngine.name === 'wasm' ? wasmCodec : jsCodec;
}

/**
 * Raw DEFLATE (RFC 1951) decompression to exactly `expectedLen` bytes, for
 * reading `.xlsx` ZIP entries. Needs the WASM engine (null without it).
 */
export function inflateRaw(payload: Uint8Array, expectedLen: number): Uint8Array | null {
  if (activeEngine.name !== 'wasm') {
    return null;
  }
  const out = wasmInflate(payload, expectedLen);
  return out && out.length === expectedLen ? out : null;
}

/**
 * Raw DEFLATE, as a ZIP entry holds it, or null without the WASM engine (the
 * caller then stores the entry uncompressed).
 */
export function deflateRaw(bytes: Uint8Array): Uint8Array | null {
  return activeEngine.name === 'wasm' ? wasmDeflate(bytes) : null;
}

/** One block of a compressed ZIP entry, or the end of the entry after its last. */
export interface DeflateBlock {
  /** The bit of the compressed entry it starts at. */
  bit: number;
  /** How many bytes of the entry come before it, and their checksum. */
  byte: number;
  crc: number;
  /** It is not compressed. */
  stored: boolean;
}

/**
 * {@link inflateRaw}, with where the blocks of `payload` start and the entry
 * ends (`wasm/src/blocks.rs`); null when it is damaged or without the WASM engine.
 */
export function inflateBlocks(
  payload: Uint8Array,
  expectedLen: number,
): { bytes: Uint8Array; blocks: DeflateBlock[] } | null {
  const read = activeEngine.name === 'wasm' ? ZipBlocks.read(payload, expectedLen) : undefined;
  if (!read) {
    return null;
  }
  try {
    const starts = read.starts();
    const blocks: DeflateBlock[] = [];
    for (let i = 0; i < starts.length; i += 4) {
      const [bit, byte, crc, stored] = starts.subarray(i, i + 4);
      blocks.push({ bit, byte, crc, stored: stored === 1 });
    }
    return { bytes: read.bytes(), blocks };
  } finally {
    read.free();
  }
}

/** What compresses a ZIP entry piece by piece (`wasm/src/packed.rs`), or null without the WASM engine. The caller frees it. */
export function newZipPacker(): ZipPacker | null {
  return activeEngine.name === 'wasm' ? new ZipPacker() : null;
}

/** An entry of a ZIP archive as the archive holds it, and what it says of the decompressed bytes. */
export interface ZipData {
  payload: Uint8Array;
  deflated: boolean;
  size: number;
  crc32: number;
}

/** A reader of a worksheet part's cells (`wasm/src/xlsx_read.rs`), or null without the WASM engine. The caller frees it. */
export function openXlsxSheet({ payload, deflated, size, crc32 }: ZipData): XlsxSheetReader | null {
  return activeEngine.name === 'wasm' ? new XlsxSheetReader(payload, deflated, size, crc32) : null;
}

/** A reader of the shared strings part, or null without the WASM engine. The caller frees it. */
export function openXlsxStrings({ payload, deflated, size, crc32 }: ZipData): XlsxStringsReader | null {
  return activeEngine.name === 'wasm' ? new XlsxStringsReader(payload, deflated, size, crc32) : null;
}

/**
 * A writer of a worksheet part's rows (`wasm/src/xlsx_write.rs`), or null
 * without the WASM engine. `rooms` is the room for text in the first columns
 * and `room` that in the others, px. The caller frees it.
 */
export function newXlsxSheet(rooms: readonly number[], room: number): XlsxSheetWriter | null {
  return activeEngine.name === 'wasm' ? new XlsxSheetWriter(Float64Array.from(rooms), room) : null;
}

/** A writer of the shared strings part, or null without the WASM engine. The caller frees it. */
export function newXlsxStrings(): XlsxStringsWriter | null {
  return activeEngine.name === 'wasm' ? new XlsxStringsWriter() : null;
}

/**
 * Argon2id key derivation (RFC 9106, version 0x13) for the encrypted `.rsf`
 * container. The JS engine has no Argon2, so it returns `'needs-wasm'`: the
 * caller must then refuse to open or save an encrypted file, never fall back
 * to plain text. Null when WASM rejects the parameters.
 */
export function deriveRsfKey(
  password: Uint8Array,
  salt: Uint8Array,
  memoryKiB: number,
  passes: number,
  lanes: number,
): Uint8Array | null | 'needs-wasm' {
  if (activeEngine.name !== 'wasm') {
    return 'needs-wasm';
  }
  return wasmArgon2id(password, salt, memoryKiB, passes, lanes) ?? null;
}

const DELIMITER_BY_BYTE: Record<number, DelimiterId> = { 0x2c: ',', 0x3b: ';', 0x09: '\t' };

const PLAN_COPY = 0;
const PLAN_PAYLOAD = 1;

/** Thrown by {@link planReplacementsJs}; the same message as the WASM planner's error. */
const REPLACEMENT_ERROR = 'invalid replacement ranges or payload lengths';

/**
 * JS implementation of serialization planning (mirrors wasm/src/csv.rs).
 * Replacements apply in order of start, then end, so a zero-length insertion
 * comes before a range that starts at the same offset. Ranges may touch but
 * never overlap: overlapping, backward, out-of-bounds or mismatched input
 * throws instead of producing wrong bytes.
 */
export function planReplacementsJs(
  bytesLength: number,
  ranges: Uint32Array,
  payloadLens: Uint32Array,
): Uint32Array {
  const n = payloadLens.length;
  if (ranges.length !== n * 2) {
    throw new Error(REPLACEMENT_ERROR);
  }
  const payloadOffsets = new Uint32Array(n);
  let off = 0;
  for (let i = 0; i < n; i++) {
    if (ranges[i * 2] > ranges[i * 2 + 1] || ranges[i * 2 + 1] > bytesLength) {
      throw new Error(REPLACEMENT_ERROR);
    }
    payloadOffsets[i] = off;
    off += payloadLens[i];
    if (off > 0xffffffff) {
      throw new Error(REPLACEMENT_ERROR);
    }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => ranges[a * 2] - ranges[b * 2] || ranges[a * 2 + 1] - ranges[b * 2 + 1],
  );
  const plan: number[] = [];
  let src = 0;
  for (const i of order) {
    const start = ranges[i * 2];
    const end = ranges[i * 2 + 1];
    if (start < src) {
      // Starts inside the previous range: the two overlap.
      throw new Error(REPLACEMENT_ERROR);
    }
    if (start > src) {
      plan.push(PLAN_COPY, src, start);
    }
    if (payloadLens[i] > 0) {
      plan.push(PLAN_PAYLOAD, payloadOffsets[i], payloadOffsets[i] + payloadLens[i]);
    }
    src = end;
  }
  if (bytesLength > src) {
    plan.push(PLAN_COPY, src, bytesLength);
  }
  return Uint32Array.from(plan);
}

function applyPlan(plan: Uint32Array, bytes: Uint8Array, payload: Uint8Array): Uint8Array {
  let total = 0;
  for (let i = 0; i < plan.length; i += 3) {
    total += plan[i + 2] - plan[i + 1];
  }
  const out = new Uint8Array(total);
  let dst = 0;
  for (let i = 0; i < plan.length; i += 3) {
    const source = plan[i] === PLAN_COPY ? bytes : payload;
    out.set(source.subarray(plan[i + 1], plan[i + 2]), dst);
    dst += plan[i + 2] - plan[i + 1];
  }
  return out;
}

/** JS reduction of finite numbers to sum/min/max (mirrors wasm/src/ops.rs). */
export function statsAggregateJs(values: Float64Array): { sum: number; min: number; max: number } {
  if (values.length === 0) {
    return { sum: 0, min: 0, max: 0 };
  }
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { sum, min, max };
}

/** JS non-overlapping literal byte-count (mirrors wasm/src/ops.rs). */
export function countLiteralJs(haystack: Uint8Array, needle: Uint8Array): number {
  const n = needle.length;
  if (n === 0 || n > haystack.length) {
    return 0;
  }
  let count = 0;
  let i = 0;
  outer: while (i + n <= haystack.length) {
    for (let j = 0; j < n; j++) {
      if (haystack[i + j] !== needle[j]) {
        i += 1;
        continue outer;
      }
    }
    count += 1;
    i += n;
  }
  return count;
}

const jsEngine: CsvEngine = {
  name: 'js',
  sniffDelimiter: detectDelimiterJs,
  parseIndex: parseCsvIndexJs,
  planReplacements: planReplacementsJs,
  applyReplacements(bytes, ranges, payload, payloadLens) {
    return applyPlan(planReplacementsJs(bytes.length, ranges, payloadLens), bytes, payload);
  },
  statsAggregate: statsAggregateJs,
  countLiteral: countLiteralJs,
};

const wasmEngine: CsvEngine = {
  name: 'wasm',
  sniffDelimiter(bytes) {
    return DELIMITER_BY_BYTE[wasmSniffDelimiter(bytes)] ?? ',';
  },
  parseIndex(bytes, delimiter, treatUtf8Bom) {
    const index = wasmParseCsv(bytes, delimiter.charCodeAt(0), treatUtf8Bom);
    try {
      return {
        records: index.records,
        fields: index.fields,
        diagnostics: index.diagnostics,
        lineEndings: { crlf: index.crlf, lf: index.lf, cr: index.cr },
        hasFinalNewline: index.hasFinalNewline,
        bomLength: index.bomLength,
      };
    } finally {
      index.free();
    }
  },
  planReplacements(bytesLength, ranges, payloadLens) {
    return wasmPlanReplacements(bytesLength, ranges, payloadLens);
  },
  applyReplacements(bytes, ranges, payload, payloadLens) {
    return wasmApplyReplacements(bytes, ranges, payload, payloadLens);
  },
  statsAggregate(values) {
    const [sum, min, max] = wasmStatsAggregate(values);
    return { sum, min, max };
  },
  countLiteral(haystack, needle) {
    return wasmCountLiteral(haystack, needle);
  },
};

/** Decode the embedded Base64 WASM binary locally (no fetch, no network). */
export function decodeEmbeddedWasm(base64: string = WASM_BASE64): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

let activeEngine: CsvEngine = jsEngine;
let initPromise: Promise<CsvEngineName> | null = null;

/**
 * Instantiate the embedded WASM core and make it the active engine.
 * Falls back to the TypeScript engine (identical semantics) when
 * WebAssembly is unavailable or blocked; the returned name reports which
 * engine is active. Idempotent.
 */
export function initCsvEngine(): Promise<CsvEngineName> {
  initPromise ??= (async () => {
    try {
      await initWasm({ module_or_path: decodeEmbeddedWasm() });
      activeEngine = wasmEngine;
    } catch (err) {
      console.warn('refrain-csv-core: WASM engine unavailable, using the JS fallback engine.', err);
      activeEngine = jsEngine;
    }
    return activeEngine.name;
  })();
  return initPromise;
}

export function getCsvEngine(): CsvEngine {
  return activeEngine;
}

/** Test hook: force a specific engine (the wasm engine requires initCsvEngine() first). */
export function setCsvEngineForTesting(name: CsvEngineName): void {
  activeEngine = name === 'wasm' ? wasmEngine : jsEngine;
}
