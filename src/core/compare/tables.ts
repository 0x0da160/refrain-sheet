// SPDX-License-Identifier: MIT
/**
 * Comparing two tables row by row. The rows are matched by a key column where
 * the tables have one (found here, or picked by the user), else by what they
 * hold; the columns by their headings. Every row on either side then stands
 * once in {@link TableComparison.steps}, in one order through both tables.
 *
 * Read-only: the tables come in as text and nothing is written back. The cells
 * that differ are worked out again when they are drawn
 * ({@link TableComparison.difference}), so a comparison of large files holds
 * no list of them.
 */
import { alignColumns, countNoteRows, joinRenamed, startsWithData, type ComparedColumn } from './columns';
import { cellDifference, looseText, styleReason, type CellDifference, type StyleReason } from './loose';
import { findRowKeys, keyText, type RowKey } from './row-keys';
import { inTurns, matchSame, pairSimilar, weave, type Pace, type Pair, type Placed } from './sequence';

export type { ComparedColumn } from './columns';

type Row = readonly string[];

/**
 * What became of a row or a line. `style`: only the writing of its values
 * differs. `moved`: the same, in another place; a row that also changed is
 * `changed`, with {@link Placed.moved} set.
 */
export type StepKind = 'same' | 'changed' | 'added' | 'removed' | 'moved' | 'style';

export interface Step extends Placed {
  kind: StepKind;
}

export type StepCounts = Record<StepKind, number>;

export const noSteps = (): StepCounts => ({
  same: 0,
  changed: 0,
  added: 0,
  removed: 0,
  moved: 0,
  style: 0,
});

/** The most columns a user may match the rows by. */
export const MAX_KEY_COLUMNS = 8;

export interface CompareTablesOptions {
  /** How rows are matched: found by itself, the nth with the nth, or by these columns (ids). */
  match?: 'auto' | 'order' | { columns: readonly string[] };
  /** Whether the first row below any notes names the columns. */
  header?: 'auto' | 'yes' | 'no';
  /** Ids of columns to leave out. */
  skip?: ReadonlySet<string>;
  /** Count a different writing of the same value as no difference; missing zeros still count. */
  ignoreStyle?: boolean;
}

interface TableSide {
  /** The rows below the headings. */
  rows: readonly Row[];
  /** How many rows of the file stand above them: notes and headings. */
  offset: number;
}

export interface TableComparison {
  left: TableSide;
  right: TableSide;
  columns: ComparedColumn[];
  steps: Step[];
  counts: StepCounts;
  /** The columns the rows were matched by; empty when by their content or their order. */
  keys: ComparedColumn[];
  /** Ways to match that fit these tables, the best first: the ids of the columns of each. */
  suggestions: string[][];
  hasHeader: boolean;
  /** Rows above the headings: how many there are, and how many of them differ. */
  noteRows: number;
  changedNotes: number;
  /** Which kinds of writing differ, in how many cells. */
  reasons: Map<StyleReason, number>;
  /** Rows on both sides. */
  paired: number;
  /** Rows whose key stands in another row too; they were matched from the top. */
  repeatedKeys: number;
  /** So many rows moved that the table was probably sorted again. */
  reordered: boolean;
  /** Columns with another value in more than half of the rows: a time of export, a running number. */
  noisy: ComparedColumn[];
  /** The value of one cell; empty where the row or the column is missing on that side. */
  value(step: Placed, column: ComparedColumn, side: 'left' | 'right'): string;
  /** How a cell differs, or null when it does not, or is not compared. */
  difference(step: Placed, column: ComparedColumn): CellDifference | null;
}

const widthOf = (rows: readonly Row[]): number => rows.reduce((width, row) => Math.max(width, row.length), 0);

const sameRow = (a: Row, b: Row): boolean => a.join('\u0001') === b.join('\u0001');

/** How much the first column counts: it says more often than the others what a row is about. */
const FIRST_COLUMN = 1.5;

