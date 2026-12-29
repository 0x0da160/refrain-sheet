// SPDX-License-Identifier: MIT
/**
 * The formula value model: the single vocabulary every part of the formula
 * engine speaks.
 *
 * A formula value is one of six things:
 *
 * | Kind      | Written as        | Notes                                        |
 * | --------- | ----------------- | -------------------------------------------- |
 * | blank     | `{type:'empty'}`  | An empty cell, or an omitted optional argument |
 * | number    | `{type:'number'}` | Always a **finite** double (see {@link numberValue}) |
 * | text      | `{type:'string'}` | A JavaScript string; may hold any Unicode      |
 * | boolean   | `{type:'boolean'}`| `TRUE` / `FALSE`                               |
 * | error     | `{type:'error'}`  | One of {@link ERROR_CODES}                     |
 * | array     | {@link ValueGrid} | A rectangular block, only where arrays are allowed |
 *
 * Date and time values are **not** a separate kind: they are numbers on the
 * serial scale documented in `date.ts`. That keeps the value model
 * small and makes `=A1+7` (a week later) work without special cases, at the
 * cost of dates displaying as their serial number — see the known-limitations
 * note in `knowledge/formats/rsf/index.md`.
 *
 * ## Coercion rules (authoritative)
 *
 * These are the only conversions the engine performs. Every function documents
 * which one it applies; nothing coerces implicitly outside these helpers.
 *
 * **To number** (`toNumber` in `text-number.ts`) — number → itself; boolean →
 * 1 / 0; blank → 0; text → the number, date or time it is written as, as
 * `VALUE` reads it, or *not a number* (which callers turn into `#VALUE!`);
 * error → not a number (the error propagates instead). An empty or
 * whitespace-only string is not a number.
 *
 * **To text** ({@link coerceToText}) — text → itself; number → its shortest
 * round-tripping decimal form; boolean → `TRUE` / `FALSE`; blank → the empty
 * string; error → not text (the error propagates).
 *
 * **To boolean** ({@link coerceToBoolean}) — boolean → itself; number → false
 * only when zero; blank → false; the text `TRUE` or `FALSE`, in any case → that
 * boolean, and any other text → *not a boolean* (`#VALUE!`); error → not a
 * boolean.
 *
 * **Cells are not converted by aggregation** (`SUM`, `AVERAGE`, `COUNT`,
 * `MEDIAN`, …): it takes the numbers in them and passes over blanks, text and
 * booleans, in a single cell as in a range. What the formula itself holds is
 * converted (`SUM("5", TRUE)` is 6), and so is a cell used directly in
 * arithmetic (`=A1+1` with `A1` empty is 1). This is the conventional
 * spreadsheet split and the two rules are deliberately different.
 *
 * **Errors** propagate through every operator and function unless the function
 * documents that it inspects them (`IFERROR`), counts them (`COUNTA`) or
 * passes over them (`COUNT`, and a range that criteria are tested on), which is
 * why those must evaluate an argument without the caller collapsing errors
 * first.
 *
 * Nothing here touches the DOM, the network, `eval`, or `new Function`.
 */
import type { ColumnNotes } from './column-notes';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Every error a formula can evaluate to.
 *
 * `#ERROR!` and `#CYCLE!` predate this list and are specific to this engine
 * (a formula that does not parse, and a circular reference). The rest use the
 * conventional spreadsheet spellings so a formula copied from a spreadsheet
 * reads the same way here.
 */
export type ErrorCode =
  | '#ERROR!'
  | '#NAME?'
  | '#VALUE!'
  | '#DIV/0!'
  | '#REF!'
  | '#CYCLE!'
  | '#N/A'
  | '#NUM!'
  | '#NULL!'
  | '#SPILL!'
  | '#CALC!';

/**
 * Error literals recognised by the tokenizer, **longest first** so that
 * scanning `#NAME?` never stops early on a shorter prefix.
 */
export const ERROR_CODES: readonly ErrorCode[] = [
  '#DIV/0!',
  '#SPILL!',
  '#ERROR!',
  '#CYCLE!',
  '#VALUE!',
  '#NAME?',
  '#CALC!',
  '#NULL!',
  '#NUM!',
  '#REF!',
  '#N/A',
];

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export type FormulaValue =
  /**
   * `written` is the text of the cell a date or time was typed into. The
   * number goes on with it wherever it is only passed on (`=A1`, `SORT`), and
   * shows that way in a cell without a number format.
   */
  | { type: 'number'; value: number; written?: string }
  | { type: 'string'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'empty' }
  | { type: 'error'; code: ErrorCode };

export const EMPTY_VALUE: FormulaValue = { type: 'empty' };
const TRUE_VALUE: FormulaValue = { type: 'boolean', value: true };
const FALSE_VALUE: FormulaValue = { type: 'boolean', value: false };

