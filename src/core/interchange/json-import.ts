// SPDX-License-Identifier: MIT
/**
 * JSON → workbook import.
 *
 * Reads a flat, tabular subset of JSON — a top-level array of flat objects,
 * the keys in row 1 and then one element per row, columns as the union of
 * every object's keys in first-seen order — into row-major grid values (the
 * shape `buildJsonExport` reads back), following the same lossy
 * "import → new RSF tab" scope already used for `.xlsx`
 * (`src/core/interchange/xlsx/import.ts`). Deeply nested values (an object or array as a property
 * value) have no single standard flattening convention, so a document
 * shaped that way is rejected with a typed error rather than being silently
 * flattened or dropped.
 *
 * A cell shows what the file has. `JSON.parse` only tells whether the file can
 * be read: it rounds a number of many digits and puts keys such as `"1"`
 * first, so the keys and values are taken from the text itself.
 */

import { MAX_IMPORTED_CELLS } from './import-limits';
import { inputOf } from './xlsx/cell-input';

export type JsonImportError =
  | 'invalid-json'
  | 'not-an-array'
  | 'empty-array'
  | 'not-flat-object'
  /** Rows times columns is more than a workbook holds (objects that share few keys make many blank cells). */
  | 'too-large';

export type JsonImportResult =
  { ok: true; rows: string[][]; columnCount: number } | { ok: false; error: JsonImportError };

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/** A string that is a number as anyone writes one, with no more digits than a cell shows (15). */
const PLAIN_NUMBER = /^-?(?=(?:\d\.?){1,15}$)(?:0|[1-9]\d*)(?:\.\d+)?$/;
/** A whole number of more digits than that. */
const LONG_WHOLE_NUMBER = /^-?\d{16,}$/;

/** The text a string stands for, `token` being the string with its quotes and escapes. */
const stringOf = (token: string): string =>
  token.includes('\\') ? (JSON.parse(token) as string) : token.slice(1, -1);

/** `text` in a cell that shows just that, also when a cell would read a number or a formula in it. */
const textInput = (text: string): string => inputOf({ type: 'string', value: text });

/**
 * What a cell gets for a JSON string: a price in quotes stays a number to add
 * up, and a code such as `"00123"` or `"1e3"` stays the text it is.
 */
const stringInput = (text: string): string => (PLAIN_NUMBER.test(text) ? text : textInput(text));

/**
 * What a cell gets for a value, `token` being how the file writes it. A long
 * whole number is text: a cell would show zeros for its last digits, and one
 * that long is more likely an identifier than an amount.
 */
function valueInput(token: string): string {
  switch (token) {
    case 'null':
      return '';
    // As `.xlsx` import shows them (`./xlsx/import.ts`'s `t="b"` case).
    case 'true':
      return 'TRUE';
    case 'false':
      return 'FALSE';
    default:
      if (token.charCodeAt(0) === QUOTE) {
        return stringInput(stringOf(token));
      }
      return LONG_WHOLE_NUMBER.test(token) ? textInput(token) : token;
  }
}

/** Reads the brackets, keys and values of JSON text that `JSON.parse` has accepted, one after another. */
class Tokens {
  private at = 0;

  constructor(private readonly text: string) {}

  /** The next one as the file writes it, or null at the end. */
  next(): string | null {
    const { text } = this;
    while (this.at < text.length && ' \t\r\n,:'.includes(text[this.at])) {
      this.at += 1;
    }
    if (this.at >= text.length) {
      return null;
    }
    const start = this.at;
    if (text.charCodeAt(start) === QUOTE) {
      this.at += 1;
      for (let code = text.charCodeAt(this.at); code !== QUOTE; code = text.charCodeAt(this.at)) {
        this.at += code === BACKSLASH ? 2 : 1;
      }
      this.at += 1;
    } else if ('{}[]'.includes(text[start])) {
      this.at += 1;
    } else {
      while (!' \t\r\n,}]'.includes(text[this.at])) {
        this.at += 1;
      }
    }
    return text.slice(start, this.at);
  }
}

/** Why `text` is not an array of flat objects, or null when it is one. */
function refusal(text: string): JsonImportError | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return 'invalid-json';
  }
  if (!Array.isArray(parsed)) {
    return 'not-an-array';
  }
  if (parsed.length === 0) {
    return 'empty-array';
  }
  const isNested = (value: unknown): boolean => typeof value === 'object' && value !== null;
  const isFlat = (element: unknown): boolean =>
    isNested(element) && !Array.isArray(element) && !Object.values(element as object).some(isNested);
  return parsed.every(isFlat) ? null : 'not-flat-object';
}

/**
 * Parse JSON bytes into a dense grid of cell inputs whose first row is the
 * keys. Never throws: a parse failure or a document shape this importer does
 * not support (not an array, an empty array, or an element that is not a flat
 * object) is reported as a typed error, and nothing is partially returned.
 */
export function parseJsonWorkbook(bytes: Uint8Array): JsonImportResult {
  const text = new TextDecoder('utf-8').decode(bytes);
  const error = refusal(text);
  if (error) {
    return { ok: false, error };
  }

  const columnIndex = new Map<string, number>();
  const rows: string[][] = [];
  let row: string[] = [];
  const tokens = new Tokens(text);
  for (let token = tokens.next(); token !== null; token = tokens.next()) {
    if (token === '{') {
      // Before the row is made: objects that share few keys would fill the memory with blank cells.
      if ((rows.length + 2) * columnIndex.size > MAX_IMPORTED_CELLS) {
        return { ok: false, error: 'too-large' };
      }
      row = new Array<string>(columnIndex.size).fill('');
      rows.push(row);
    } else if (token.charCodeAt(0) === QUOTE) {
      const key = stringOf(token);
      let index = columnIndex.get(key);
      if (index === undefined) {
        index = columnIndex.size;
        columnIndex.set(key, index);
      }
      const value = tokens.next()!;
      // `JSON.parse` drops all but the last value of a key written twice, so `refusal` has not seen this one.
      if (value === '{' || value === '[') {
        return { ok: false, error: 'not-flat-object' };
      }
      row[index] = valueInput(value);
    }
  }
  const columnCount = columnIndex.size;
  if ((rows.length + 1) * columnCount > MAX_IMPORTED_CELLS) {
    return { ok: false, error: 'too-large' };
  }
  // A row read before a later key was met is short of that column.
  for (const short of rows) {
    while (short.length < columnCount) short.push('');
  }
  rows.unshift([...columnIndex.keys()].map(stringInput));
  return { ok: true, rows, columnCount };
}