/** The text of the cells of `columns` that a row is recognized by; `unlike` when it has too few. */
function rowText(
  row: Row,
  columns: readonly ComparedColumn[],
  side: 'left' | 'right',
  unlike: string,
): string {
  let text = '';
  let filled = 0;
  for (const column of columns) {
    const value = row[column[side]] ?? '';
    if (value !== '') filled++;
    text += `\u0001${value}`;
  }
  return filled >= Math.min(2, columns.length) ? text : unlike;
}

class RowMatcher {
  repeated = 0;

  constructor(
    private readonly left: readonly Row[],
    private readonly right: readonly Row[],
    private readonly pace: Pace,
  ) {}

  inOrder(): Pair[] {
    const count = Math.min(this.left.length, this.right.length);
    return Array.from({ length: count }, (_, i): Pair => [i, i]);
  }

  /** Pairs rows with the same key; rows that share one are paired from the top. */
  async byKey(key: Pick<RowKey, 'columns' | 'dropZeros'>, clues: readonly ComparedColumn[]): Promise<Pair[]> {
    const waiting = new Map<string, number[]>();
    await inTurns(this.left.length, this.pace, (i) => {
      const text = keyText(this.left[i], key.columns, 'left', key.dropZeros);
      if (text === '') return;
      const rows = waiting.get(text);
      if (rows) {
        rows.push(i);
        this.repeated += rows.length === 2 ? 2 : 1;
      } else waiting.set(text, [i]);
    });
    const pairs: Pair[] = [];
    const seen = new Set<string>();
    await inTurns(this.right.length, this.pace, (j) => {
      const text = keyText(this.right[j], key.columns, 'right', key.dropZeros);
      if (text === '') return;
      if (seen.has(text)) this.repeated++;
      seen.add(text);
      const i = waiting.get(text)?.shift();
      if (i !== undefined) pairs.push([i, j]);
    });
    return this.pairLeftovers(pairs, clues);
  }

  /** Pairs rows that hold the same, then those between them that hold nearly the same. */
  async byContent(clues: readonly ComparedColumn[]): Promise<Pair[]> {
    const { left, right, pace } = this;
    // A row with hardly anything in it is like no other row.
    let same = await matchSame(
      left.map((row, i) => rowText(row, clues, 'left', `l${i}`)),
      right.map((row, i) => rowText(row, clues, 'right', `r${i}`)),
      pace,
    );
    const few = same.length < Math.min(left.length, right.length) * 0.2;
    if (few && left.length * right.length > 250_000) {
      // Nearly every row changed somewhere: go by the column with the most different values.
      const kinds = clues.map(
        (column) => new Set(left.slice(0, 2000).map((row) => row[column.left] ?? '')).size,
      );
      const best = clues[kinds.indexOf(Math.max(...kinds))];
      if (best) {
        same = await matchSame(
          left.map((row) => row[best.left] ?? ''),
          right.map((row) => row[best.right] ?? ''),
          pace,
        );
      }
    }
    const looseRows = (rows: readonly Row[], side: 'left' | 'right'): ((i: number) => string[]) => {
      const known: string[][] = [];
      return (i) => (known[i] ??= clues.map((column) => looseText(rows[i][column[side]] ?? '')));
    };
    const looseLeft = looseRows(left, 'left');
    const looseRight = looseRows(right, 'right');
    const alike = (i: number, j: number): number => {
      const a = looseLeft(i);
      const b = looseRight(j);
      let equal = 0;
      for (let k = 0; k < a.length; k++) {
        if (a[k] === b[k]) equal += k === 0 ? FIRST_COLUMN : 1;
      }
      return equal / (a.length - 1 + FIRST_COLUMN);
    };
    const pairs = await pairSimilar(same, left.length, right.length, alike, pace);
    return this.pairLeftovers(pairs, clues);
  }

