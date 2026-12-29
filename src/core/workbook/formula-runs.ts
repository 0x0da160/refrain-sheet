// SPDX-License-Identifier: MIT
/**
 * A worksheet's formula cells, grouped into **runs**: consecutive cells of one
 * column whose formulas are the same formula written for successive rows
 * (`=E2*F2`, `=E3*F3`, …). A run keeps one parsed {@link FormulaTemplate} for
 * all its cells, so a million filled-down formulas cost one parse and one
 * syntax tree instead of a million, and the recalculation engine can reason
 * about them as one block (which rows read a changed cell is arithmetic on the
 * run, not a walk over its cells).
 *
 * Membership is decided by text alone: a cell joins the run above it only
 * when its input equals the run's template written for that row. Formulas
 * that are not copies of their neighbour simply form runs of one cell, which
 * is what every formula cell was before runs existed.
 *
 * The index is derived state. The worksheet reports every change to it
 * ({@link cellChanged}, {@link reset}); nothing here is persisted.
 */
import { isFormula, type ParseResult } from '../formula';
import { canSpill } from '../formula/spill';
import type { NameSource } from '../formula/names';
import { boundTemplate, compileTemplate, type FormulaTemplate, templateSource } from '../formula/template';

/** A template plus what only the workbook layer can say about it. */
interface RunTemplate extends FormulaTemplate {
  /** True when the formula could return an array (see `canSpill`). */
  readonly canSpill: boolean;
  /** What its names stand for has taken their place. */
  readonly bound?: boolean;
}

export interface FormulaRun {
  readonly col: number;
  /** First and last row of the run, inclusive. */
  start: number;
  end: number;
  /** The row the template is written for; the cell at `row` evaluates it shifted by `row - baseRow`. */
  readonly baseRow: number;
  readonly template: RunTemplate;
}

/** What the index reads from its worksheet. */
export interface FormulaSource {
  readonly rowCount: number;
  readonly columnCount: number;
  getValue(row: number, col: number): string;
  /** The number of formula cells in each row (rows with none are skipped). */
  formulaRowCounts(): readonly number[];
}

/**
 * Single-cell edits applied in place before the index is rebuilt from
 * scratch. Each one may split a run, so an unbounded series would fragment
 * the index; a rebuild is one pass over the worksheet's formula cells.
 */
const MAX_EDITS_BEFORE_REBUILD = 64;

/** The workbook's names, for the formulas of one worksheet. */
export interface SheetNames extends NameSource {
  /** Changes with everything that can change what a name stands for. */
  readonly version: number;
}

const runOf = (col: number, row: number, template: FormulaTemplate, bound = false): FormulaRun => ({
  col,
  start: row,
  end: row,
  baseRow: row,
  template: { ...template, bound, canSpill: template.parsed.ok && canSpill(template.parsed.ast) },
});

const makeRun = (col: number, row: number, src: string): FormulaRun => runOf(col, row, compileTemplate(src));

/** True when `src`, at `row`, is the run's formula written for that row. */
function continues(run: FormulaRun, row: number, src: string): boolean {
  const shift = row - run.baseRow;
  return shift >= 0 && shift <= run.template.maxShift && templateSource(run.template, shift) === src;
}

/**
 * Gathers the runs of a worksheet while a file's cells are being read, so
 * they need not be looked for afterwards. Each formula cell comes once, and
 * those of a column come from top to bottom; {@link finish} says when they
 * did not.
 */
export class FormulaRunBuilder {
  private readonly runs: FormulaRun[][] = [];
  private readonly counts: number[] = [];
  private ordered = true;

  /** The formula `src` at `row`, `col`. `copied`: it is known to be the one right above it filled down. */
  add(row: number, col: number, src: string, copied: boolean): void {
    const runs = (this.runs[col] ??= []);
    const open = runs[runs.length - 1];
    if (open && open.end >= row) {
      this.ordered = false;
    } else if (
      open &&
      open.end === row - 1 &&
      (copied ? row - open.baseRow <= open.template.maxShift : continues(open, row, src))
    ) {
      open.end = row;
    } else {
      runs.push(makeRun(col, row, src));
    }
    this.counts[row] = (this.counts[row] ?? 0) + 1;
  }

