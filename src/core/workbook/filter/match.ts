// SPDX-License-Identifier: MIT
/**
 * Turning a {@link SheetFilter} into a row predicate: each column's
 * conditions compiled once into closures over lazily-read, memoized cell
 * values (text, folded text, number, date), wildcard patterns scanned in
 * linear time, and rank thresholds measured once over every data row. See
 * `model.ts` for what each kind of condition means.
 */
import {
  filterDataTop,
  type ColumnFilter,
  type FilterCondition,
  type FilterSource,
  type SheetFilter,
} from './model';
import { numberToText } from '../../formula/value';
import { DAY_MS, foldFilterText, isAscii, parseFilterDate, parseFilterNumber, yearMonthOf } from './values';

// ----- Wildcard patterns -----------------------------------------------------

/** A compiled `*`/`?` pattern: code points, each literal or a wildcard. */
interface Pattern {
  chars: string[];
  /** 0 literal, 1 `?`, 2 `*` — per entry of `chars`. */
  kinds: Uint8Array;
}

function compilePattern(source: string): Pattern {
  const raw = Array.from(source);
  const chars: string[] = [];
  const kinds: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '~' && (raw[i + 1] === '*' || raw[i + 1] === '?' || raw[i + 1] === '~')) {
      chars.push(raw[i + 1]);
      kinds.push(0);
      i += 1;
    } else if (ch === '*') {
      if (kinds[kinds.length - 1] !== 2) {
        chars.push(ch);
        kinds.push(2); // consecutive stars match the same as one
      }
    } else {
      chars.push(ch);
      kinds.push(ch === '?' ? 1 : 0);
    }
  }
  return { chars, kinds: Uint8Array.from(kinds) };
}

/**
 * Whole-text match of `subject` against `pattern`: the two-pointer scan that
 * remembers only the most recent `*`, so the work is bounded by
 * O(subject × pattern) and can never backtrack exponentially.
 */
function matchPattern(pattern: Pattern, subject: string): boolean {
  const text = isAscii(subject) ? subject : Array.from(subject);
  const { chars, kinds } = pattern;
  let ti = 0;
  let pi = 0;
  let starPi = -1;
  let starTi = 0;
  while (ti < text.length) {
    if (pi < kinds.length && kinds[pi] === 2) {
      starPi = pi;
      starTi = ti;
      pi += 1;
    } else if (pi < kinds.length && (kinds[pi] === 1 || chars[pi] === text[ti])) {
      pi += 1;
      ti += 1;
    } else if (starPi >= 0) {
      pi = starPi + 1;
      starTi += 1;
      ti = starTi;
    } else {
      return false;
    }
  }
  while (pi < kinds.length && kinds[pi] === 2) {
    pi += 1;
  }
  return pi === kinds.length;
}

// ----- Compilation -----------------------------------------------------------

/** What one cell offers a column's predicates; `number`/`day` are read lazily. */
interface CellReader {
  text(): string;
  folded(): string;
  number(): number | null;
  day(): number | null;
}

type CellTest = (cell: CellReader) => boolean;

/** Column statistics the rank conditions need, measured over the range's data rows. */
interface RankStats {
  /** Numbers of the column's numeric cells, ascending. */
  sorted: Float64Array;
  mean: number;
}

function textTest(cond: Extract<FilterCondition, { kind: 'text' }>, fold: boolean): CellTest {
  const value = fold ? foldFilterText(cond.value) : cond.value;
  const read = fold ? (cell: CellReader) => cell.folded() : (cell: CellReader) => cell.text();
  switch (cond.op) {
    case 'contains':
      return (cell) => read(cell).includes(value);
    case 'notContains':
      return (cell) => !read(cell).includes(value);
    case 'equals':
      return (cell) => read(cell) === value;
    case 'notEquals':
      return (cell) => read(cell) !== value;
    case 'beginsWith':
      return (cell) => read(cell).startsWith(value);
    case 'endsWith':
      return (cell) => read(cell).endsWith(value);
    case 'blank':
      return (cell) => cell.text().trim() === '';
    case 'notBlank':
      return (cell) => cell.text().trim() !== '';
    case 'matches': {
      const pattern = compilePattern(value);
      return (cell) => matchPattern(pattern, read(cell));
    }
    case 'notMatches': {
      const pattern = compilePattern(value);
      return (cell) => !matchPattern(pattern, read(cell));
    }
  }
}