  /** Adds the rows left over that hold the same and stand once on each side: they only moved. */
  private pairLeftovers(pairs: Pair[], clues: readonly ComparedColumn[]): Pair[] {
    const leftDone = new Uint8Array(this.left.length);
    const rightDone = new Uint8Array(this.right.length);
    for (const [i, j] of pairs) {
      leftDone[i] = 1;
      rightDone[j] = 1;
    }
    const single = (rows: readonly Row[], done: Uint8Array, side: 'left' | 'right'): Map<string, number> => {
      const at = new Map<string, number>();
      rows.forEach((row, i) => {
        if (done[i]) return;
        const text = rowText(row, clues, side, '');
        if (text !== '') at.set(text, at.has(text) ? -1 : i);
      });
      return at;
    };
    const onLeft = single(this.left, leftDone, 'left');
    for (const [text, j] of single(this.right, rightDone, 'right')) {
      const i = onLeft.get(text) ?? -1;
      if (i >= 0 && j >= 0) pairs.push([i, j]);
    }
    return pairs.sort((x, y) => x[1] - y[1]);
  }
}

/** The names of the columns of a table: its headings, or empty ones, as many as its widest row. */
function headings(rows: readonly Row[], hasHeader: boolean): string[] {
  return Array.from({ length: widthOf(rows) }, (_, i) => (hasHeader ? (rows[0]?.[i] ?? '') : ''));
}

/** Rows without the notes above them, and whether the first of them names the columns. */
function readsHeader(a: readonly Row[], b: readonly Row[], header: 'auto' | 'yes' | 'no'): boolean {
  if (header !== 'auto') {
    return header === 'yes';
  }
  return sameRow(a[0] ?? [], b[0] ?? []) || !(startsWithData(a) && startsWithData(b));
}

/** The least a key found here must score to match rows by it. */
const MIN_KEY_SCORE = 0.3;

/** The key to match by: the one the user picked, or the best one found when it fits well enough. */
function chooseKey(
  match: NonNullable<CompareTablesOptions['match']>,
  shared: readonly ComparedColumn[],
  found: readonly RowKey[],
): Pick<RowKey, 'columns' | 'dropZeros'> | null {
  if (typeof match !== 'object') {
    return match === 'auto' ? (found[0] ?? null) : null;
  }
  const columns = shared.filter((column) => match.columns.includes(column.id)).slice(0, MAX_KEY_COLUMNS);
  if (columns.length === 0) {
    return null;
  }
  const known = found.find(
    (key) => key.columns.length === columns.length && key.columns.every((column) => columns.includes(column)),
  );
  return known ?? { columns, dropZeros: false };
}

/** How many of the rows above the headings differ. */
function countChangedNotes(left: readonly Row[], right: readonly Row[]): number {
  let changed = 0;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (!sameRow(left[i] ?? [], right[i] ?? [])) changed++;
  }
  return changed;
}

/** Tells what became of each row, and counts it by kind, by column and by reason. */
class RowJudge {
  readonly counts = noSteps();
  moves = 0;
  private readonly comparing: ReadonlySet<ComparedColumn>;

  constructor(
    private readonly left: readonly Row[],
    private readonly right: readonly Row[],
    readonly compared: readonly ComparedColumn[],
    private readonly ignoreStyle: boolean,
  ) {
    this.comparing = new Set(compared);
  }

  value(step: Placed, column: ComparedColumn, side: 'left' | 'right'): string {
    const rows = side === 'left' ? this.left : this.right;
    return step[side] < 0 || column[side] < 0 ? '' : (rows[step[side]][column[side]] ?? '');
  }

  difference(step: Placed, column: ComparedColumn): CellDifference | null {
    if (step.left < 0 || step.right < 0 || !this.comparing.has(column)) {
      return null;
    }
    const how = cellDifference(this.value(step, column, 'left'), this.value(step, column, 'right'));
    return how === 'style' && this.ignoreStyle ? null : how;
  }

  judge(step: Step, at: number): void {
    step.kind = step.left < 0 ? 'added' : step.right < 0 ? 'removed' : this.kindOfPair(step, at);
    this.counts[step.kind]++;
  }

