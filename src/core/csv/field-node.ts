// SPDX-License-Identifier: MIT
/**
 * The fields of a table, made from its bytes when they are asked for: the
 * parse index says where each one is and how it is written
 * (`byte-csv-parser.ts`). `LosslessDocument` keeps the ones it made.
 */
import {
  FIELD_STRIDE,
  FLAG_MALFORMED,
  FLAG_QUOTED,
  asciiString,
  unescapeQuotedBytes,
  type FieldNode,
  type ParsedIndex,
} from './byte-csv-parser';
import { decodeBytes, decodesCleanly, type EncodingId } from './encoding';

/**
 * Decode one field's displayed value. Short all-ASCII fields — the bulk of
 * a typical CSV — are built directly from the bytes: every supported
 * encoding maps ASCII bytes to the same code points, so this is exactly
 * what `TextDecoder` returns, without a view allocation and a native call
 * per field. Anything else goes through the encoding's decoder.
 */
export function fieldValue(
  bytes: Uint8Array,
  fields: ParsedIndex['fields'],
  fieldIndex: number,
  encoding: EncodingId,
): string {
  const f = fieldIndex * FIELD_STRIDE;
  const contentStart = fields[f + 2];
  const contentEnd = fields[f + 3];
  const flags = fields[f + 6];
  if ((flags & FLAG_QUOTED) === 0) {
    return (
      asciiString(bytes, contentStart, contentEnd, false) ??
      decodeBytes(bytes.subarray(contentStart, contentEnd), encoding)
    );
  }
  let value =
    asciiString(bytes, contentStart, contentEnd, true) ??
    decodeBytes(unescapeQuotedBytes(bytes.subarray(contentStart, contentEnd)), encoding);
  const end = fields[f + 1];
  const suffixStart = fields[f + 5];
  if ((flags & FLAG_MALFORMED) !== 0 && suffixStart < end) {
    // Junk after the closing quote is part of the displayed value.
    value +=
      asciiString(bytes, suffixStart, end, false) ?? decodeBytes(bytes.subarray(suffixStart, end), encoding);
  }
  return value;
}

/**
 * All there is to know of one field. `bytes` are the ones the positions in
 * `fields` count in; they start at `offset` in the table, where the positions
 * given here count from. Bytes that decode cleanly as a whole have no
 * undecodable field, so the per-field strict decode only runs in the rare
 * ones that do not (`hasUndecodable`).
 */
export function fieldNode(
  bytes: Uint8Array,
  offset: number,
  fields: ParsedIndex['fields'],
  fieldIndex: number,
  encoding: EncodingId,
  hasUndecodable: boolean,
): FieldNode {
  const f = fieldIndex * FIELD_STRIDE;
  const [start, end, contentStart, contentEnd, prefixEnd, suffixStart, flags] = [
    fields[f],
    fields[f + 1],
    fields[f + 2],
    fields[f + 3],
    fields[f + 4],
    fields[f + 5],
    fields[f + 6],
  ];
  const quoted = (flags & FLAG_QUOTED) !== 0;
  const malformed = (flags & FLAG_MALFORMED) !== 0;
  const isUndecodable = (): boolean => {
    const content = bytes.subarray(contentStart, contentEnd);
    return (
      !decodesCleanly(quoted ? unescapeQuotedBytes(content) : content, encoding) ||
      (quoted &&
        malformed &&
        suffixStart < end &&
        !decodesCleanly(bytes.subarray(suffixStart, end), encoding))
    );
  };
  return {
    start: offset + start,
    end: offset + end,
    quoted,
    contentStart: offset + contentStart,
    contentEnd: offset + contentEnd,
    prefixEnd: offset + prefixEnd,
    suffixStart: offset + suffixStart,
    value: fieldValue(bytes, fields, fieldIndex, encoding),
    hasUndecodable: hasUndecodable && isUndecodable(),
    malformed,
  };
}
