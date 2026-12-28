// SPDX-License-Identifier: MIT
/**
 * One comparison as it is being looked at: how the files are compared, the
 * result, which rows are shown and which change is in front. It has no DOM, so
 * every way to show a comparison reads the same rows from it.
 */
import { sharedWays, type CompareAs } from '../../app/commands/compare/content';
import { ComparisonRun, type CompareResult } from '../../app/commands/compare/run';
import { getComparePreferences, type CompareRange } from '../../app/prefs/compare';
import { changedSinceRead, type CompareSide, type Comparison } from '../../app/state/comparisons';
import type { CellDifference } from '../../core/compare/loose';
import type { Pace } from '../../core/compare/sequence';
import {
  noSteps,
  type ComparedColumn,
  type CompareTablesOptions,
  type Step,
  type StepCounts,
  type StepKind,
  type TableComparison,
} from '../../core/compare/tables';

/** Rows without a change that are folded into one line: `count` steps from `from`. */
export interface Fold {
  from: number;
  count: number;
  /** Every one is the same in both files; else some hold a change that is hidden. */
  same: boolean;
}

/** A row on screen: the place of its step, or a fold. */
export type ShownRow = number | Fold;

export interface ChangedCell {
  column: ComparedColumn;
  difference: CellDifference;
}

/** How many rows stay around a change. */
const ROWS_AROUND = 3;

/** Thrown out of a comparison that a newer one replaces. */
class Superseded extends Error {}

export class CompareSession {
  as: CompareAs;
  result: CompareResult | null = null;
  match: NonNullable<CompareTablesOptions['match']> = 'auto';
  header: NonNullable<CompareTablesOptions['header']> = 'auto';
  /** Ids of the columns that are not compared. */
  readonly skip = new Set<string>();
  /** Show only the columns with a change in them. */
  changedColumnsOnly = false;
  /** The file in front where one lies over the other. */
  front: CompareSide = 'right';
  /** Kinds of changes that are not shown. */
  readonly hidden = new Set<StepKind>();
  /** Show all remarks about the files, not only the first. */
  allRemarks = false;
  /** The step of the change in front, or -1. */
  at = -1;
  /** Folds that were opened, by their first step. */
  private readonly unfolded = new Set<number>();
  /** Kinds the user showed or hid, which stay so when the files are compared again. */
  private readonly chosenKinds = new Set<StepKind>();
  private readonly run: ComparisonRun;
  private latest = 0;
  private shown: ShownRow[] | null = null;
  private stops: number[] | null = null;

  constructor(readonly comparison: Comparison) {
    this.run = new ComparisonRun(comparison);
    this.as = this.ways[0] ?? 'text';
  }

  get ways(): CompareAs[] {
    return sharedWays(this.comparison.left, this.comparison.right);
  }

  /** Whether a file was edited since it was compared. */
  get outdated(): boolean {
    return changedSinceRead(this.comparison.left) || changedSinceRead(this.comparison.right);
  }

  get steps(): readonly Step[] {
    if (!this.result) return [];
    return this.result.as === 'table' ? this.result.table.steps : this.result.text.steps;
  }

  get counts(): StepCounts {
    if (!this.result) return noSteps();
    return this.result.as === 'table' ? this.result.table.counts : this.result.text.counts;
  }

  /** How many rows differ, whether they are shown or not. */
  get changes(): number {
    return this.steps.length - this.counts.same;
  }

  /** Compare with the present options. Resolves false when a later call took over. */
  async compute(pace: Pace): Promise<boolean> {
    const turn = ++this.latest;
    if (!this.ways.includes(this.as)) {
      this.as = this.ways[0] ?? 'text';
    }
    try {
      const { as, match, header, skip } = this;
      const { ignoreStyle } = getComparePreferences();
      const result = await this.run.run({ as, match, header, skip: new Set(skip), ignoreStyle }, () => {
        if (turn !== this.latest) throw new Superseded();
        return pace();
      });
      if (turn !== this.latest) return false;
      this.result = result;
    } catch (err) {
      if (err instanceof Superseded) return false;
      throw err;
    }
    this.at = -1;
    this.unfolded.clear();
    this.hideWhatBuries();
    this.touch();
    return true;
  }

  /** Read the files again when they are compared next. */
  forgetFiles(): void {
    this.run.forget();
  }

  /** Forget how rows and columns were matched, for another sheet. */
  resetMatching(): void {
    this.match = 'auto';
    this.header = 'auto';
    this.skip.clear();
    this.chosenKinds.clear();
  }

  /** What is shown changed: work out the rows again. */
  touch(): void {
    this.shown = null;
    this.stops = null;
  }

  /**
   * A table that was sorted again, or saved by a program that writes every
   * value its own way, has more of these than of real changes. They start
   * hidden then, so they do not bury the rest.
   */
  private hideWhatBuries(): void {
    this.startHidden('moved', this.result?.as === 'table' && this.result.table.reordered);
    this.startHidden('style', this.manyRestyled);
  }

  private startHidden(kind: StepKind, hidden: boolean): void {
    if (this.chosenKinds.has(kind)) return;
    if (hidden) this.hidden.add(kind);
    else this.hidden.delete(kind);
  }

  /** So many rows differ only in writing that they bury the others. */
  get manyRestyled(): boolean {
    if (this.result?.as !== 'table') return false;
    const { counts, paired } = this.result.table;
    const others = counts.changed + counts.added + counts.removed;
    return others > 0 && counts.style > Math.max(10, paired * 0.5);
  }

  toggleKind(kind: StepKind): void {
    this.chosenKinds.add(kind);
    if (!this.hidden.delete(kind)) this.hidden.add(kind);
    this.at = -1;
    this.touch();
  }

