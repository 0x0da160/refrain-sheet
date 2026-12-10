// SPDX-License-Identifier: MIT
/**
 * Deterministic spreadsheet filtering for RSF documents.
 *
 * A {@link SheetFilter} describes one filtered rectangular range: which rows
 * are *data* rows (below the optional header row), and per-column criteria.
 * Rows whose data fails the criteria are hidden **visually only** — their
 * values, identity, formulas, references, heights, and history behavior are
 * untouched, and formula evaluation always uses the normal sheet model (no
 * filter-aware functions exist in the formula specification).
 *
 * Combination semantics (documented, localized in the filter dialog):
 * - Conditions inside one column combine with the column's own AND/OR choice.
 * - A column's selected-values list (when limited) is an additional condition
 *   the row must also satisfy (AND with the column's conditions).
 * - Criteria across different columns always combine with AND.
 *
 * What each kind of condition reads:
 * - **Text** conditions read the *displayed* value. With the column's `fold`
 *   flag they compare after Unicode NFKC normalization and lowercasing, so
 *   `ＡＢＣ`, `abc` and `ABC` are the same; without it they are exact.
 *   `matches`/`notMatches` take a whole-cell pattern where `*` is any run of
 *   characters, `?` one character, and `~` escapes either.
 * - **Number** and **rank** conditions read the cell's *number* (its computed
 *   value, whatever number format displays it — see {@link FilterSource}),
 *   falling back to `parseFilterNumber` on the displayed text.
 * - **Date** conditions read dates written as text (`2025-04-01`,
 *   `2025/4/1`, `2025年4月1日`; see `parseFilterDate`). Relative ones
 *   (today, this month, the last N days, …) use the source's `today`.
 * - **Rank** conditions (top/bottom N or N %, above/below average) are
 *   measured over every data row of the range, not only the rows the other
 *   columns leave visible.
 *
 * The hidden-row set is a snapshot taken when the filter is applied, edited,
 * or restored (open/undo/redo) — editing a cell afterwards does not
 * automatically re-evaluate the filter (Data > Reapply Filter does). This
 * matches conventional spreadsheets and keeps every keystroke O(1).
 *
 * Everything here is pure and DOM-free; predicates never use regular
 * expressions, `eval`, or any dynamic code — only plain string/number
 * comparisons on the cell values, and a linear-time wildcard scan.
 *
 * This module holds the shapes, bounds, validation and equality; the
 * matcher is `match.ts`, the number/date/text readers `values.ts`, and
 * moving a filter with structural edits `shift.ts`. `index.ts` is the
 * import surface.
 */
import { parseFilterDate } from './values';

// ----- Bounds (shared by the UI and the RSF codec) ---------------------------
// Persisted filter metadata is validated against these on load; the UI
// enforces them on creation so a filter within bounds always round-trips.

/**
 * Maximum data rows a filter range may cover, not counting its header row
 * (keeps evaluation bounded). A filter over a whole sheet of this many data
 * rows with a header row spans one row more than this.
 */
export const MAX_FILTER_ROWS = 1_000_000;
/** Maximum columns that may carry criteria in one filter. */
const MAX_FILTER_COLUMNS = 64;
/** Maximum comparison conditions per column. */
export const MAX_FILTER_CONDITIONS = 4;
/** Maximum entries in a column's selected-values list. */
export const MAX_FILTER_VALUES = 1000;
/** Maximum length (UTF-16 code units) of any filter comparison string/value. */
const MAX_FILTER_STRING = 1024;
/** Largest "last N days" a date condition accepts (about a century). */
export const MAX_FILTER_DAYS = 36_600;

/** Text comparison operators (on the displayed value). */
export const FILTER_TEXT_OPS = [
  'contains',
  'notContains',
  'equals',
  'notEquals',
  'beginsWith',
  'endsWith',
  'blank',
  'notBlank',
  'matches',
  'notMatches',
] as const;
export type FilterTextOp = (typeof FILTER_TEXT_OPS)[number];

/** Numeric comparison operators (on the cell's number). */
export const FILTER_NUMBER_OPS = [
  'numEquals',
  'numNotEquals',
  'numGreater',
  'numGreaterEq',
  'numLess',
  'numLessEq',
  'numBetween',
] as const;
export type FilterNumberOp = (typeof FILTER_NUMBER_OPS)[number];

/** Date operators (on dates written as text). */
export const FILTER_DATE_OPS = [
  'dateEquals',
  'dateBefore',
  'dateAfter',
  'dateBetween',
  'today',
  'yesterday',
  'thisMonth',
  'lastMonth',
  'thisYear',
  'lastYear',
  'lastDays',
] as const;
export type FilterDateOp = (typeof FILTER_DATE_OPS)[number];

