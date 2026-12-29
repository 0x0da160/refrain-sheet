// SPDX-License-Identifier: MIT
/**
 * Formula notation shared by every stage: the formula marker, worksheet-name
 * quoting for cross-sheet references, and A1-style cell, column and row
 * references.
 */

/** True when a string is a formula (leading `=`, at least one more character). */
export function isFormula(input: string): boolean {
  return input.length > 1 && input.startsWith('=');
}

// ---------------------------------------------------------------------------
// Worksheet-name notation (cross-sheet references)
// ---------------------------------------------------------------------------

/**
 * Documented maximum worksheet-name length (characters). Names are trimmed and
 * validated at the command layer; the codec also bounds the stored bytes.
 */
export const MAX_SHEET_NAME_LENGTH = 100;

/**
 * True when a name character conflicts with formula-reference or file-format
 * syntax: a C0 control character or one of `[ ] : \ / ? *`. A single quote is
 * allowed (escaped by doubling inside a quoted reference).
 */
function isDisallowedSheetChar(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return (
    code < 0x20 ||
    ch === '[' ||
    ch === ']' ||
    ch === ':' ||
    ch === '\\' ||
    ch === '/' ||
    ch === '?' ||
    ch === '*'
  );
}

/** True when a trimmed worksheet name is non-empty, within length, and free of disallowed characters. */
export function isValidSheetName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SHEET_NAME_LENGTH) {
    return false;
  }
  for (const ch of trimmed) {
    if (isDisallowedSheetChar(ch)) {
      return false;
    }
  }
  return true;
}

/**
 * The uniqueness key for a worksheet name. Worksheet names are unique
 * case-insensitively (documented policy), matching conventional spreadsheets,
 * so this normalizes to a trimmed, case-folded key.
 */
export function sheetNameKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/**
 * True when a worksheet name must be single-quoted to appear as a formula
 * reference prefix: it is bare-safe only when it reads as one plain identifier
 * token (letter/underscore start, then letters/digits/underscore).
 */