  /** The kind a step is shown as; `same` for one that is hidden. */
  shownKind(step: Step): StepKind {
    return this.hidden.has(step.kind) ? 'same' : step.kind;
  }

  /** How a cell differs, as far as it is shown: a hidden kind of writing is none. */
  difference(table: TableComparison, step: Step, column: ComparedColumn): CellDifference | null {
    const difference = table.difference(step, column);
    return difference !== 'value' && this.hidden.has('style') ? null : difference;
  }

  /** The cells of a row that differ: other values first, then other writings. */
  changedCells(table: TableComparison, step: Step): ChangedCell[] {
    if (step.left < 0 || step.right < 0) return [];
    const cells: ChangedCell[] = [];
    for (const column of table.columns) {
      const difference = this.difference(table, step, column);
      if (difference) cells.push({ column, difference });
    }
    return cells.sort((a, b) => Number(b.difference === 'value') - Number(a.difference === 'value'));
  }

  /** The rows to show, with stretches of unchanged ones folded. */
  rows(range: CompareRange): readonly ShownRow[] {
    if (this.shown) return this.shown;
    const { steps } = this;
    if (range === 'all') {
      return (this.shown = steps.map((_, i) => i));
    }
    const around = range === 'around' ? ROWS_AROUND : 0;
    const near = new Uint8Array(steps.length);
    steps.forEach((step, i) => {
      if (this.shownKind(step) !== 'same') {
        near.fill(1, Math.max(0, i - around), i + around + 1);
      }
    });
    const rows: ShownRow[] = [];
    for (let i = 0; i < steps.length;) {
      const from = i;
      while (i < steps.length && near[i] === near[from]) i++;
      if (near[from] || this.unfolded.has(from) || i - from === 1) {
        for (let k = from; k < i; k++) rows.push(k);
      } else {
        const same = steps.slice(from, i).every((step) => step.kind === 'same');
        rows.push({ from, count: i - from, same });
      }
    }
    return (this.shown = rows);
  }

  unfold(fold: Fold): void {
    this.unfolded.add(fold.from);
    this.shown = null;
  }

  /** The steps of all changes that are shown, for a list of them. */
  changedSteps(): number[] {
    return this.steps.flatMap((step, i) => (this.shownKind(step) === 'same' ? [] : [i]));
  }

  /**
   * Where Next Change stops: rows added or removed together are one stop, and
   * rows that only write their values another way are passed when there is more.
   */
  changeStops(): readonly number[] {
    if (this.stops) return this.stops;
    const kinds = this.steps.map((step) => this.shownKind(step));
    const more = kinds.some((kind) => kind !== 'same' && kind !== 'style');
    const stops: number[] = [];
    kinds.forEach((kind, i) => {
      if (kind === 'same' || (more && kind === 'style')) return;
      if ((kind === 'added' || kind === 'removed') && kinds[i - 1] === kind) return;
      stops.push(i);
    });
    return (this.stops = stops);
  }

  /** How many rows were added or removed together from step `at` on. */
  runLength(at: number): number {
    const { kind } = this.steps[at];
    let end = at + 1;
    if (kind === 'added' || kind === 'removed') {
      while (this.steps[end]?.kind === kind) end++;
    }
    return end - at;
  }

  /** The change after or before the one in front, going round at the ends; -1 for none. */
  neighbor(by: 1 | -1): number {
    const stops = this.changeStops();
    if (stops.length === 0) return -1;
    const next =
      by > 0 ? stops.find((stop) => stop > this.at) : stops.filter((stop) => stop < this.at).pop();
    return next ?? stops[by > 0 ? 0 : stops.length - 1];
  }

  /**
   * The columns a row is recognized by: the ones the rows were matched by, and
   * with a single one the next column too, which often has a name in it.
   */
  nameColumns(table: TableComparison): ComparedColumn[] {
    if (table.keys.length > 1) return table.keys;
    const first = table.keys[0] ?? table.columns[0];
    if (!first) return [];
    const next = table.columns[table.columns.indexOf(first) + 1];
    return next ? [first, next] : [first];
  }

  /** The columns to show. */
  columnsOf(table: TableComparison): ComparedColumn[] {
    if (!this.changedColumnsOnly) return table.columns;
    const names = this.nameColumns(table);
    const styles = !this.hidden.has('style');
    return table.columns.filter(
      (column) =>
        column.left < 0 ||
        column.right < 0 ||
        names.includes(column) ||
        column.changed > 0 ||
        (styles && column.restyled > 0),
    );
  }

  /** The line of its file a step stands on, to find the place again in the other way to compare. */
  lineOf(at: number): { side: CompareSide; line: number } | null {
    const step = this.steps[at];
    if (!step) return null;
    const side = step.right < 0 ? 'left' : 'right';
    return { side, line: this.fileLine(step, side) };
  }

  private fileLine(step: Step, side: CompareSide): number {
    if (this.result?.as !== 'table') return step[side];
    const row = step[side] + this.result.table[side].offset;
    return this.result[side].lines?.[row] ?? row;
  }

  /** The change nearest to a line of one file, or -1. */
  nearestTo({ side, line }: { side: CompareSide; line: number }): number {
    let best = -1;
    let nearest = Infinity;
    for (const at of this.changeStops()) {
      const step = this.steps[at];
      const away = step[side] < 0 ? Infinity : Math.abs(this.fileLine(step, side) - line);
      if (away < nearest) {
        nearest = away;
        best = at;
      }
    }
    return best;
  }

  /** The row of its file a step stands in, from 0, or null where the file does not have it. */
  fileRow(step: Step, side: CompareSide): number | null {
    if (step[side] < 0) return null;
    return step[side] + (this.result?.as === 'table' ? this.result.table[side].offset : 0);
  }
}