/** Rank operators (on the cell's number, measured over the whole range). */
export const FILTER_RANK_OPS = ['top', 'bottom', 'aboveAverage', 'belowAverage'] as const;
export type FilterRankOp = (typeof FILTER_RANK_OPS)[number];

/** One comparison condition on a column. */
export type FilterCondition =
  | { kind: 'text'; op: FilterTextOp; value: string }
  | { kind: 'number'; op: FilterNumberOp; value: number; value2?: number }
  | {
      kind: 'date';
      op: FilterDateOp;
      /** `YYYY-MM-DD` for dateEquals/Before/After/Between. */
      value?: string;
      /** The second date of dateBetween. */
      value2?: string;
      /** How many days lastDays covers, today included. */
      days?: number;
    }
  | {
      kind: 'rank';
      op: FilterRankOp;
      /** How many (or, with `percent`, what percentage) top/bottom keeps. */
      count?: number;
      percent?: boolean;
    };

/** Criteria for one column of the filtered range. */
export interface ColumnFilter {
  /** Absolute document column index. */
  col: number;
  /** How this column's `conditions` combine with each other. */
  join: 'and' | 'or';
  /** Comparison conditions (0..{@link MAX_FILTER_CONDITIONS}). */
  conditions: FilterCondition[];
  /**
   * Exact displayed values the row may have in this column, or null when all
   * values are allowed. Combined with `conditions` via AND. Bounded by
   * {@link MAX_FILTER_VALUES}.
   */
  values: string[] | null;
  /**
   * True when text conditions ignore case and full-width/half-width
   * differences. Absent (as in files written before it existed) means exact.
   * The values list always matches exactly.
   */
  fold?: boolean;
}

/** The whole filter state of a sheet (one filtered range at a time). */
export interface SheetFilter {
  /** Filtered rectangle (inclusive document coordinates). */
  top: number;
  left: number;
  bottom: number;
  right: number;
  /** Treat the range's first row as a header (never hidden, never evaluated). */
  headerRow: boolean;
  /** Per-column criteria. Columns without an entry accept every value. */
  columns: ColumnFilter[];
}

/**
 * Where a filter reads its cells. `display` is the text a cell shows;
 * `number`, when given, is the number a cell holds whatever its number format
 * (null when it holds none) — without it numbers are parsed from `display`.
 * `today` (`YYYY-MM-DD`) anchors relative date conditions; without it they
 * match nothing.
 */
export interface FilterSource {
  display: (row: number, col: number) => string;
  number?: (row: number, col: number) => number | null;
  today?: string;
}

/** First data row of a filter (the row below the header when one is set). */
export function filterDataTop(filter: SheetFilter): number {
  return filter.headerRow ? filter.top + 1 : filter.top;
}

/**
 * The most rows a filter range may span: its data rows, plus the header row
 * when it has one. The RSF reader and the command layer both use this bound.
 */
export function maxFilterSpan(headerRow: boolean): number {
  return MAX_FILTER_ROWS + (headerRow ? 1 : 0);
}

// ----- Validation ------------------------------------------------------------

/**
 * Structural validation of a (possibly untrusted) filter against the sheet
 * dimensions and the documented bounds. Returns the filter when fully valid,
 * or null when anything is out of bounds — persisted filter metadata that
 * fails this is ignored (with a localized warning) rather than corrupting or
 * rejecting the document.
 */
export function validateFilter(
  filter: SheetFilter,
  rowCount: number,
  columnCount: number,
): SheetFilter | null {
  if (!validFilterRange(filter, rowCount, columnCount) || typeof filter.headerRow !== 'boolean') {
    return null;
  }
  if (!Array.isArray(filter.columns) || filter.columns.length > MAX_FILTER_COLUMNS) {
    return null;
  }
  const seen = new Set<number>();
  for (const column of filter.columns) {
    if (!validFilterColumn(column, filter) || seen.has(column.col)) {
      return null;
    }
    seen.add(column.col);
  }
  return filter;
}

const intish = (n: number): boolean => Number.isInteger(n) && n >= 0;

/** A well-formed, in-bounds, not-too-tall rectangle. */
function validFilterRange(filter: SheetFilter, rowCount: number, columnCount: number): boolean {
  return (
    intish(filter.top) &&
    intish(filter.left) &&
    intish(filter.bottom) &&
    intish(filter.right) &&
    filter.top <= filter.bottom &&
    filter.left <= filter.right &&
    filter.bottom < rowCount &&
    filter.right < columnCount &&
    filter.bottom - filter.top + 1 <= maxFilterSpan(filter.headerRow === true)
  );
}

/**
 * One column's criteria: inside the filter range, a known join, bounded
 * conditions and values. A column entry with no criteria at all is
 * meaningless; the filter shape is treated as invalid rather than carrying
 * dead entries around.
 */