  /** A cell already added is not what it was. */
  disorder(): void {
    this.ordered = false;
  }

  /** The runs by column and the number of formulas by row, or null when the cells came in no such order. */
  finish(rowCount: number, columnCount: number): { runs: FormulaRun[][]; counts: number[] } | null {
    return this.ordered
      ? {
          runs: Array.from({ length: columnCount }, (_, col) => this.runs[col] ?? []),
          counts: Array.from({ length: rowCount }, (_, row) => this.counts[row] ?? 0),
        }
      : null;
  }
}

export class FormulaRunIndex {
  /** Per column, its runs in row order; null until first needed and after {@link reset}. */
  private columns: FormulaRun[][] | null = null;
  /** Per column, where the last lookup found its run (lookups mostly walk down a column). */
  private last: number[] = [];
  private edits = 0;
  /**
   * Parsed formulas of cells no run covers — a formula in a worksheet whose
   * rows are not indexed as formula rows. Keyed by cell, checked against the
   * source, exactly as every formula cell was cached before runs existed.
   */
  private readonly strays = new Map<string, { src: string; parsed: ParseResult }>();
  /** The workbook's names, and the worksheet these formulas are on; null while it is in no workbook. */
  private names: { readonly source: SheetNames; readonly sheetId: string } | null = null;
  /** The {@link SheetNames.version} the names in {@link columns} were last looked up at. */
  private boundAt = -1;
  /** What the formulas here have added to {@link NameSource.parts} since then. */
  private parts = 0;

  constructor(private readonly source: FormulaSource) {}

  /** The worksheet, whose id is `sheetId`, is in the workbook with the names of `source`. */
  useNames(source: SheetNames, sheetId: string): void {
    this.names = { source, sheetId };
    this.boundAt = -1;
  }

  /** Every run, per column in row order. */
  runs(): readonly (readonly FormulaRun[])[] {
    const columns = (this.columns ??= this.build());
    return this.names === null || this.boundAt === this.names.source.version ? columns : this.bind(columns);
  }

  /** Take `runs`, by column, for what {@link runs} would find. */
  adopt(runs: FormulaRun[][]): void {
    this.reset();
    this.columns = runs;
  }

  /** Look the names in the formulas up, again if they were before. */
  private bind(columns: FormulaRun[][]): FormulaRun[][] {
    this.boundAt = this.names!.source.version;
    this.parts = 0;
    this.last = [];
    this.strays.clear();
    columns.forEach((runs, col) => {
      if (runs.some(({ template }) => template.names)) {
        columns[col] = runs.flatMap((run) => (run.template.names ? this.boundRuns(run) : [run]));
      }
    });
    return columns;
  }

  /** `run` with what its names stand for: several where these lead past the first or the last row. */
  private boundRuns(run: FormulaRun): FormulaRun[] {
    const out: FormulaRun[] = [];
    for (let start = run.start; start <= run.end;) {
      const isFirst = start === run.baseRow && !run.template.bound;
      const src = templateSource(run.template, start - run.baseRow);
      const next = this.bound(run.col, start, isFirst ? run.template : compileTemplate(src));
      next.end = Math.min(run.end, start + next.template.maxShift);
      out.push(next);
      start = next.end + 1;
    }
    return out;
  }

  /** The run of a formula that begins at `row`, with what its names stand for. */
  private bound(col: number, row: number, template: FormulaTemplate): FormulaRun {
    if (!template.names || !this.names) {
      return runOf(col, row, template);
    }
    const { source, sheetId } = this.names;
    const before = source.parts;
    const run = runOf(col, row, boundTemplate(template, source, { sheetId, row, col }), true);
    this.parts += source.parts - before;
    return run;
  }

  /** The run covering a formula cell, or null when no run does. */
  runAt(row: number, col: number): FormulaRun | null {
    const runs = this.runs()[col] as readonly FormulaRun[] | undefined;
    if (!runs || runs.length === 0) {
      return null;
    }
    let i = this.last[col] ?? 0;
    if (i >= runs.length || row < runs[i].start || row > runs[i].end) {
      i = this.position(runs, row);
      if (i >= runs.length || row < runs[i].start) {
        return null;
      }
      this.last[col] = i;
    }
    return runs[i];
  }