export function sheetNameNeedsQuoting(name: string): boolean {
  return !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

/**
 * Render a worksheet name as a formula-reference prefix, single-quoting and
 * escaping (`'` → `''`) when required so `Quarter 1` becomes `'Quarter 1'` and
 * `O'Brien` becomes `'O''Brien'`.
 */
export function quoteSheetName(name: string): string {
  return sheetNameNeedsQuoting(name) ? `'${name.replace(/'/g, "''")}'` : name;
}

/** The name of one worksheet, or of two with a colon between them, that ends at a `!`. */
const BARE_SHEET = /[^\s'"*[\]\\:/?();{}#=<>&+\-^%,!$@]+(?::[^\s'"*[\]\\:/?();{}#=<>&+\-^%,!$@]+)?(?=!)/uy;

/**
 * The worksheet written at `at` in a formula ahead of a `!`, by a name that
 * reads as no name in a formula and yet has no quotes around it, as other
 * software writes it: `2024_plan!A1`. Null where there is none.
 */
export function bareSheetAt(src: string, at: number): string | null {
  BARE_SHEET.lastIndex = at;
  return BARE_SHEET.exec(src)?.[0] ?? null;
}

/** Whether the word before `at` in a formula goes on with something no name, number or cell has in it. */
export const goesOn = (src: string, at: number): boolean =>
  at < src.length && (src.charCodeAt(at) > 127 || /[A-Za-z_!~`|]/.test(src[at]));

/**
 * The prefix for the same cells on every worksheet from `first` to `last`,
 * with one pair of quotes around both names: `Jan:Mar`, `'Q1:Q4'`. A first
 * name that reads as a cell needs them, or `Q1:Q4!A1` would begin with one.
 */
export function quoteSheetSpan(first: string, last: string): string {
  const plain = !sheetNameNeedsQuoting(first) && !sheetNameNeedsQuoting(last) && !parseRefEx(first);
  return plain ? `${first}:${last}` : `'${`${first}:${last}`.replace(/'/g, "''")}'`;
}

// ---------------------------------------------------------------------------
// Cell reference notation
// ---------------------------------------------------------------------------

export const MAX_REF_COLUMN = 16_383; // 'XFD', a conventional spreadsheet limit
export const MAX_REF_ROW = 9_999_999;

/** The letters of the columns up to `ZZ`, which nearly every reference names. */
const COLUMN_LABELS: string[] = [];

/** Convert a 0-based column index to spreadsheet letters (0 -> A, 26 -> AA). */
export function columnLabel(col: number): string {
  if (col >= 0 && col < 702) {
    return (COLUMN_LABELS[col] ??= lettersOf(col));
  }
  return lettersOf(col);
}

function lettersOf(col: number): string {
  let label = '';
  let n = col;
  for (;;) {
    label = String.fromCharCode(0x41 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
    if (n < 0) break;
  }
  return label;
}

/** Convert column letters to a 0-based index (A -> 0, AA -> 26). */
export function columnIndex(label: string): number {
  let n = 0;
  for (const ch of label.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 0x40);
  }
  return n - 1;
}

export function cellLabel(row: number, col: number): string {
  return `${columnLabel(col)}${row + 1}`;
}

const [DOLLAR, ZERO, SMALL_A] = Array.from('$0a', (ch) => ch.charCodeAt(0));

const COL_LABEL_PATTERN = /^(\$?)([A-Za-z]{1,3})$/;
const ROW_NUMBER_PATTERN = /^(\$?)([1-9][0-9]{0,6})$/;

/**
 * A parsed A1-style cell reference with its `$` absolute markers. The markers
 * never change which cell is referenced; they mark components that stay fixed
 * when the formula is copied/filled (see the module doc).
 */
export interface CellRefEx {
  row: number;
  col: number;
  absRow: boolean;
  absCol: boolean;
}

/**
 * Parse "A1"-style notation (including `$A$1` / `$A1` / `A$1` absolute and
 * mixed forms) into 0-based coordinates, or null.
 */
export function parseRef(text: string): { row: number; col: number } | null {
  const full = parseRefEx(text);
  return full ? { row: full.row, col: full.col } : null;
}

/** Like {@link parseRef} but also reports the `$` absolute markers. */
export function parseRefEx(text: string): CellRefEx | null {
  const absCol = text.charCodeAt(0) === DOLLAR;
  const letters = absCol ? 1 : 0;
  let at = letters;
  let col = 0;
  // `| 32` makes a capital letter a small one, and no other character a letter.
  for (let code = text.charCodeAt(at) | 32; code >= SMALL_A && code < SMALL_A + 26;) {
    col = col * 26 + (code - SMALL_A + 1);
    code = text.charCodeAt(++at) | 32;
  }
  if (at === letters || at > letters + 3) {
    return null;
  }
  const absRow = text.charCodeAt(at) === DOLLAR;
  const digits = absRow ? at + 1 : at;
  const { length } = text;
  if (digits === length || length > digits + 7 || text.charCodeAt(digits) === ZERO) {
    return null;
  }
  let row = 0;
  for (at = digits; at < length; at++) {
    const digit = text.charCodeAt(at) - ZERO;
    if (!(digit >= 0 && digit <= 9)) {
      return null;
    }
    row = row * 10 + digit;
  }
  return col - 1 > MAX_REF_COLUMN || row - 1 > MAX_REF_ROW
    ? null
    : { row: row - 1, col: col - 1, absCol, absRow };
}

/** Render a reference, preserving `$` absolute markers ("A1", "$A$1", …). */
export function refLabel(row: number, col: number, absRow = false, absCol = false): string {
  return `${absCol ? '$' : ''}${columnLabel(col)}${absRow ? '$' : ''}${row + 1}`;
}

/** One endpoint of a whole-column or whole-row span, with its `$` marker. */
export interface SpanEnd {
  index: number;
  abs: boolean;
}

/** Parse a bare column label ("A", "$AB") to a 0-based column index, or null. */
export function parseWholeColumn(text: string): number | null {
  return parseWholeColumnEx(text)?.index ?? null;
}

/** Like {@link parseWholeColumn} but also reports the `$` marker. */
export function parseWholeColumnEx(text: string): SpanEnd | null {
  const m = COL_LABEL_PATTERN.exec(text);
  if (!m) {
    return null;
  }
  const col = columnIndex(m[2]);
  return col >= 0 && col <= MAX_REF_COLUMN ? { index: col, abs: m[1] === '$' } : null;
}

/** Parse a bare row number ("1", "$10") to a 0-based row index, or null. */
export function parseWholeRow(text: string): number | null {
  return parseWholeRowEx(text)?.index ?? null;
}

/** Like {@link parseWholeRow} but also reports the `$` marker. */
export function parseWholeRowEx(text: string): SpanEnd | null {
  const m = ROW_NUMBER_PATTERN.exec(text);
  if (!m) {
    return null;
  }
  const row = Number(m[2]) - 1;
  return row >= 0 && row <= MAX_REF_ROW ? { index: row, abs: m[1] === '$' } : null;
}
