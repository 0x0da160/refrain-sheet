// SPDX-License-Identifier: MIT
/**
 * Lossy RSF → CSV export planning and encoding.
 *
 * The export serializes the *displayed* (calculated) values of a spreadsheet
 * document into plain CSV with a user-chosen encoding, line-ending style, and
 * BOM behavior. It never touches the source document. Validation follows the
 * same rules as saving CSV documents: characters the target encoding cannot
 * represent cancel the export unless the user explicitly opts into the
 * documented numeric-character-reference replacement.
 *
 * The scan phase is exposed per-row so the command layer can time-slice it
 * (with progress) for large sheets; the final join/encode is a single
 * synchronous step over the already-prepared rows.
 */
import type { DelimiterId } from '../csv/byte-csv-parser';
import {
  encodeText,
  findUnrepresentableChars,
  isUtf16,
  replaceUnrepresentableChars,
  type EncodingId,
} from '../csv/encoding';
import type { NcrCellReport, UnrepresentableCell } from '../csv/serializer';

export type CsvLineEnding = 'crlf' | 'lf' | 'cr';

/** `minimal` quotes a field only when the delimiter, quotes, or line breaks require it (RFC 4180 common practice); `always` quotes every field. */
type CsvQuoteStyle = 'minimal' | 'always';

export interface CsvExportOptions {
  encoding: EncodingId;
  /** Prepend a UTF-8 BOM. A choice for UTF-8 only: UTF-16 always gets its BOM, the other encodings have none. */
  bom: boolean;
  lineEnding: CsvLineEnding;
  /** `keep` uses the source document's own delimiter; otherwise overrides it. */
  delimiter: 'keep' | DelimiterId;
  quoteStyle: CsvQuoteStyle;
}

export const DEFAULT_CSV_EXPORT_OPTIONS: CsvExportOptions = {
  encoding: 'utf-8',
  bom: false,
  lineEnding: 'lf',
  delimiter: 'keep',
  quoteStyle: 'minimal',
};

const LINE_ENDING_TEXT: Record<CsvLineEnding, string> = {
  crlf: '\r\n',
  lf: '\n',
  cr: '\r',
};

/** Accumulated result of the per-row export scan. */
export interface CsvExportScan {
  /** Validated (and, with `allowNcr`, already-replaced) cell texts, row-major. */
  rows: string[][];
  unrepresentable: UnrepresentableCell[];
  ncrReplacements: NcrCellReport[];
}

export function newCsvExportScan(): CsvExportScan {
  return { rows: [], unrepresentable: [], ncrReplacements: [] };
}

/**
 * Validate one row of display values against the target encoding and append
 * it to the scan. Without `allowNcr`, unrepresentable characters are reported
 * per cell (the export is expected to be cancelled); with it they are
 * replaced by numeric character references and counted per cell.
 */
export function scanCsvExportRow(
  scan: CsvExportScan,
  row: number,
  values: string[],
  encoding: EncodingId,
  allowNcr: boolean,
): void {
  const out: string[] = [];
  for (let col = 0; col < values.length; col++) {
    let text = values[col];
    if (encoding !== 'utf-8') {
      const bad = findUnrepresentableChars(text, encoding);
      if (bad.length > 0) {
        if (!allowNcr) {
          scan.unrepresentable.push({ row, col, chars: bad });
        } else {
          const replaced = replaceUnrepresentableChars(text, encoding);
          text = replaced.text;
          scan.ncrReplacements.push({ row, col, count: replaced.count });
        }
      }
    }
    out.push(text);
  }
  scan.rows.push(out);
}

/** Quote a field per `quoteStyle`: always, or only when the delimiter, quotes, or line breaks require it. */
function csvField(text: string, delimiter: DelimiterId, quoteStyle: CsvQuoteStyle): string {
  const needsQuoting =
    quoteStyle === 'always' ||
    text.includes(delimiter) ||
    text.includes('"') ||
    text.includes('\r') ||
    text.includes('\n');
  if (needsQuoting) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Join scanned rows into CSV text and encode it. `documentDelimiter` is used
 * unless `options.delimiter` overrides it. The selected line ending
 * terminates every record (including the last); the BOM is applied exactly
 * as requested for UTF-8, and always for UTF-16.
 */
export function buildCsvExportBytes(
  rows: string[][],
  documentDelimiter: DelimiterId,
  options: CsvExportOptions,
): Uint8Array {
  const delimiter = options.delimiter === 'keep' ? documentDelimiter : options.delimiter;
  const eol = LINE_ENDING_TEXT[options.lineEnding];
  const parts: string[] = [];
  for (const row of rows) {
    parts.push(row.map((v) => csvField(v, delimiter, options.quoteStyle)).join(delimiter));
    parts.push(eol);
  }
  const bom = isUtf16(options.encoding) || (options.bom && options.encoding === 'utf-8');
  // As a character, the BOM is encoded like the rest of the text.
  return encodeText((bom ? '\ufeff' : '') + parts.join(''), options.encoding);
}

export type CsvExportResult =
  | { ok: true; bytes: Uint8Array; ncrReplacements: NcrCellReport[] }
  | { ok: false; unrepresentable: UnrepresentableCell[] };

/** One-shot export of a value matrix (scan + encode); used directly by tests. */
export function encodeCsvExport(
  values: string[][],
  delimiter: DelimiterId,
  options: CsvExportOptions,
  allowNcr = false,
): CsvExportResult {
  const scan = newCsvExportScan();
  for (let r = 0; r < values.length; r++) {
    scanCsvExportRow(scan, r, values[r], options.encoding, allowNcr);
  }
  if (scan.unrepresentable.length > 0) {
    return { ok: false, unrepresentable: scan.unrepresentable };
  }
  return {
    ok: true,
    bytes: buildCsvExportBytes(scan.rows, delimiter, options),
    ncrReplacements: scan.ncrReplacements,
  };
}