function numberTest(cond: Extract<FilterCondition, { kind: 'number' }>): CellTest {
  const v = cond.value;
  // Non-numeric cells never satisfy a numeric comparison (including the
  // negated ones — "not equal to 5" still means "is a number other than 5").
  const on =
    (test: (n: number) => boolean): CellTest =>
    (cell) => {
      const n = cell.number();
      return n !== null && test(n);
    };
  switch (cond.op) {
    case 'numEquals':
      return on((n) => n === v);
    case 'numNotEquals':
      return on((n) => n !== v);
    case 'numGreater':
      return on((n) => n > v);
    case 'numGreaterEq':
      return on((n) => n >= v);
    case 'numLess':
      return on((n) => n < v);
    case 'numLessEq':
      return on((n) => n <= v);
    case 'numBetween': {
      const lo = Math.min(v, cond.value2 ?? v);
      const hi = Math.max(v, cond.value2 ?? v);
      return on((n) => n >= lo && n <= hi);
    }
  }
}

/** Inclusive day range a date condition accepts, or null when it can accept none. */
function dateWindow(
  cond: Extract<FilterCondition, { kind: 'date' }>,
  today: number | null,
): { from: number; to: number } | null {
  const at = (text: string | undefined): number | null => (text === undefined ? null : parseFilterDate(text));
  const NEVER = Number.NEGATIVE_INFINITY;
  const EVER = Number.POSITIVE_INFINITY;
  switch (cond.op) {
    case 'dateEquals': {
      const d = at(cond.value);
      return d === null ? null : { from: d, to: d };
    }
    case 'dateBefore': {
      const d = at(cond.value);
      return d === null ? null : { from: NEVER, to: d - 1 };
    }
    case 'dateAfter': {
      const d = at(cond.value);
      return d === null ? null : { from: d + 1, to: EVER };
    }
    case 'dateBetween': {
      const a = at(cond.value);
      const b = at(cond.value2 ?? cond.value);
      return a === null || b === null ? null : { from: Math.min(a, b), to: Math.max(a, b) };
    }
    default:
      break;
  }
  if (today === null) {
    return null;
  }
  const { year, month } = yearMonthOf(today);
  const monthStart = (y: number, m: number): number => Math.round(Date.UTC(y, m - 1, 1) / DAY_MS);
  switch (cond.op) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: today - 1, to: today - 1 };
    case 'thisMonth':
      return { from: monthStart(year, month), to: monthStart(year, month + 1) - 1 };
    case 'lastMonth':
      return { from: monthStart(year, month - 1), to: monthStart(year, month) - 1 };
    case 'thisYear':
      return { from: monthStart(year, 1), to: monthStart(year + 1, 1) - 1 };
    case 'lastYear':
      return { from: monthStart(year - 1, 1), to: monthStart(year, 1) - 1 };
    case 'lastDays': {
      const days = Math.max(1, cond.days ?? 1);
      return { from: today - days + 1, to: today };
    }
    default:
      return null;
  }
}

function dateTest(cond: Extract<FilterCondition, { kind: 'date' }>, today: number | null): CellTest {
  const window = dateWindow(cond, today);
  if (window === null) {
    return () => false;
  }
  const { from, to } = window;
  return (cell) => {
    const d = cell.day();
    return d !== null && d >= from && d <= to;
  };
}

function rankTest(cond: Extract<FilterCondition, { kind: 'rank' }>, stats: RankStats): CellTest {
  const { sorted, mean } = stats;
  const n = sorted.length;
  if (n === 0) {
    return () => false;
  }
  const on =
    (test: (x: number) => boolean): CellTest =>
    (cell) => {
      const x = cell.number();
      return x !== null && test(x);
    };
  switch (cond.op) {
    case 'aboveAverage':
      return on((x) => x > mean);
    case 'belowAverage':
      return on((x) => x < mean);
    case 'top':
    case 'bottom': {
      const count = cond.count ?? 10;
      const keep = Math.min(n, cond.percent ? Math.max(1, Math.ceil((n * count) / 100)) : count);
      if (cond.op === 'top') {
        const threshold = sorted[n - keep]; // ties at the threshold are all kept
        return on((x) => x >= threshold);
      }
      const threshold = sorted[keep - 1];
      return on((x) => x <= threshold);
    }
  }
}