/**
 * A number value. Non-finite results (overflow, `0/0`, `Infinity`) are **not**
 * representable: they become `#NUM!`, so no downstream code has to defend
 * against `NaN` or `Infinity` leaking into a cell.
 */
export function numberValue(value: number): FormulaValue {
  return Number.isFinite(value) ? { type: 'number', value } : { type: 'error', code: '#NUM!' };
}

export function textValue(value: string): FormulaValue {
  return { type: 'string', value };
}

export function booleanValue(value: boolean): FormulaValue {
  return value ? TRUE_VALUE : FALSE_VALUE;
}

export function errorValue(code: ErrorCode): FormulaValue {
  return { type: 'error', code };
}

/** The first error among the given values, or null when none is an error. */
export function firstError(...values: FormulaValue[]): FormulaValue | null {
  for (const v of values) {
    if (v.type === 'error') {
      return v;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Arrays
// ---------------------------------------------------------------------------

/**
 * A rectangular block of values: the result of a dynamic-array function and
 * the materialized form of a range argument. Always `rows × cols` with every
 * row exactly `cols` long — callers may index without bounds checks.
 *
 * A grid never contains another grid: arrays do not nest.
 */
export interface ValueGrid {
  readonly rows: number;
  readonly cols: number;
  /** Row-major cells; `cells[r][c]` with `r < rows`, `c < cols`. */
  readonly cells: readonly (readonly FormulaValue[])[];
  /**
   * The same cells in typed, column-wise form, when the grid is one long
   * column of a worksheet and the workbook can supply it (see
   * {@link ColumnData}); null or absent otherwise. A function that scans a
   * very large range reads this instead of `cells`, which would cost one
   * object per cell.
   */
  column?(): ColumnData | null;
  /** One of the cells, without reading the others from the worksheet. */
  one?(row: number, col: number): FormulaValue;
}

/** What `kinds[i]` of a {@link ColumnData} says the cell holds. */
export const KIND_EMPTY = 0;
export const KIND_NUMBER = 1;
export const KIND_STRING = 2;
export const KIND_BOOLEAN = 3;
export const KIND_ERROR = 4;

/**
 * One column of worksheet cells as typed arrays: the value model above, laid
 * out column-wise so a scan over a million rows touches three arrays instead
 * of a million value objects. It holds exactly what the cells evaluate to —
 * a number is the same double, text is the same string — so a function may
 * read either form and must compute the same result from both.
 *
 * Row `i` of the view (`0 <= i < length`) is index `offset + i` of each array:
 * `kinds` is the cell's kind (`KIND_*`); `nums` its number, or 1 / 0 for a
 * boolean; `ids` its text as an index into `strings`, or its error as an index
 * into {@link ERROR_CODES}.
 */
export interface ColumnData {
  readonly length: number;
  readonly offset: number;
  readonly kinds: Uint8Array;
  readonly nums: Float64Array;
  readonly ids: Int32Array;
  /** Every distinct text of the column, indexed by `ids`. */
  readonly strings: readonly string[];
  /**
   * Where a scan may keep what it derived from this column (which rows
   * satisfy a criterion), to reuse while the column is unchanged. Whoever
   * owns the column starts a new one the moment any row changes. Absent when
   * nothing can be kept.
   */
  readonly notes?: ColumnNotes;
}

/** Build a grid from row-major cells, trusting (and asserting) rectangularity. */
export function makeGrid(cells: readonly (readonly FormulaValue[])[]): ValueGrid {
  const rows = cells.length;
  const cols = rows === 0 ? 0 : cells[0].length;
  return { rows, cols, cells };
}

/** A 1×1 grid holding one value. */
export function scalarGrid(value: FormulaValue): ValueGrid {
  return { rows: 1, cols: 1, cells: [[value]] };
}

/** The grid's cells in row-major order as a flat list. */
export function flattenGrid(grid: ValueGrid): FormulaValue[] {
  const out: FormulaValue[] = [];
  for (let r = 0; r < grid.rows; r++) {
    const row = grid.cells[r];
    for (let c = 0; c < grid.cols; c++) {
      out.push(row[c]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Documented limits
// ---------------------------------------------------------------------------
//
// Every bound below exists so a formula typed by a user — or arriving inside an
// untrusted `.rsf` file — cannot hang the tab, exhaust memory, or blow the
// stack. They are deliberately generous for real spreadsheets and hard for
// abusive ones. `knowledge/operations/security-threat-model.md` documents them as a group.

/** Longest formula source accepted, in UTF-16 code units. */
export const MAX_FORMULA_LENGTH = 8192;

/** Maximum arguments in one function call. */
export const MAX_FUNCTION_ARGS = 255;

/** Maximum cells visited by one range/array argument. */
export const MAX_RANGE_CELLS = 2_000_000;

/** Maximum rows a dynamic array may spill. */
export const MAX_ARRAY_ROWS = 100_000;

/** Maximum columns a dynamic array may spill. */
export const MAX_ARRAY_COLS = 16_384;

/** Maximum cells one dynamic array may produce (rows × cols). */
export const MAX_ARRAY_CELLS = 1_000_000;

/** Maximum characters a text function may return. */
export const MAX_TEXT_LENGTH = 32_767;

/** Maximum characters in one criteria string. */
export const MAX_CRITERIA_LENGTH = 512;

/** Maximum criteria_range/criterion pairs for COUNTIFS / SUMIFS / AVERAGEIFS. */
export const MAX_CRITERIA_PAIRS = 32;

/** Maximum sort_index/order pairs accepted by SORT. */
export const MAX_SORT_KEYS = 8;

/** Maximum delimiters (column and row together) one TEXTSPLIT call may search for. */
export const MAX_SPLIT_DELIMITERS = 32;

// ---------------------------------------------------------------------------
// Coercion
// ---------------------------------------------------------------------------

/**
 * Parse text as a number using the documented rule: surrounding whitespace is
 * ignored and the remainder must be a complete finite JavaScript numeric
 * literal. An empty or whitespace-only string is not a number.
 *
 * `Number('')` is 0 and `Number('  ')` is 0 in JavaScript, which is why the
 * empty check comes first — treating `""` as zero would make `=""+1` equal 1
 * instead of the `#VALUE!` a spreadsheet produces.
 */
export function parseNumericText(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') {
    return null;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** The most digits a number is written with, unless it is a whole number that is exact. */
const TEXT_DIGITS = 15;
/** The most characters of a number, without its sign, before it is written with an exponent. */
const MAX_PLAIN_LENGTH = 20;

/**
 * A number as text, the way the grid shows it and `&` joins it: rounded to 15
 * digits, so `0.1+0.2` is `0.3`, and with an exponent (`1E+21`, `1.5E-07`)
 * where it would need more than 20 characters without one. A whole number up
 * to 2^53 keeps every digit, because it may be an identifier.
 */
export function numberToText(value: number): string {
  const shortest = String(value);
  if (Number.isSafeInteger(value) || (shortest.length <= TEXT_DIGITS && !shortest.includes('e'))) {
    return shortest;
  }
  const [mantissa, power] = Math.abs(value)
    .toExponential(TEXT_DIGITS - 1)
    .split('e');
  const digits = mantissa.replace('.', '').replace(/0+$/, '');
  return (value < 0 ? '-' : '') + (plainNumber(digits, Number(power)) ?? withExponent(digits, Number(power)));
}

/** `0.digits` times ten to the `power + 1` in full, or null when that is too long. */
function plainNumber(digits: string, power: number): string | null {
  const whole =
    power < 0 ? '0' : digits.slice(0, power + 1).padEnd(Math.min(power, MAX_PLAIN_LENGTH) + 1, '0');
  const decimals =
    power < 0 ? '0'.repeat(Math.min(-power - 1, MAX_PLAIN_LENGTH)) + digits : digits.slice(power + 1);
  const text = decimals === '' ? whole : `${whole}.${decimals}`;
  return text.length > MAX_PLAIN_LENGTH ? null : text;
}

function withExponent(digits: string, power: number): string {
  const mantissa = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  return `${mantissa}E${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(2, '0')}`;
}

/** Coerce to text per the module's documented rules, or null for an error. */
export function coerceToText(value: FormulaValue): string | null {
  switch (value.type) {
    case 'string':
      return value.value;
    case 'number':
      return numberToText(value.value);
    case 'boolean':
      return value.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return '';
    case 'error':
      return null;
  }
}

/** Coerce to a boolean per the module's documented rules, or null. */
export function coerceToBoolean(value: FormulaValue): boolean | null {
  switch (value.type) {
    case 'boolean':
      return value.value;
    case 'number':
      return value.value !== 0;
    case 'empty':
      return false;
    case 'string':
      return /^true$/i.test(value.value) ? true : /^false$/i.test(value.value) ? false : null;
    case 'error':
      return null;
  }
}

/**
 * A value as text that reads back as the same value: a number with every
 * digit it has, a date as it was typed. For what is stored, exported or
 * counted, not shown.
 */
export function exactText(value: FormulaValue): string {
  return value.type === 'number' ? (value.written ?? String(value.value)) : formatValue(value);
}

/** Render a formula value for display in the grid. */
export function formatValue(value: FormulaValue): string {
  switch (value.type) {
    case 'number':
      return value.written ?? numberToText(value.value);
    case 'string':
      return value.value;
    case 'boolean':
      return value.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return '';
    case 'error':
      return value.code;
  }
}

/**
 * Coerce a literal cell string to a formula value: numeric-looking strings
 * become numbers, empty strings the blank value, everything else text.
 *
 * Error codes typed literally into a cell stay **text**. A cell reading
 * `#REF!` because the user typed it is data, not a propagating error; only the
 * engine creates error values.
 */
export function literalToValue(input: string): FormulaValue {
  if (input === '') {
    return EMPTY_VALUE;
  }
  const n = parseNumericText(input);
  return n === null ? { type: 'string', value: input } : { type: 'number', value: n };
}

/**
 * Compare two values for sorting, for lookups that need an order and for
 * `=`/`<`/`>`, using the documented total order across types:
 *
 *   numbers < text < booleans < errors < blanks
 *
 * Within a kind: numbers compare numerically; text compares by UTF-16 code
 * unit without regard to case (`"a"` and `"A"` are equal); `FALSE < TRUE`;
 * errors compare by their position in {@link ERROR_CODES}; blanks are equal.
 *
 * It is a *total* order, so sorting is deterministic for any mix of types.
 */
export function compareValues(a: FormulaValue, b: FormulaValue): number {
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) {
    return ra < rb ? -1 : 1;
  }
  switch (a.type) {
    case 'number':
      return cmpNumber(a.value, (b as { type: 'number'; value: number }).value);
    case 'string': {
      const [x, y] = [foldCase(a.value), foldCase((b as { type: 'string'; value: string }).value)];
      return x < y ? -1 : x > y ? 1 : 0;
    }
    case 'boolean': {
      const other = (b as { type: 'boolean'; value: boolean }).value;
      return a.value === other ? 0 : a.value ? 1 : -1;
    }
    case 'error': {
      const ia = ERROR_CODES.indexOf(a.code);
      const ib = ERROR_CODES.indexOf((b as { type: 'error'; code: ErrorCode }).code);
      return cmpNumber(ia, ib);
    }
    case 'empty':
      return 0;
  }
}

function cmpNumber(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function typeRank(value: FormulaValue): number {
  switch (value.type) {
    case 'number':
      return 0;
    case 'string':
      return 1;
    case 'boolean':
      return 2;
    case 'error':
      return 3;
    case 'empty':
      return 4;
  }
}

/**
 * Equality used by lookup and de-duplication (`XLOOKUP`, `VLOOKUP`, `MATCH`,
 * `UNIQUE`, `COUNTIF` with a plain value).
 *
 * Text matches **case-insensitively**, as it does everywhere but in `EXACT`,
 * `FIND` and `SUBSTITUTE`. A blank equals another blank, and equals the empty
 * string. Errors never match anything, including an identical error — an error
 * is a failure, not a key.
 */
export function valuesEqual(a: FormulaValue, b: FormulaValue): boolean {
  if (a.type === 'error' || b.type === 'error') {
    return false;
  }
  const aBlank = a.type === 'empty' || (a.type === 'string' && a.value === '');
  const bBlank = b.type === 'empty' || (b.type === 'string' && b.value === '');
  if (aBlank || bBlank) {
    return aBlank && bBlank;
  }
  if (a.type === 'string' && b.type === 'string') {
    return foldCase(a.value) === foldCase(b.value);
  }
  if (a.type === 'boolean' || b.type === 'boolean') {
    return a.type === b.type && a.type === 'boolean' && a.value === (b as typeof a).value;
  }
  const na = a.type === 'number' ? a.value : null;
  const nb = b.type === 'number' ? b.value : null;
  if (na !== null && nb !== null) {
    return na === nb;
  }
  // A number never equals text in a lookup, matching conventional spreadsheets
  // (a numeric-looking *string* key does not find a numeric cell).
  return false;
}

/** `value` to 15 digits: a multiple of a decimal step without the last binary digits (3 * 0.1 is 0.3). */
export const decimal = (value: number): number => Number(value.toPrecision(15));

/**
 * The case-folding used for lookup and criteria matching. `toLowerCase()`
 * without a locale is deliberate: a locale-sensitive fold would make a
 * workbook's results depend on the host's language, which the offline,
 * portable-file guarantee forbids.
 */
export function foldCase(text: string): string {
  return text.toLowerCase();
}

/**
 * A key that groups values which {@link valuesEqual} considers equal, for
 * de-duplication in `UNIQUE` and `MODE.SNGL`. Values with no key (errors)
 * return null and must be handled explicitly by the caller.
 */
export function equalityKey(value: FormulaValue): string | null {
  switch (value.type) {
    case 'error':
      return null;
    case 'empty':
      return 's:';
    case 'string':
      return value.value === '' ? 's:' : `s:${foldCase(value.value)}`;
    case 'number':
      return `n:${value.value}`;
    case 'boolean':
      return `b:${value.value ? 1 : 0}`;
  }
}
