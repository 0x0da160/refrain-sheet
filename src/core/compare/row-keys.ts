// SPDX-License-Identifier: MIT
/** Finding the columns whose values tell the rows of two tables apart, such as a product code. */
import type { ComparedColumn } from './columns';
import { cellDifference, looksNumeric, looseText, withoutLeadingZeros } from './loose';
import type { Pace } from './sequence';

type Rows = ReadonlyArray<readonly string[]>;
type Side = 'left' | 'right';

/** Columns that together tell the rows apart, and how well. */
export interface RowKey {
  columns: ComparedColumn[];
  /** Compare the values without zeros in front of digits (0012 and 12 are one row). */
  dropZeros: boolean;
  score: number;
}

/** A key may repeat, or be empty, in this share of the rows. */
const MAX_UNCLEAR = 0.05;
/** At least this share of the shorter table must be found in the other. */
const MIN_FOUND = 0.3;
/** Good enough to stop looking, and not good enough to do without a second column. */
const SURE = 0.95;
const NEEDS_MORE = 0.8;
/** Combinations are made of the first columns only: two or three of six is 35 of them. */
const COMBINED_COLUMNS = 6;
const QUICK_LOOK_ROWS = 2000;

/** The value of `columns` in one row as one text, or an empty text when one of them is empty. */
export function keyText(
  row: readonly string[],
  columns: readonly ComparedColumn[],
  side: Side,
  dropZeros: boolean,
): string {
  let key = '';
  for (const column of columns) {
    const value = looseText(row[column[side]] ?? '');
    if (value === '') return '';
    key += `${key === '' ? '' : '\u0001'}${dropZeros ? withoutLeadingZeros(value) : value}`;
  }
  return key;
}

/** A column that only counts 1, 2, 3…: numbered again whenever a row is added. */
function isRunningNumber(rows: Rows, column: number): boolean {
  if (rows.length < 3) {
    return false;
  }
  const first = Number(rows[0][column]);
  return (
    Number.isInteger(first) &&
    rows.every((row, i) => (row[column] ?? '') !== '' && Number(row[column]) === first + i)
  );
}

/** Whether a heading is one that codes have: ID, No., code, SKU, 番号. */
function namesACode(name: string): boolean {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return /(^|[^a-z])(id|no|code|key|sku|jan|number)([^a-z]|$)/.test(words) || /コード|番号|キー/.test(name);
}

/** Every how many rows a loop asks for a rest. */
const REST_ROWS = 1024;

/**
 * Of `counting`, columns that count the rows of both tables, those whose number
 * stands beside other rows than before: a row was put in and the ones after it
 * all count one more, or the table was sorted and numbered again. Rows that
 * only changed keep their number.
 */
async function numberedAgain(
  left: Rows,
  right: Rows,
  counting: readonly ComparedColumn[],
  others: readonly ComparedColumn[],
  pace: Pace,
): Promise<ComparedColumn[]> {
  if (counting.length === 0) return [];
  const text = (row: readonly string[] | undefined, side: Side): string =>
    row ? others.map((column) => row[column[side]] ?? '').join('\u0001') : '';
  const at = new Map<string, number>();
  for (let i = 0; i < left.length; i++) {
    const key = text(left[i], 'left');
    at.set(key, at.has(key) ? -1 : i);
    const wait = i % REST_ROWS === 0 ? pace() : null;
    if (wait) await wait;
  }
  const again: ComparedColumn[] = [];
  for (const column of counting) {
    const start = Number(right[0][column.right]) - Number(left[0][column.left]);
    const shifts = new Map<number, number>();
    let kept = 0;
    let went = 0;
    for (let j = 0; j < right.length; j++) {
      const key = text(right[j], 'right');
      const i = at.get(key) ?? -1;
      if (text(left[j + start], 'left') === key) kept++;
      else if (i >= 0) {
        went++;
        shifts.set(j - i, (shifts.get(j - i) ?? 0) + 1);
      }
      const wait = j % REST_ROWS === 0 ? pace() : null;
      if (wait) await wait;
    }
    const together = [...shifts.values()].reduce((most, count) => Math.max(most, count), 0);
    if (went > kept || together > Math.max(1, went / 2)) again.push(column);
  }
  return again;
}

class KeySearch {
  constructor(
    private readonly left: Rows,
    private readonly right: Rows,
    /** The columns both tables have, without those that were numbered again. */
    private readonly shared: readonly ComparedColumn[],
    /** Columns that count the rows, and still count the same ones. */
    private readonly counting: readonly ComparedColumn[],
  ) {}

