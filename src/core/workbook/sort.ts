// SPDX-License-Identifier: MIT
/**
 * Deterministic, view-only column sorting for RSF documents.
 *
 * A {@link SheetSort} describes one sorted rectangular range: which rows are
 * *data* rows (below the optional header row), and one or more compound sort
 * keys (column + direction). Unlike a conventional spreadsheet sort, applying
 * a {@link SheetSort} never reorders, deletes, or rewrites cell data —
 * {@link computeSortOrder} only computes a *display order* (a row → row
 * mapping the UI reads from), exactly mirroring how {@link ../filter} only
 * computes a hidden-row set. Cell identity, formulas, references, and history
 * behavior are all untouched; nothing about the document itself changes when
 * a sort is applied, edited, or cleared.
 *
 * Sort combines with an active filter the same way a conventional sort would
 * combine with a filtered view: only rows the filter leaves visible take part
 * in the reordering. Rows the filter hides stay exactly where they are
 * (harmless, since a hidden row renders at zero height regardless of what
 * document row a neighboring slot displays).
 *
 * Sort state is session-only — it is intentionally **not** persisted in the
 * RSF container (it never reaches `src/core/rsf/codec.ts`), so it carries none of the
 * versioned binary-format risk a saved feature would. It behaves like the
 * document's live selection: remembered per worksheet while the tab is open,
 * reset when the worksheet's structure changes underneath it.
 *
 * Everything here is pure and DOM-free; comparisons never use regular
 * expressions, `eval`, or any dynamic code — only plain string/number
 * comparisons on the cells' values (a number by its value, however its number
 * format shows it), matching `filter.ts`'s conventions.
 */

/** Maximum data rows a sort range may cover (keeps evaluation bounded). */
export const MAX_SHEET_SORT_ROWS = 1_000_000;
/** Maximum columns that may carry criteria in one filter's sort range. */
export const MAX_SHEET_SORT_COLUMNS = 64;
/** Maximum compound sort keys in one sort. */
export const MAX_SHEET_SORT_KEYS = 8;

/** One compound sort key: a column and its direction. */
export interface SortKey {
  /** Absolute document column index. */
  col: number;
  ascending: boolean;
}

/** The whole sort state of a sheet (one sorted range at a time). */
export interface SheetSort {
  /** Sorted rectangle (inclusive document coordinates). */
  top: number;
  left: number;
  bottom: number;
  right: number;
  /** Treat the range's first row as a header (never reordered). */
  headerRow: boolean;
  /** Compound sort keys, evaluated in order (1..{@link MAX_SHEET_SORT_KEYS}). */
  keys: SortKey[];
}

/** First data row of a sort (the row below the header when one is set). */
export function sortDataTop(sort: SheetSort): number {
  return sort.headerRow ? sort.top + 1 : sort.top;
}

/** What a value is sorted as, in the order they come: numbers, then texts, then blank cells. */
const NUMBER = 0;
const TEXT = 1;
const BLANK = 2;

/** What `text` is sorted as; `number` is told what a number is. */
function kindOf(text: string, number: (value: number) => void): number {
  const trimmed = text.trim();
  if (trimmed === '') {
    return BLANK;
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return TEXT;
  }
  number(value);
  return NUMBER;
}

/**
 * Compare two cell values for ascending order. Numbers come before texts and
 * compare by their value; texts compare by code-point order (deterministic,
 * locale-independent: no `Intl.Collator`). Blank values come last.
 */
export function compareSortValues(a: string, b: string): number {
  let [x, y] = [0, 0];
  const kind = kindOf(a, (value) => (x = value));
  const other = kindOf(b, (value) => (y = value));
  if (kind !== other) {
    return kind - other;
  }
  if (kind === NUMBER) {
    return x === y ? 0 : x < y ? -1 : 1;
  }
  return kind === BLANK || a === b ? 0 : a < b ? -1 : 1;
}

/** The values of one key of the rows that are sorted, read once: comparing reads them over and over. */
class KeyValues {
  private readonly kinds: Uint8Array;
  private readonly numbers: Float64Array;
  private readonly texts: string[] = [];

  constructor(
    count: number,
    read: (at: number) => string,
    private readonly ascending: boolean,
  ) {
    this.kinds = new Uint8Array(count);
    this.numbers = new Float64Array(count);
    for (let at = 0; at < count; at++) {
      const text = read(at);
      this.kinds[at] = kindOf(text, (value) => (this.numbers[at] = value));
      this.texts.push(text);
    }
  }

