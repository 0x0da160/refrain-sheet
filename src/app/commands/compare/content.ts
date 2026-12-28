// SPDX-License-Identifier: MIT
/** What the two files of a comparison hold, as the comparison reads it: rows of text, or one text. */
import type { Pace } from '../../../core/compare/sequence';
import { decodeBytes, type EncodingId } from '../../../core/csv/encoding';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import { serializeDocument } from '../../../core/csv/serializer';
import { isCsv, isWorkbook } from '../../../core/editor-document';
import type { RsfDocument } from '../../../core/rsf/document';
import { valueText } from '../../../core/workbook/cell/number-format';
import type { Worksheet } from '../../../core/workbook/worksheet';
import { comparedDocument, type ComparedFile } from '../../state/comparisons';

/** Compare the rows and columns of two tables, or the lines of two texts. */
export type CompareAs = 'table' | 'text';

/**
 * The most cells read from each file. A table past it is compared up to
 * there, and the comparison says so.
 */
export const MAX_COMPARED_CELLS = 5_000_000;

export interface ComparedTable {
  rows: string[][];
  /** The line of the file each row starts on, from 0; null for a worksheet, which has no lines. */
  lines: number[] | null;
  /** How many rows the file has, when not all of them were read; else null. */
  cutFrom: number | null;
}

/** How a file is written, where the comparison shows it. */
export interface WrittenAs {
  encoding: EncodingId;
  bom: boolean;
  lineEndings: 'crlf' | 'lf' | 'cr' | 'mixed' | 'none';
}

/** The worksheet a comparison reads from a workbook: the one picked, while it is there. */
export function comparedSheet(file: ComparedFile): Worksheet | null {
  const doc = comparedDocument(file);
  if (!isWorkbook(doc)) {
    return null;
  }
  return (file.sheetId === null ? undefined : doc.sheetById(file.sheetId)) ?? doc.activeSheet;
}

/** How `file` can be compared: as a table, as text, or a CSV file as both. The usual way is first. */
export function waysToCompare(file: ComparedFile): CompareAs[] {
  if (isCsv(comparedDocument(file))) {
    return ['table', 'text'];
  }
  return comparedSheet(file)?.kind === 'grid' ? ['table'] : ['text'];
}

/** The ways both files can be compared in; none for a table and a text. */
export function sharedWays(left: ComparedFile, right: ComparedFile): CompareAs[] {
  const other = waysToCompare(right);
  return waysToCompare(left).filter((way) => other.includes(way));
}

const lineBreaksIn = (text: string): number =>
  text.includes('\n') || text.includes('\r') ? (text.match(/\r\n|\r|\n/g)?.length ?? 0) : 0;

/** Every how many rows a long read asks for a rest. */
const REST_ROWS = 256;

async function readCsvRows(doc: LosslessDocument, pace: Pace): Promise<ComparedTable> {
  const rows: string[][] = [];
  const lines: number[] = [];
  const total = doc.rowCount;
  let line = 0;
  let cells = 0;
  for (let r = 0; r < total && cells < MAX_COMPARED_CELLS; r++) {
    const row = Array.from({ length: doc.fieldCount(r) }, (_, c) => doc.getDisplayValue(r, c));
    lines.push(line);
    line += 1 + row.reduce((breaks, value) => breaks + lineBreaksIn(value), 0);
    cells += Math.max(1, row.length);
    rows.push(row);
    const wait = r % REST_ROWS === 0 ? pace() : null;
    if (wait) await wait;
  }
  return { rows, lines, cutFrom: rows.length < total ? total : null };
}

async function readSheetRows(doc: RsfDocument, sheet: Worksheet, pace: Pace): Promise<ComparedTable> {
  const { rows: total, cols } = sheet.usedExtent();
  const rows: string[][] = [];
  for (let r = 0; r < total && rows.length * cols < MAX_COMPARED_CELLS; r++) {
    rows.push(
      Array.from({ length: cols }, (_, c) =>
        valueText(doc.evaluateInSheet(sheet, r, c), sheet.getStyle(r, c)?.numberFormat, doc.displayLanguage),
      ),
    );
    const wait = r % REST_ROWS === 0 ? pace() : null;
    if (wait) await wait;
  }
  return { rows, lines: null, cutFrom: rows.length < total ? total : null };
}

/** The rows of `file`, headings included: a worksheet's cells as their computed values. */
export function readTable(file: ComparedFile, pace: Pace): Promise<ComparedTable> {
  const doc = comparedDocument(file);
  return isWorkbook(doc)
    ? readSheetRows(doc, comparedSheet(file) ?? doc.activeSheet, pace)
    : readCsvRows(doc, pace);
}

/** The text of `file`: a CSV file as saving it now would write it, or a text document. */
export function readText(file: ComparedFile): string {
  const doc = comparedDocument(file);
  if (isWorkbook(doc)) {
    return (comparedSheet(file) ?? doc.activeSheet).getValue(0, 0);
  }
  let bytes = doc.bytes;
  if (doc.isDirty) {
    const written = serializeDocument(doc, undefined, true);
    if (written.ok) bytes = written.bytes;
  }
  return decodeBytes(bytes, doc.encoding).replace(/^\ufeff/, '');
}

/** The encoding and line endings of `file`, or null for a workbook, which has none. */
export function writtenAs(file: ComparedFile): WrittenAs | null {
  const doc = comparedDocument(file);
  if (isCsv(doc)) {
    const { crlf, lf, cr } = doc.lineEndings;
    const kinds: Array<WrittenAs['lineEndings']> = [];
    if (crlf > 0) kinds.push('crlf');
    if (lf > 0) kinds.push('lf');
    if (cr > 0) kinds.push('cr');
    const lineEndings = kinds.length > 1 ? 'mixed' : (kinds[0] ?? 'none');
    return { encoding: doc.encoding, bom: doc.hasBom, lineEndings };
  }
  const format = file.tab ? file.tab.textFile : (file.loaded?.textFile ?? null);
  return format ? { encoding: format.encoding, bom: format.bom, lineEndings: format.lineEnding } : null;
}

/** Whether both files hold the same bytes, where that is known (two CSV files as they were opened). */
export function sameBytes(left: ComparedFile, right: ComparedFile): boolean {
  const a = comparedDocument(left);
  const b = comparedDocument(right);
  return (
    isCsv(a) &&
    isCsv(b) &&
    !a.isDirty &&
    !b.isDirty &&
    a.bytes.length === b.bytes.length &&
    a.bytes.every((byte, i) => byte === b.bytes[i])
  );
}
