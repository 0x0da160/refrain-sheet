// SPDX-License-Identifier: MIT
/**
 * A table as JSON Lines: one object on each line, its keys from the first
 * row. A new JSONL file is written with it on its first save, and any grid
 * can be exported with it. Keys and values follow the JSON export
 * (`json-export.ts`), except that a cell holding a JSON object or array is
 * written as one, not as text: a JSONL file opened as a table shows such
 * values that way (`csv/jsonl.ts`), and `true`/`false` in small letters.
 *
 * Rows with no value are left out, and so are columns with neither a key nor
 * a value: a new spreadsheet has many of both.
 */
import { nestedJson, readRecords } from '../csv/jsonl';
import { cellToJsonValue, sanitizeFieldNames } from './json-export';

/** The JSON for one cell's text. */
function cellJson(text: string): string {
  if (text === 'true' || text === 'false') return text;
  return nestedJson(text) ?? JSON.stringify(cellToJsonValue(text));
}

/** The JSONL file for `rows`, and its keys in column order (there may be keys and no line). */
export function buildJsonlExport(rows: readonly string[][]): { bytes: Uint8Array; keys: string[] } {
  const header = rows[0] ?? [];
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const used = Array.from({ length: width }, (_, col) => col).filter((col) =>
    rows.some((row) => (row[col] ?? '').trim() !== ''),
  );
  const names = sanitizeFieldNames(Array.from({ length: width }, (_, col) => header[col] ?? ''));
  const keys = used.map((col) => names[col]);
  const encodedKeys = keys.map((key) => JSON.stringify(key));
  const lines: string[] = [];
  for (const row of rows.slice(1)) {
    if (used.every((col) => (row[col] ?? '') === '')) continue;
    lines.push(`{${used.map((col, i) => `${encodedKeys[i]}:${cellJson(row[col] ?? '')}`).join(',')}}\n`);
  }
  return { bytes: new TextEncoder().encode(lines.join('')), keys };
}

/**
 * A JSONL file as one JSON array: its lines as they are, so every value keeps
 * its type and its exact notation. `jsonl` must be a file that reads as a table.
 */
export function jsonlToJson(jsonl: Uint8Array): Uint8Array {
  const lines = new TextDecoder()
    .decode(jsonl)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return new TextEncoder().encode(lines.length === 0 ? '[]' : `[\n  ${lines.join(',\n  ')}\n]`);
}

/** The other way round: the objects of a JSON array as they are, each on a line. `json` must read as a table. */
export function jsonToJsonl(json: Uint8Array): Uint8Array {
  const read = readRecords(json, 'json');
  if (!read.ok) {
    throw new Error(`the JSON file does not read as a table (${read.problem.kind})`);
  }
  return read.table.asLines();
}