  /** Which of two rows comes first by this key. Blank cells come last in both directions. */
  compare(a: number, b: number): number {
    const kind = this.kinds[a];
    const other = this.kinds[b];
    if (kind === BLANK || other === BLANK) {
      return kind === other ? 0 : kind - other;
    }
    let order = kind - other;
    if (order === 0) {
      const [x, y] = kind === NUMBER ? [this.numbers[a], this.numbers[b]] : [this.texts[a], this.texts[b]];
      order = x === y ? 0 : x < y ? -1 : 1;
    }
    return this.ascending ? order : -order;
  }
}

/**
 * Compute the display order of a sort: a `docRow[]` array of length
 * `rowCount` where `order[slot]` is the document row whose content should be
 * displayed (and edited) at display position `slot`. Rows outside the sort's
 * data range, and rows hidden by an active filter, map to themselves
 * (identity) — only the range's *visible* data rows are reordered among their
 * own slots, keeping every hidden row's position (irrelevant, since it always
 * renders at zero height) and every out-of-range row exactly where it was.
 * `get` returns the text to compare of an absolute cell (`sortText`).
 */
export function computeSortOrder(
  sort: SheetSort,
  rowCount: number,
  hidden: ReadonlySet<number> | null,
  get: (row: number, col: number) => string,
): number[] {
  const order = new Array<number>(rowCount);
  for (let i = 0; i < rowCount; i++) {
    order[i] = i;
  }
  const dataTop = sortDataTop(sort);
  const bottom = Math.min(sort.bottom, rowCount - 1);
  if (sort.keys.length === 0 || dataTop > bottom) {
    return order;
  }
  const visible: number[] = [];
  for (let r = dataTop; r <= bottom; r++) {
    if (!hidden?.has(r)) {
      visible.push(r);
    }
  }
  const keys = sort.keys.map(
    ({ col, ascending }) => new KeyValues(visible.length, (at) => get(visible[at], col), ascending),
  );
  const sorted = visible.map((_, at) => at);
  sorted.sort((a, b) => {
    for (const key of keys) {
      const cmp = key.compare(a, b);
      if (cmp !== 0) {
        return cmp;
      }
    }
    return a - b; // stable: ties keep their original relative order
  });
  for (let i = 0; i < visible.length; i++) {
    order[visible[i]] = visible[sorted[i]];
  }
  return order;
}

/**
 * Structural validation of a (possibly untrusted) sort against the sheet
 * dimensions and the documented bounds. Returns the sort when fully valid, or
 * null when anything is out of bounds.
 */
export function validateSort(sort: SheetSort, rowCount: number, columnCount: number): SheetSort | null {
  const intish = (n: number): boolean => Number.isInteger(n) && n >= 0;
  if (!intish(sort.top) || !intish(sort.left) || !intish(sort.bottom) || !intish(sort.right)) {
    return null;
  }
  if (sort.top > sort.bottom || sort.left > sort.right) {
    return null;
  }
  if (sort.bottom >= rowCount || sort.right >= columnCount) {
    return null;
  }
  if (sort.bottom - sort.top + 1 > MAX_SHEET_SORT_ROWS) {
    return null;
  }
  if (sort.right - sort.left + 1 > MAX_SHEET_SORT_COLUMNS) {
    return null;
  }
  if (typeof sort.headerRow !== 'boolean') {
    return null;
  }
  if (!Array.isArray(sort.keys) || sort.keys.length === 0 || sort.keys.length > MAX_SHEET_SORT_KEYS) {
    return null;
  }
  const seen = new Set<number>();
  for (const key of sort.keys) {
    if (!intish(key.col) || key.col < sort.left || key.col > sort.right) {
      return null;
    }
    if (seen.has(key.col)) {
      return null;
    }
    seen.add(key.col);
    if (typeof key.ascending !== 'boolean') {
      return null;
    }
  }
  return sort;
}

/** Deep structural equality of two sort states (null-safe). */
export function sortsEqual(a: SheetSort | null, b: SheetSort | null): boolean {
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
    a.keys.length !== b.keys.length
  ) {
    return false;
  }
  for (let i = 0; i < a.keys.length; i++) {
    if (a.keys[i].col !== b.keys[i].col || a.keys[i].ascending !== b.keys[i].ascending) {
      return false;
    }
  }
  return true;
}
