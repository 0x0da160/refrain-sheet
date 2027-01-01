// SPDX-License-Identifier: MIT
/**
 * Telling values that went to another row from values that were changed. A
 * cell deleted in one column moves the rest of that column up by a row, and a
 * table sorted without one of its columns leaves that one behind: every value
 * is still there, next to the wrong name. Row by row that only looks like many
 * changes, so this looks at each column as a whole.
 *
 * Values that repeat (a state, a city) belong to many rows, so a column with
 * only a few different ones is not judged ({@link ColumnMoves.undecided}).
 * Numbers and dates are judged more strictly than text: a new amount is often
 * the old one of another row.
 */
import type { ComparedColumn } from './columns';
import { isAmount, looksNumeric, looseText, numericChange } from './loose';
import { inTurns, type Pace } from './sequence';
import type { Step, TableComparison } from './tables';

/** A column whose values stand in other rows than before. */
export interface MovedValues {
  column: ComparedColumn;
  /** How many rows hold a value that stood in another row. */
  rows: number;
  /**
   * How far down that row was, when nearly all came from the same distance: 1
   * when each row has the value of the row below it, -1 of the one above.
   */
  offset: number | null;
  /** The first step that holds one. */
  at: number;
}

export interface ColumnMoves {
  moved: MovedValues[];
  /** Columns with many changes whose values repeat too much to tell which row they came from. */
  undecided: ComparedColumn[];
}

/** With fewer rows changed, two values that changed places are an edit like any other. */
const MIN_ROWS = 5;
/** The part of the changed rows that came from the same distance, or whose values all stood in those rows. */
const SAME_DISTANCE = 0.8;
const SAME_VALUES = 0.9;
/** How many different values there must be for one: of so many changed rows. */
const KINDS_BY_DISTANCE = 0.2;
const KINDS_BY_VALUES = 0.5;
/** The part that must hold another row's value when the other changes are edits. */
const MIN_MOVED = 0.3;
/** Of a value that repeats, this many rows are looked at. */
const MAX_PLACES = 20;

interface Changed {
  at: number;
  /** The row of the earlier table. */
  row: number;
  was: string;
  now: string;
}

/** The most frequent of `counts`, and how often it is there. */
function mostCommon(counts: ReadonlyMap<number, number>): [number, number] {
  let best: [number, number] = [0, 0];
  for (const [value, count] of counts) {
    if (count > best[1]) best = [value, count];
  }
  return best;
}

const add = <K>(counts: Map<K, number>, key: K): void => void counts.set(key, (counts.get(key) ?? 0) + 1);

const DATE = /^(\d{4})-(\d\d)-(\d\d)$/;

/** How much `now` is above `was`: in days for two dates, null where they are neither. */
function change(was: string, now: string): number | null {
  const [from, to] = [DATE.exec(was), DATE.exec(now)];
  if (!from || !to) return numericChange(was, now);
  const day = (date: RegExpExecArray): number =>
    Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])) / 86_400_000;
  return day(to) - day(from);
}

/** Whether `value`, in its loose form, counts: an amount or a date, but no code such as 0123. */
const counts = (value: string): boolean => looksNumeric(value) && (isAmount(value) || DATE.test(value));

/** One column, read through the rows that are on both sides. */
class ColumnReader {
  readonly changed: Changed[] = [];
  /** How often each value stands in those rows, before and after. */
  private readonly before = new Map<string, number>();
  private readonly after = new Map<string, number>();
  private numbers = 0;
  private filled = 0;

  constructor(
    private readonly table: TableComparison,
    readonly column: ComparedColumn,
    private readonly pace: Pace,
  ) {}