  private kindOfPair(step: Step, at: number): StepKind {
    let kind: StepKind = step.moved ? 'moved' : 'same';
    if (step.moved) {
      this.moves++;
    }
    for (const column of this.compared) {
      const how = this.difference(step, column);
      if (how === 'value') {
        kind = 'changed';
        if (column.changed++ === 0) column.changedAt = at;
      } else if (how !== null) {
        if (kind !== 'changed') kind = 'style';
        if (column.restyled++ === 0) column.restyledAt = at;
        this.addReason(step, column, how);
      }
    }
    return kind;
  }

  private addReason(step: Step, column: ComparedColumn, how: CellDifference): void {
    const reason =
      how === 'zeros'
        ? 'zeros'
        : styleReason(this.value(step, column, 'left'), this.value(step, column, 'right'));
    column.reasons.set(reason, (column.reasons.get(reason) ?? 0) + 1);
  }
}

/** The kinds of writing that differ, over all columns. */
function allReasons(columns: readonly ComparedColumn[]): Map<StyleReason, number> {
  const all = new Map<StyleReason, number>();
  for (const { reasons } of columns) {
    for (const [reason, count] of reasons) all.set(reason, (all.get(reason) ?? 0) + count);
  }
  return all;
}

/**
 * Compares two tables given as rows of text, headings included. `pace` lets a
 * long comparison give the browser a turn now and then.
 */
export async function compareTables(
  leftRows: readonly Row[],
  rightRows: readonly Row[],
  options: CompareTablesOptions = {},
  pace: Pace = () => null,
): Promise<TableComparison> {
  const { match = 'auto', header = 'auto', skip = new Set<string>() } = options;
  const leftNotes = countNoteRows(leftRows);
  const rightNotes = countNoteRows(rightRows);
  const a = leftRows.slice(leftNotes);
  const b = rightRows.slice(rightNotes);
  const hasHeader = readsHeader(a, b, header);
  const named = hasHeader ? 1 : 0;
  const left = a.slice(named);
  const right = b.slice(named);

  const aligned = alignColumns(headings(a, hasHeader), headings(b, hasHeader), hasHeader);
  const shared = aligned.filter((column) => column.left >= 0 && column.right >= 0);
  const { keys, numberedAgain } = await findRowKeys(left, right, shared, pace);
  const found = keys.filter((one) => one.score >= MIN_KEY_SCORE);
  const key = chooseKey(match, shared, found);
  const clues = shared.filter(
    (column) => !key?.columns.includes(column) && !numberedAgain.includes(column) && !skip.has(column.id),
  );
  const matcher = new RowMatcher(left, right, pace);
  let pairs: Pair[];
  if (match === 'order') pairs = matcher.inOrder();
  else if (key) pairs = await matcher.byKey(key, clues);
  else pairs = await matcher.byContent(clues.length > 0 ? clues : shared);

  const columns = joinRenamed(aligned, left, right, pairs);
  for (const column of columns) {
    column.skipped = skip.has(column.id);
  }
  const judge = new RowJudge(
    left,
    right,
    columns.filter((column) => column.left >= 0 && column.right >= 0 && !column.skipped),
    options.ignoreStyle ?? false,
  );
  const steps = weave(pairs, left.length, right.length) as Step[];
  await inTurns(steps.length, pace, (n) => judge.judge(steps[n], n));
  return {
    left: { rows: left, offset: leftNotes + named },
    right: { rows: right, offset: rightNotes + named },
    columns,
    steps,
    counts: judge.counts,
    keys: key?.columns ?? [],
    suggestions: found.map((one) => one.columns.map((column) => column.id)),
    hasHeader,
    noteRows: Math.max(leftNotes, rightNotes),
    changedNotes: countChangedNotes(leftRows.slice(0, leftNotes), rightRows.slice(0, rightNotes)),
    reasons: allReasons(columns),
    paired: pairs.length,
    repeatedKeys: matcher.repeated,
    reordered: judge.moves > Math.max(10, pairs.length * 0.2),
    noisy: judge.compared.filter((column) => pairs.length >= 10 && column.changed > pairs.length * 0.5),
    value: (step, column, side) => judge.value(step, column, side),
    difference: (step, column) => judge.difference(step, column),
  };
}