  /** The runs of one column that cover any of rows `top..bottom`, in row order. */
  runsBetween(col: number, top: number, bottom: number): FormulaRun[] {
    const runs = this.runs()[col] ?? [];
    const out: FormulaRun[] = [];
    for (let i = this.position(runs, top); i < runs.length && runs[i].start <= bottom; i++) {
      out.push(runs[i]);
    }
    return out;
  }

  /** True once a formula cell outside every run has been evaluated (see {@link stray}). */
  get hasStrays(): boolean {
    return this.strays.size > 0;
  }

  /** The parsed formula of a cell that {@link runAt} does not cover. */
  stray(row: number, col: number, input: string): ParseResult {
    const key = `${row},${col}`;
    let entry = this.strays.get(key);
    if (!entry || entry.src !== input) {
      entry = { src: input, parsed: this.bound(col, row, compileTemplate(input)).template.parsed };
      this.strays.set(key, entry);
    }
    return entry.parsed;
  }

  /** One cell's input changed, to `input`; `was`/`now` say whether it held, and holds, a formula. */
  cellChanged(row: number, col: number, input: string, was: boolean, now: boolean): void {
    if (!this.columns || (!was && !now)) {
      return;
    }
    this.edits += 1;
    if (this.edits > MAX_EDITS_BEFORE_REBUILD) {
      this.reset();
      return;
    }
    const runs = (this.columns[col] ??= []);
    if (was) {
      this.remove(runs, row);
    }
    if (now) {
      this.insert(runs, col, row, input);
    }
  }

  /** Forget everything: rows or columns moved, so no run is where it was. */
  reset(): void {
    this.columns = null;
    this.last = [];
    this.edits = 0;
    if (this.boundAt === this.names?.source.version) {
      this.names.source.parts -= this.parts;
    }
    this.boundAt = -1;
    this.parts = 0;
    this.strays.clear();
  }

  /** The index of the first run that ends at or after `row`. */
  private position(runs: readonly FormulaRun[], row: number): number {
    let low = 0;
    let high = runs.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (runs[mid].end < row) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low;
  }

  private remove(runs: FormulaRun[], row: number): void {
    const i = this.position(runs, row);
    const run = runs[i];
    if (!run || row < run.start) {
      return;
    }
    if (run.start === run.end) {
      runs.splice(i, 1);
    } else if (row === run.start) {
      run.start += 1;
    } else if (row === run.end) {
      run.end -= 1;
    } else {
      runs.splice(i + 1, 0, { ...run, start: row + 1 });
      run.end = row - 1;
    }
  }

  private insert(runs: FormulaRun[], col: number, row: number, src: string): void {
    const i = this.position(runs, row);
    const above = runs[i - 1];
    if (above && above.end === row - 1 && continues(above, row, src)) {
      above.end = row;
      // Rejoin the two halves of a run this cell was once cut out of.
      const below = runs[i];
      if (
        below &&
        below.start === row + 1 &&
        below.template === above.template &&
        below.baseRow === above.baseRow
      ) {
        above.end = below.end;
        runs.splice(i, 1);
      }
      return;
    }
    runs.splice(i, 0, this.bound(col, row, compileTemplate(src)));
  }

  private build(): FormulaRun[][] {
    const { rowCount, columnCount } = this.source;
    const columns: FormulaRun[][] = Array.from({ length: columnCount }, () => []);
    const counts = this.source.formulaRowCounts();
    for (let row = 0; row < rowCount; row++) {
      if (counts[row] === 0) {
        continue;
      }
      for (let col = 0; col < columnCount; col++) {
        const src = this.source.getValue(row, col);
        if (!isFormula(src)) {
          continue;
        }
        const runs = columns[col];
        const open = runs[runs.length - 1];
        if (open && open.end === row - 1 && continues(open, row, src)) {
          open.end = row;
        } else {
          runs.push(makeRun(col, row, src));
        }
      }
    }
    return columns;
  }
}