  /** Where each key stands, or null when too many rows have none or share one. */
  private positions(rows: Rows, key: Omit<RowKey, 'score'>, side: Side): Map<string, number> | null {
    const at = new Map<string, number>();
    const most = Math.max(1, rows.length * MAX_UNCLEAR);
    let unclear = 0;
    for (let i = 0; i < rows.length; i++) {
      const text = keyText(rows[i], key.columns, side, key.dropZeros);
      if (text !== '' && !at.has(text)) at.set(text, i);
      else if (++unclear > most) return null;
    }
    return at;
  }

  /** The share of the other cells that agree, in up to a thousand of the rows `key` pairs. */
  private agreement(key: readonly ComparedColumn[], a: Map<string, number>, b: Map<string, number>): number {
    const others = this.shared.filter((column) => !key.includes(column));
    const step = Math.max(1, Math.floor(b.size / 1000));
    let n = 0;
    let seen = 0;
    let same = 0;
    for (const [text, j] of b) {
      if (n++ % step !== 0) continue;
      const i = a.get(text);
      if (i === undefined) continue;
      for (const column of others) {
        seen++;
        const difference = cellDifference(this.left[i][column.left] ?? '', this.right[j][column.right] ?? '');
        if (difference !== 'value') same++;
      }
    }
    return seen > 0 ? same / seen : 1;
  }

  rate(columns: ComparedColumn[], dropZeros = false): RowKey | null {
    const a = this.positions(this.left, { columns, dropZeros }, 'left');
    const b = a && this.positions(this.right, { columns, dropZeros }, 'right');
    if (!a || !b) {
      return null;
    }
    let found = 0;
    for (const text of b.keys()) {
      if (a.has(text)) found++;
    }
    const share = found / Math.max(1, Math.min(a.size, b.size));
    if (share < MIN_FOUND) {
      return dropZeros ? null : this.rate(columns, true);
    }
    const agreement = this.agreement(columns, a, b);
    const named = columns.some((column) => namesACode(column.name));
    const onlyNumbers = columns.every((column) =>
      this.right.slice(0, 50).every((row) => looksNumeric(row[column.right] ?? '')),
    );
    // Codes and names say which row it is even where everything beside them
    // changed; plain numbers can be the same by chance.
    if (named || !onlyNumbers || columns.some((column) => this.counting.includes(column))) {
      return { columns, dropZeros, score: share * (0.5 + 0.5 * agreement) + (named ? 0.1 : 0) };
    }
    return { columns, dropZeros, score: share * agreement - 0.1 };
  }

  /** Whether `columns` could be a key, from the first rows alone. */
  couldBe(columns: ComparedColumn[]): boolean {
    const clear = (rows: Rows, side: Side): boolean =>
      this.positions(rows.slice(0, QUICK_LOOK_ROWS), { columns, dropZeros: false }, side) !== null;
    return clear(this.left, 'left') && clear(this.right, 'right');
  }
}

/** Every two and every three of the first columns, twos first. */
function combinations(columns: readonly ComparedColumn[]): ComparedColumn[][] {
  const some = columns.slice(0, COMBINED_COLUMNS);
  const twos = some.flatMap((a, i) => some.slice(i + 1).map((b) => [a, b]));
  const threes = some.flatMap((a, i) =>
    some.slice(i + 1).flatMap((b, j) => some.slice(i + j + 2).map((c) => [a, b, c])),
  );
  return [...twos, ...threes];
}

export interface RowKeys {
  /** The keys the rows of both tables can be matched by, the best first. */
  keys: RowKey[];
  /** Columns with a running number that says nothing about the row it stands in. */
  numberedAgain: ComparedColumn[];
}

export async function findRowKeys(
  left: Rows,
  right: Rows,
  both: readonly ComparedColumn[],
  pace: Pace,
): Promise<RowKeys> {
  const counting = both.filter(
    (column) => isRunningNumber(left, column.left) && isRunningNumber(right, column.right),
  );
  const rest = both.filter((column) => !counting.includes(column));
  const again = await numberedAgain(left, right, counting, rest, pace);
  const shared = both.filter((column) => !again.includes(column));
  const search = new KeySearch(left, right, shared, counting);
  const found: RowKey[] = [];
  for (const column of shared) {
    const key = search.rate([column]);
    if (key) found.push(key);
    if (key && key.score >= SURE) break;
    const wait = pace();
    if (wait) await wait;
  }
  if (!found.some((key) => key.score >= NEEDS_MORE)) {
    for (const columns of combinations(shared)) {
      const key = search.couldBe(columns) ? search.rate(columns) : null;
      const wait = pace();
      if (wait) await wait;
      if (key) {
        found.push(key);
        break;
      }
    }
  }
  return { keys: found.sort((a, b) => b.score - a.score), numberedAgain: again };
}