function validFilterColumn(column: ColumnFilter, filter: SheetFilter): boolean {
  if (!intish(column.col) || column.col < filter.left || column.col > filter.right) {
    return false;
  }
  if (column.join !== 'and' && column.join !== 'or') {
    return false;
  }
  if (column.fold !== undefined && typeof column.fold !== 'boolean') {
    return false;
  }
  if (!Array.isArray(column.conditions) || column.conditions.length > MAX_FILTER_CONDITIONS) {
    return false;
  }
  if (!column.conditions.every(validFilterCondition)) {
    return false;
  }
  if (column.values !== null) {
    if (!Array.isArray(column.values) || column.values.length > MAX_FILTER_VALUES) {
      return false;
    }
    if (!column.values.every((v) => typeof v === 'string' && v.length <= MAX_FILTER_STRING)) {
      return false;
    }
  }
  return column.conditions.length > 0 || column.values !== null;
}

const isOneOf = (list: readonly string[], op: unknown): boolean =>
  typeof op === 'string' && list.includes(op);
const boundedInt = (n: unknown, min: number, max: number): boolean =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
const validDate = (text: unknown): boolean =>
  typeof text === 'string' && text.length <= 32 && parseFilterDate(text) !== null;

/** A condition with a known operator and bounded, well-formed operands. */
function validFilterCondition(cond: FilterCondition): boolean {
  if (cond === null || typeof cond !== 'object') {
    return false;
  }
  switch (cond.kind) {
    case 'text':
      return (
        isOneOf(FILTER_TEXT_OPS, cond.op) &&
        typeof cond.value === 'string' &&
        cond.value.length <= MAX_FILTER_STRING
      );
    case 'number':
      return (
        isOneOf(FILTER_NUMBER_OPS, cond.op) &&
        Number.isFinite(cond.value) &&
        !(cond.op === 'numBetween' && cond.value2 !== undefined && !Number.isFinite(cond.value2))
      );
    case 'date':
      if (!isOneOf(FILTER_DATE_OPS, cond.op)) {
        return false;
      }
      if (cond.op === 'dateEquals' || cond.op === 'dateBefore' || cond.op === 'dateAfter') {
        return validDate(cond.value);
      }
      if (cond.op === 'dateBetween') {
        return validDate(cond.value) && validDate(cond.value2);
      }
      if (cond.op === 'lastDays') {
        return boundedInt(cond.days, 1, MAX_FILTER_DAYS);
      }
      return true;
    case 'rank':
      if (!isOneOf(FILTER_RANK_OPS, cond.op)) {
        return false;
      }
      if (cond.op === 'top' || cond.op === 'bottom') {
        if (cond.percent !== undefined && typeof cond.percent !== 'boolean') {
          return false;
        }
        return boundedInt(cond.count, 1, cond.percent ? 100 : MAX_FILTER_ROWS);
      }
      return true;
    default:
      return false;
  }
}

// ----- Equality --------------------------------------------------------------

function conditionsEqual(a: FilterCondition, b: FilterCondition): boolean {
  if (a.kind !== b.kind || a.op !== b.op) {
    return false;
  }
  switch (a.kind) {
    case 'text':
      return a.value === (b as typeof a).value;
    case 'number':
      return a.value === (b as typeof a).value && a.value2 === (b as typeof a).value2;
    case 'date': {
      const d = b as typeof a;
      return a.value === d.value && a.value2 === d.value2 && a.days === d.days;
    }
    case 'rank': {
      const r = b as typeof a;
      return a.count === r.count && (a.percent === true) === (r.percent === true);
    }
  }
}

function columnsEqual(ca: ColumnFilter, cb: ColumnFilter): boolean {
  if (
    ca.col !== cb.col ||
    ca.join !== cb.join ||
    (ca.fold === true) !== (cb.fold === true) ||
    ca.conditions.length !== cb.conditions.length
  ) {
    return false;
  }
  for (let j = 0; j < ca.conditions.length; j++) {
    if (!conditionsEqual(ca.conditions[j], cb.conditions[j])) {
      return false;
    }
  }
  if (ca.values === null || cb.values === null) {
    return ca.values === cb.values;
  }
  if (ca.values.length !== cb.values.length) {
    return false;
  }
  for (let j = 0; j < ca.values.length; j++) {
    if (ca.values[j] !== cb.values[j]) {
      return false;
    }
  }
  return true;
}

/** Deep structural equality of two filter states (null-safe). */
export function filtersEqual(a: SheetFilter | null, b: SheetFilter | null): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  if (
    a.top !== b.top ||
    a.left !== b.left ||
    a.bottom !== b.bottom ||
    a.right !== b.right ||
    a.headerRow !== b.headerRow ||
    a.columns.length !== b.columns.length
  ) {
    return false;
  }
  return a.columns.every((column, i) => columnsEqual(column, b.columns[i]));
}