  /** What became of the values, `undecided` when they repeat too much to say, or null when they only changed. */
  async judge(): Promise<MovedValues | 'undecided' | null> {
    const { table, column, pace } = this;
    await inTurns(table.steps.length, pace, (n) => this.read(table.steps[n], n));
    const { changed } = this;
    if (changed.length < MIN_ROWS) {
      return null;
    }
    const isNumeric = this.numbers >= 0.9 * Math.max(1, this.filled);
    if (isNumeric && this.changedAlike()) {
      return null;
    }
    const places = await this.formerPlaces();
    const kinds = new Set(changed.map(({ now }) => now)).size / changed.length;
    const [offset, hits] = mostCommon(this.distances(changed, places));
    const from = (rows: number, by: number | null, isMoved: (one: Changed) => boolean): MovedValues => ({
      ...{ column, rows, offset: by },
      at: (changed.find(isMoved) ?? changed[0]).at,
    });
    if (hits >= SAME_DISTANCE * changed.length && kinds >= KINDS_BY_DISTANCE) {
      const cameFrom = ({ row, now }: Changed): boolean => places.get(now)?.includes(row + offset) === true;
      return from(hits, offset, cameFrom);
    }
    const shared = this.valuesShared();
    if (shared >= SAME_VALUES * changed.length && kinds >= KINDS_BY_VALUES) {
      return from(shared, null, ({ now }) => places.has(now));
    }
    if (!isNumeric) {
      const moved = changed.filter(({ now }) => this.standsOnce(now));
      if (moved.length >= Math.max(MIN_ROWS, MIN_MOVED * changed.length)) {
        const [by, times] = mostCommon(this.distances(moved, places));
        return from(moved.length, times >= SAME_DISTANCE * moved.length ? by : null, ({ now }) =>
          this.standsOnce(now),
        );
      }
    }
    return kinds < KINDS_BY_DISTANCE ? 'undecided' : null;
  }

  private read(step: Step, at: number): void {
    if (step.left < 0 || step.right < 0) return;
    const { table, column } = this;
    const was = looseText(table.value(step, column, 'left'));
    const now = looseText(table.value(step, column, 'right'));
    add(this.before, was);
    add(this.after, now);
    if (now !== '') {
      this.filled++;
      if (counts(now)) this.numbers++;
    }
    if (table.difference(step, column) === 'value') {
      this.changed.push({ at, row: step.left, was, now });
    }
  }

  /** Whether one change, such as 1,000 more or a day later, explains half of them. */
  private changedAlike(): boolean {
    const changes = new Map<number, number>();
    for (const { was, now } of this.changed) {
      const by = change(was, now);
      if (by !== null) add(changes, by);
    }
    return mostCommon(changes)[1] >= 0.5 * this.changed.length;
  }

  /** Where the values that the changed rows have now stood before. */
  private async formerPlaces(): Promise<Map<string, number[]>> {
    const places = new Map<string, number[]>();
    const wanted = new Set(this.changed.map(({ now }) => now));
    wanted.delete('');
    const { rows } = this.table.left;
    const { left: col } = this.column;
    await inTurns(rows.length, this.pace, (row) => {
      const value = looseText(rows[row][col] ?? '');
      if (!wanted.has(value)) return;
      const known = places.get(value);
      if (!known) places.set(value, [row]);
      else if (known.length < MAX_PLACES) known.push(row);
    });
    return places;
  }

  /** How many of the `changed` rows have their value from each distance. */
  private distances(
    changed: readonly Changed[],
    places: ReadonlyMap<string, readonly number[]>,
  ): Map<number, number> {
    const found = new Map<number, number>();
    for (const { row, now } of changed) {
      for (const place of places.get(now) ?? []) add(found, place - row);
    }
    return found;
  }

  /** How many of the changed rows have a value that stood in one of them, each counted once. */
  private valuesShared(): number {
    const left = new Map<string, number>();
    for (const { was } of this.changed) add(left, was);
    let shared = 0;
    for (const { now } of this.changed) {
      const count = left.get(now) ?? 0;
      if (count === 0) continue;
      left.set(now, count - 1);
      shared++;
    }
    return shared;
  }

  private standsOnce(value: string): boolean {
    return value !== '' && this.before.get(value) === 1 && this.after.get(value) === 1;
  }
}

/** Looks through the columns of `table` for values that went to another row. */
export async function findMovedValues(table: TableComparison, pace: Pace = () => null): Promise<ColumnMoves> {
  const found: ColumnMoves = { moved: [], undecided: [] };
  for (const column of table.columns) {
    if (column.changed < MIN_ROWS || table.keys.includes(column)) continue;
    const verdict = await new ColumnReader(table, column, pace).judge();
    if (verdict === 'undecided') found.undecided.push(column);
    else if (verdict) found.moved.push(verdict);
  }
  return found;
}
