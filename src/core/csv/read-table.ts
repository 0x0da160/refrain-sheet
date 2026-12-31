// SPDX-License-Identifier: MIT
/**
 * Reading a CSV or TSV file, before it is a document (`lossless-document.ts`):
 * its encoding, its delimiter, and where its records and fields are.
 */
import { detectDelimiter, type DelimiterId, type ParsedIndex } from './byte-csv-parser';
import {
  checkClean,
  findEncoding,
  isUtf16,
  startsWithBom,
  type EncodingDetection,
  type EncodingId,
} from './encoding';
import { readIndex } from './pieces';
import { utf16ToTableBytes } from './utf16';
import { asPart, type PacedWork } from '../paced-work';

export interface DocumentInterpretation {
  encoding: EncodingId;
  hasBom: boolean;
  delimiter: DelimiterId;
}

/** What is known of a file once it was read. */
export interface TableRead extends DocumentInterpretation {
  tableBytes: Uint8Array;
  index: ParsedIndex;
  /** True when nothing in the file is undecodable. */
  isClean: boolean;
  /** How sure the encoding is. One that the caller named is. */
  detection: EncodingDetection;
}

/** How much of the work is done once the encoding is known, and once the index is there. */
const ENCODING_FOUND = 0.2;
const INDEX_READ = 0.9;

/** The bytes the engine reads for a file in `encoding`: the file's own, except for UTF-16 (see `utf16.ts`). */
export function tableBytesOf(bytes: Uint8Array, encoding: EncodingId): Uint8Array {
  return isUtf16(encoding) ? utf16ToTableBytes(bytes, encoding) : bytes;
}

/** The encoding of those bytes. */
export function tableEncodingOf(encoding: EncodingId): EncodingId {
  return isUtf16(encoding) ? 'utf-8' : encoding;
}

/** Read a file, taking what is `known` of it as given. The work can pause, as the file may be large. */
export function* readTable(
  bytes: Uint8Array,
  known: Partial<DocumentInterpretation> = {},
): PacedWork<TableRead> {
  const detection = known.encoding
    ? named(known.encoding, bytes)
    : yield* asPart(findEncoding(bytes), 0, ENCODING_FOUND);
  const { encoding } = detection;
  const tableBytes = tableBytesOf(bytes, encoding);
  const tableEncoding = tableEncodingOf(encoding);
  const delimiter = known.delimiter ?? detectDelimiter(tableBytes);
  const index = yield* asPart(
    readIndex(tableBytes, delimiter, tableEncoding === 'utf-8'),
    ENCODING_FOUND,
    INDEX_READ,
  );
  const isClean = detection.isClean ?? (yield* asPart(checkClean(tableBytes, tableEncoding), INDEX_READ, 1));
  const hasBom = known.hasBom ?? detection.hasBom;
  return { encoding, hasBom, delimiter, tableBytes, index, isClean, detection };
}

/** The encoding of a file whose reader knows it. */
function named(encoding: EncodingId, bytes: Uint8Array): EncodingDetection {
  return { encoding, hasBom: startsWithBom(bytes, encoding), uncertain: false, unsupportedCandidate: null };
}