/** The day a `YYYY-MM-DD` "today" names, or null. */
function todayOf(source: FilterSource): number | null {
  return source.today === undefined ? null : parseFilterDate(source.today);
}

/** Numbers of a column over the filter's data rows, ascending, and their mean. */
function rankStats(filter: SheetFilter, numberAt: (row: number) => number | null): RankStats {
  const values: number[] = [];
  let sum = 0;
  for (let r = filterDataTop(filter); r <= filter.bottom; r++) {
    const x = numberAt(r);
    if (x !== null) {
      values.push(x);
      sum += x;
    }
  }
  const sorted = Float64Array.from(values).sort();
  return { sorted, mean: values.length > 0 ? sum / values.length : 0 };
}

/**
 * A small per-column memo of a derived value per distinct text (folded text,
 * parsed date), since real columns repeat their values a lot. Bounded, so a
 * column of all-distinct values stops caching instead of growing.
 */
function memo<T>(derive: (text: string) => T): (text: string) => T {
  const cache = new Map<string, T>();
  return (text) => {
    let value = cache.get(text);
    if (value === undefined && !cache.has(text)) {
      value = derive(text);
      if (cache.size < 50_000) {
        cache.set(text, value);
      }
    }
    return value as T;
  };
}

/**
 * A value of a list, and how cells show it. Up to 0.12.3 numbers were shown
 * with up to 17 digits, and the lists saved then have those.
 */
function asShown(text: string): string[] {
  const number = Number(text);
  return Number.isFinite(number) && String(number) === text ? [text, numberToText(number)] : [text];
}

/** Compile one column's criteria to a row test. */
function compileColumn(
  filter: SheetFilter,
  column: ColumnFilter,
  source: FilterSource,
  today: number | null,
): (row: number) => boolean {
  const col = column.col;
  const fold = column.fold === true;
  const numberAt = (row: number, text: string | null): number | null =>
    source.number ? source.number(row, col) : parseFilterNumber(text ?? source.display(row, col));
  let stats: RankStats | null = null;
  const tests = column.conditions.map((cond): CellTest => {
    switch (cond.kind) {
      case 'text':
        return textTest(cond, fold);
      case 'number':
        return numberTest(cond);
      case 'date':
        return dateTest(cond, today);
      case 'rank':
        stats ??= rankStats(filter, (r) => numberAt(r, null));
        return rankTest(cond, stats);
    }
  });
  const folded = memo(foldFilterText);
  const dayOf = memo(parseFilterDate);
  const allowed = column.values === null ? null : new Set(column.values.flatMap(asShown));
  const all = column.join !== 'or';

  // One reusable reader per column; each read happens at most once per row.
  let row = 0;
  let text: string | null = null;
  let numberRead = false;
  let number: number | null = null;
  const cell: CellReader = {
    text: () => (text ??= source.display(row, col)),
    folded: () => folded(cell.text()),
    number: () => {
      if (!numberRead) {
        number = numberAt(row, text);
        numberRead = true;
      }
      return number;
    },
    day: () => dayOf(cell.text()),
  };
  return (r) => {
    row = r;
    text = null;
    numberRead = false;
    if (tests.length > 0) {
      const ok = all ? tests.every((test) => test(cell)) : tests.some((test) => test(cell));
      if (!ok) {
        return false;
      }
    }
    return allowed === null || allowed.has(cell.text());
  };
}

/**
 * Compile a filter to one test per data row: true when the row satisfies
 * every column's criteria. Rank conditions measure their column here, once,
 * so the returned test is cheap per row.
 */
export function compileFilter(filter: SheetFilter, source: FilterSource): (row: number) => boolean {
  const today = todayOf(source);
  const columns = filter.columns.map((column) => compileColumn(filter, column, source, today));
  return (row) => {
    for (const test of columns) {
      if (!test(row)) {
        return false;
      }
    }
    return true;
  };
}

/**
 * Compute the complete hidden-row set of a filter synchronously. Bounded by
 * the filter range (itself bounded by `MAX_FILTER_ROWS`); the command
 * layer uses a time-sliced equivalent with progress for large ranges.
 */
export function computeHiddenRows(filter: SheetFilter, source: FilterSource): Set<number> {
  const hidden = new Set<number>();
  const matches = compileFilter(filter, source);
  for (let r = filterDataTop(filter); r <= filter.bottom; r++) {
    if (!matches(r)) {
      hidden.add(r);
    }
  }
  return hidden;
}
