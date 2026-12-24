// SPDX-License-Identifier: MIT
/**
 * The workbook's recalculation engine: formula evaluation, the workbook-wide
 * memo, dynamic-array spill placement, the volatile-function clock, and the
 * cached statistics conditional formatting reads.
 *
 * It is owned by `RsfDocument` and reads the workbook only through
 * {@link RecalcHost}, so the workbook keeps sole ownership of its worksheets
 * and persisted settings while every derived (never persisted) value lives
 * here. The rules it implements are documented on `RsfDocument` and in
 * knowledge/architecture/invariants.md ("Workbook-wide recalculation"):
 * results are recomputed lazily on next access and there is no timer. A
 * change to one cell's input drops the results that can read that cell
 * ({@link invalidate} with the cell, see `recalc-dependents.ts`); any other
 * mutation, and any workbook the narrow rule does not cover, drops
 * everything.
 */
import { errorValue, evaluateAst, evaluateAstArray, isFormula, type EvalContext } from '../formula';
import type { RefArea } from '../formula/functions';
import { dropCachedRanges } from '../formula/range-grid';
import { cellKey, EMPTY_SPILL_MAP, isEmptySpillMap, type SpillAnchor, type SpillMap } from '../formula/spill';
import { type ColumnData, EMPTY_VALUE, type FormulaValue, type ValueGrid } from '../formula/value';
import { CellMemo } from './cell/memo';
import { typedValue } from './cell/number-format';
import { ColumnStore } from './column-store';
import {
  colorScaleColor,
  colorScaleRange,
  duplicateKey,
  findDuplicateKeys,
  matchesCellValueRule,
  type CellConditionalFormat,
  type ConditionalFormatStyle,
} from './conditional-format';
import { DeepChains } from './deep-chains';
import type { DisplayLanguageId } from './display-language';
import { type CellRect, formulaCellsReading } from './recalc-dependents';
import { leftOutOf, learnFilteredRows } from './shown-rows';
import { SpillRounds } from './spill-rounds';
import { timeZoneOffsetMs } from './timezone';
import type { Worksheet } from './worksheet';

/** What the engine reads from the workbook that owns it. */
export interface RecalcHost {
  /** Every worksheet, in display order. */
  readonly sheets: readonly Worksheet[];
  /** Resolve a worksheet by display name (case-insensitive), for cross-sheet references. */
  sheetByName(name: string): Worksheet | null;
  /** The workbook's IANA timezone, read by `TODAY()`/`NOW()`. */
  readonly timezone: string;
  /** The workbook's display language, read by `TEXT()`. */
  readonly displayLanguage: DisplayLanguageId;
  /** The workbook's revision counter, which keys the conditional-format statistics cache. */
  readonly revisionCounter: number;
  /** A cell's text as it is displayed, which filters read. */
  getSheetDisplayValue(sheetId: string, row: number, col: number): string;
  /** {@link RecalcEngine.evaluate}, for them as well. */
  evaluateInSheet(sheet: Worksheet, row: number, col: number): FormulaValue;
}

/** One cell whose input changed: the only kind of mutation the engine can follow narrowly. */
export interface CellChange {
  sheet: Worksheet;
  row: number;
  col: number;
}

/** Cached per-rule statistics — see {@link RecalcEngine.conditionalFormatStats}. */
type ConditionalFormatRuleStats =
  { kind: 'duplicate'; keys: Set<string> } | { kind: 'colorScale'; min: number; max: number };

/** Stands in the memo for a cell that is being evaluated; reading it is a circular reference. */
const EVALUATING: FormulaValue = { type: 'error', code: '#CYCLE!' };

/**
 * Cell changes followed one by one before the engine gives up and drops
 * everything: a paste or fill of this many cells is cheaper to recompute than
 * to trace.
 */
const MAX_TRACKED_CHANGES = 2000;

/** Run checks one narrow invalidation may spend (see `formulaCellsReading`). */
const DEPENDENT_SEARCH_BUDGET = 2_000_000;

export class RecalcEngine {
  /**
   * Workbook-wide evaluation memo, per worksheet. Dropped whole by any
   * mutation that is not a plain cell change (see {@link invalidate}),
   * because a cross-sheet reference means a change in one worksheet can
   * invalidate a formula in another.
   */
  private memo = new Map<Worksheet, CellMemo<FormulaValue>>();
  /** Array formulas being evaluated for the spill maps; a re-entry is a circular reference. */
  private readonly spilling = new Set<string>();
  /** Per-worksheet evaluation contexts, rebuilt after any full invalidation. */
  private evalContexts = new Map<Worksheet, EvalContext>();
  /** Typed copies of the columns long ranges scan (see `column-store.ts`), per worksheet and column. */
  private columns = new Map<Worksheet, Array<ColumnStore | undefined>>();
  /**
   * Cell changes since the last evaluation, not yet applied to the memo.
   * Applying them is deferred to the next read ({@link settle}), so a burst
   * of edits is traced once.
   */
  private changes: CellChange[] = [];
  /** When the latest of {@link changes} was made: the instant the clock advances to. */
  private changedAt = 0;
  /** True when rows were hidden or shown since the last evaluation, which subtotals count by. */
  private rowsChanged = false;
  /** False when an evaluation has to look at the above first ({@link prepare}). */
  private ready = false;
  /**
   * True once an evaluation met a circular reference since the memo was last
   * dropped whole. What a cell on a cycle shows depends on which cell was
   * asked first, so results kept across a change could differ from a fresh
   * recalculation; with this set, the next change drops everything, exactly
   * as every change used to.
   */
  private sawCycle = false;

  /**
   * Per-worksheet dynamic-array spill maps, rebuilt lazily after any mutation.
   * Null means "not built yet"; see {@link spillFor}. Derived spill values are
   * never stored in a worksheet and never written to a `.rsf` file — they are
   * recomputed from the anchor formulas, which is what makes undo/redo,
   * structural edits, and persistence need no spill-specific handling.
   */
  private spillMaps: Map<string, SpillMap> | null = null;
  /** What works the spill maps out, while they are being built; reading a cell goes by it then. */
  private building: SpillRounds | null = null;
  /** Evaluates a formula that others wait for, however many these are. */
  private readonly chains = new DeepChains({
    read: (sheet, row, col) => this.read(sheet, row, col),
    hold: (sheet, row, col) => {
      if (!this.building?.hold(sheet, row, col)) {
        this.memoFor(sheet).set(row, col, EVALUATING);
      }
    },
    release: (sheet, row, col) => {
      if (!this.building?.release(sheet, row, col)) {
        this.memoFor(sheet).set(row, col, undefined);
      }
    },
  });

  /**
   * Per-rule cached statistics for `colorScale`/`duplicate` conditional-format
   * rules (the range's numeric min/max, or its set of duplicate keys), keyed
   * by the rule object itself and the workbook `revision` at computation
   * time. Recomputed lazily on first use after any value-changing mutation —
   * a style-only or filter-only change bumps `revision` too, so it costs one
   * harmless extra recompute rather than risking a stale stat. Never
   * persisted, like the rules themselves.
   */
  private conditionalFormatStats = new WeakMap<
    CellConditionalFormat,
    { revision: number; stats: ConditionalFormatRuleStats }
  >();

  /**
   * The clock every volatile function (`TODAY`, `NOW`) in this workbook reads,
   * fixed so that all of them agree within one recalculation.
   *
   * It advances at exactly three moments: when the workbook is created or
   * loaded, on any mutation (which invalidates every volatile formula and
   * whatever reads it), and when {@link recalculate} is called explicitly.
   * There is deliberately **no background timer**: an idle workbook never
   * recalculates on its own, so a left-open tab cannot burn CPU or make a
   * document appear to change by itself.
   */
  private clockMs = Date.now();

  constructor(private readonly host: RecalcHost) {}

  /**
   * Drop the derived values a mutation may have changed. A mutation is a
   * recalculation event, so volatile functions advance here too.
   *
   * With `change` — one cell's input was replaced, nothing else — only what
   * can read that cell is dropped, on the next evaluation ({@link settle}).
   * Without it everything is dropped. Either way the spill maps and results
   * are rebuilt lazily, so a burst of edits costs one rebuild rather than one
   * per edit.
   */
  invalidate(change?: CellChange): void {
    if (change && this.changes.length < MAX_TRACKED_CHANGES) {
      this.changes.push(change);
      this.changedAt = Date.now();
      this.ready = false;
    } else {
      this.recalculate();
    }
  }

  /**
   * Rows were hidden or shown, by a filter or by hand: drop what the formulas
   * that count the rows on screen can change. The clock stays where it is.
   */
  shownRowsChanged(): void {
    this.rowsChanged = true;
    this.ready = false;
  }

  /**
   * Recompute everything, advancing the clock the volatile functions read.
   * No timer exists, so this (and {@link invalidate}) is the only way a
   * `TODAY()` in an untouched workbook changes.
   */
  recalculate(): void {
    this.dropAll(Date.now());
  }

  /** Drop every derived value and set the clock to `now`. */
  private dropAll(now: number): void {
    this.clockMs = now;
    this.dropResults();
    this.changes = [];
    this.rowsChanged = false;
    this.ready = false;
    this.sawCycle = false;
    this.spillMaps = null;
  }

  /** Drop the formula results, and what was read of cells. */
  private dropResults(): void {
    this.memo = new Map();
    this.evalContexts = new Map();
    this.columns = new Map();
  }

  /** The same for some cells only: the formula results in them, and the ranges read that touch one of them. */
  private forget(cells: readonly CellRect[]): void {
    for (const [sheet, ctx] of this.evalContexts) {
      dropCachedRanges(ctx, (name, top, bottom, left, right) => {
        const target = name === undefined ? sheet : this.host.sheetByName(name);
        return cells.some(
          (rect) =>
            rect.sheet === target &&
            rect.top <= bottom &&
            rect.bottom >= top &&
            rect.left <= right &&
            rect.right >= left,
        );
      });
    }
    for (const rect of cells) {
      const memo = this.memo.get(rect.sheet);
      const stores = this.columns.get(rect.sheet);
      for (let col = rect.left; col <= rect.right; col++) {
        memo?.clearRows(col, rect.top, rect.bottom);
        stores?.[col]?.invalidate(rect.top, rect.bottom);
      }
    }
  }

  /** Apply what was recorded since the last evaluation, and find out what filters hide if a formula asks. */
  private prepare(): void {
    // Finding out evaluates cells itself.
    this.ready = true;
    if (this.changes.length > 0 || this.rowsChanged) {
      this.settle();
    }
    this.ready = true;
    if (learnFilteredRows(this.host)) {
      this.dropAll(this.clockMs);
      this.ready = true;
    }
  }

  /**
   * Apply the cell changes recorded since the last evaluation: drop exactly
   * the results that can read a changed cell, or everything when the
   * workbook is one the narrow rule does not cover.
   *
   * The narrow rule covers a workbook whose every formula result is a pure
   * function of the cells it names: no dynamic array placed or blocked (a
   * spill's reach depends on which cells are empty) — before the change and,
   * checked on the formulas the change reaches, after it ({@link spillsIn});
   * no circular reference seen (see {@link sawCycle}); and no formula outside
   * the run index. Volatile formulas are handled inside it: each one counts
   * as changed on every mutation, which is what "the clock advances on any
   * mutation" means. So does each one that counts the rows on screen when
   * those changed.
   */
  private settle(): void {
    const { changes, rowsChanged } = this;
    this.changes = [];
    this.rowsChanged = false;
    const clock = changes.length > 0 ? this.changedAt : this.clockMs;
    if (!this.spillMaps) {
      // Nothing has been evaluated since everything was last dropped.
      this.dropAll(clock);
      return;
    }
    let narrow = !this.sawCycle;
    const changed: CellRect[] = changes.map(({ sheet, row, col }) => ({
      sheet,
      top: row,
      bottom: row,
      left: col,
      right: col,
    }));
    for (const sheet of this.host.sheets) {
      narrow &&=
        !sheet.formulas.hasStrays && isEmptySpillMap(this.spillMaps.get(sheet.id) ?? EMPTY_SPILL_MAP);
      for (const column of narrow ? sheet.formulas.runs() : []) {
        for (const run of column) {
          if ((run.template.volatile && changes.length > 0) || (run.template.subtotal && rowsChanged)) {
            changed.push({ sheet, top: run.start, bottom: run.end, left: run.col, right: run.col });
          }
        }
      }
    }
    const reached = narrow
      ? formulaCellsReading(
          changed,
          this.host.sheets,
          (name) => this.host.sheetByName(name),
          DEPENDENT_SEARCH_BUDGET,
        )
      : null;
    if (!reached) {
      this.dropAll(clock);
      return;
    }
    const stale = changed.concat(reached);
    this.clockMs = clock;
    for (const ctx of this.evalContexts.values()) {
      ctx.nowMs = this.nowFor();
    }
    this.forget(stale);
    if (this.spillsIn(stale)) {
      this.dropAll(clock);
    }
  }

  /**
   * True when a formula in `stale` now returns an array, so the (empty) spill
   * maps no longer describe the workbook — or when finding that out met a
   * circular reference, after which nothing kept can be trusted either.
   *
   * Only formulas that could return an array at all are evaluated (`IFERROR`
   * and `INDEX` can, so this is what lets a workbook that uses them without
   * ever spilling be followed narrowly), and only the ones the change
   * reached: every other formula reads no changed cell, so it still returns
   * what it returned when the maps were built.
   */
  private spillsIn(stale: readonly CellRect[]): boolean {
    for (const { sheet, top, bottom, left, right } of stale) {
      for (let col = left; col <= right; col++) {
        for (const run of sheet.formulas.runsBetween(col, top, bottom)) {
          const parsed = run.template.parsed;
          if (!run.template.canSpill || !parsed.ok) {
            continue;
          }
          const last = Math.min(run.end, bottom);
          for (let row = Math.max(run.start, top); row <= last; row++) {
            const key = `${sheet.id}|${row},${col}`;
            this.spilling.add(key);
            try {
              const { grid } = evaluateAstArray(parsed.ast, this.contextFor(sheet), row - run.baseRow, {
                row,
                col,
              });
              if (grid || this.sawCycle) {
                return true;
              }
            } finally {
              this.spilling.delete(key);
            }
          }
        }
      }
    }
    return false;
  }

  /** The volatile functions' clock, in the workbook's timezone (see {@link contextFor}). */
  private nowFor(): number {
    return this.clockMs + timeZoneOffsetMs(this.clockMs, this.host.timezone);
  }

  // ----- Evaluation -----

  /**
   * Evaluate a cell on a worksheet. Formula results are memoized until a
   * mutation that can change them; circular references — including ones that
   * travel through another worksheet — resolve to #CYCLE! instead of
   * recursing forever.
   */
  evaluate(sheet: Worksheet, row: number, col: number): FormulaValue {
    if (!this.ready) {
      this.prepare();
    }
    return this.read(sheet, row, col);
  }

  /** {@link evaluate} once the recorded changes are applied (every nested read comes here). */
  private read(sheet: Worksheet, row: number, col: number): FormulaValue {
    if (!sheet.contains(row, col)) {
      // References outside the worksheet behave like empty cells.
      return { type: 'empty' };
    }
    const input = sheet.getValue(row, col);
    if (!isFormula(input)) {
      return input === ''
        ? (this.derivedValue(sheet, row, col) ?? EMPTY_VALUE)
        : typedValue(input, () => sheet.getStyle(row, col)?.numberFormat);
    }
    if (this.building?.beforeFormula(sheet, row, col)) {
      return this.circular();
    }
    // A formula that produced an array reads its result from the spill map,
    // which already holds it: re-evaluating here could disagree with what the
    // derived cells show.
    const spill = this.spillFor(sheet);
    if (!isEmptySpillMap(spill)) {
      const key = cellKey(row, col);
      if (spill.blocked.has(key)) {
        return errorValue('#SPILL!');
      }
      const anchor = spill.anchors.get(key);
      if (anchor) {
        return anchor.grid.cells[0][0];
      }
    }
    const memo = this.memoFor(sheet);
    const cached = memo.get(row, col);
    if (cached !== undefined) {
      return cached === EVALUATING ? this.circular() : cached;
    }
    if (this.spilling.size > 0 && this.spilling.has(`${sheet.id}|${cellKey(row, col)}`)) {
      return this.circular();
    }
    // A filled-down formula shares the parsed form of the run it belongs to,
    // evaluated for this cell's row (see formula-runs.ts).
    const run = sheet.formulas.runAt(row, col);
    const parsed = run ? run.template.parsed : sheet.formulas.stray(row, col, input);
    let result: FormulaValue;
    if (!parsed.ok) {
      result = errorValue(parsed.code);
    } else {
      memo.set(row, col, EVALUATING);
      try {
        const shift = run ? row - run.baseRow : 0;
        result = this.chains.run(sheet, row, col, () =>
          evaluateAst(parsed.ast, this.contextFor(sheet), shift, { row, col }),
        );
      } catch (err) {
        memo.set(row, col, undefined);
        throw err;
      }
    }
    memo.set(row, col, result);
    return result;
  }

  private circular(): FormulaValue {
    this.sawCycle = true;
    return errorValue('#CYCLE!');
  }

  // ----- Results known from elsewhere -----

  /**
   * Take `results` as what the formula cells they cover show, and `spills`
   * as the arrays placed, instead of computing them. {@link computeAssuming}
   * then says what one formula makes of them, which is how an imported
   * file's formulas are checked one by one against the results stored in it.
   * The maps are the engine's from then on; {@link recalculate} ends it.
   */
  assume(
    results: ReadonlyMap<Worksheet, CellMemo<FormulaValue>>,
    spills: ReadonlyMap<string, SpillMap>,
  ): void {
    this.dropAll(Date.now());
    this.memo = new Map(results);
    this.spillMaps = new Map(spills);
  }

  /** One formula computed from the assumed results of all the others, or null for a cell without one that parses. */
  computeAssuming(
    sheet: Worksheet,
    row: number,
    col: number,
  ): { value: FormulaValue; grid: ValueGrid | null } | null {
    const run = sheet.formulas.runAt(row, col);
    if (!run?.template.parsed.ok) {
      return null;
    }
    return evaluateAstArray(run.template.parsed.ast, this.contextFor(sheet), row - run.baseRow, { row, col });
  }

  private memoFor(sheet: Worksheet): CellMemo<FormulaValue> {
    let memo = this.memo.get(sheet);
    if (!memo) {
      memo = new CellMemo();
      this.memo.set(sheet, memo);
    }
    return memo;
  }

  /** The dynamic-array value an empty cell carries, if a spill covers it. */
  private derivedValue(sheet: Worksheet, row: number, col: number): FormulaValue | null {
    if (this.building?.beforeEmpty(sheet, row, col)) {
      return this.circular();
    }
    const spill = this.spillFor(sheet);
    if (spill.derived.size === 0) {
      return null;
    }
    const anchorKey = spill.derived.get(cellKey(row, col));
    if (anchorKey === undefined) {
      return null;
    }
    const anchor = spill.anchors.get(anchorKey);
    return anchor ? anchor.grid.cells[row - anchor.row][col - anchor.col] : null;
  }

  /**
   * The evaluation context for one worksheet: unqualified references resolve
   * against it, and worksheet-qualified references resolve by name through the
   * workbook — sharing this workbook's memo, which is what makes
   * cross-worksheet cycles detectable.
   */
  private contextFor(sheet: Worksheet): EvalContext {
    const existing = this.evalContexts.get(sheet);
    if (existing) {
      return existing;
    }
    const ctx: EvalContext = {
      getCell: (r, c) => this.read(sheet, r, c),
      rowCount: sheet.rowCount,
      columnCount: sheet.columnCount,
      getSheetCell: (name, r, c) => {
        const target = this.host.sheetByName(name);
        return target ? this.read(target, r, c) : errorValue('#REF!');
      },
      getSheetBounds: (name) => {
        const target = this.host.sheetByName(name);
        return target ? { rowCount: target.rowCount, columnCount: target.columnCount } : null;
      },
      // Shifted by the workbook's own timezone offset (0 for UTC) before it
      // ever reaches formula/date.ts, which does pure UTC math on whatever
      // instant it is handed — see that module's "Timezone policy".
      nowMs: this.nowFor(),
      displayLanguage: this.host.displayLanguage,
      sheetIndex: this.host.sheets.indexOf(sheet),
      readColumn: (name, col, top, bottom) => {
        const target = name === undefined ? sheet : this.host.sheetByName(name);
        return target ? this.columnOf(target, col, top, bottom) : null;
      },
      leftOut: (name, area, leaving) => {
        const target = name === undefined ? sheet : this.host.sheetByName(name);
        return target ? leftOutOf(target, area, leaving) : null;
      },
      filledFrom: (name, row, col) => {
        const target = name === undefined ? sheet : this.host.sheetByName(name);
        return target ? this.filledFrom(target, row, col) : null;
      },
      formulaAt: (name, row, col) => {
        const target = name === undefined ? sheet : this.host.sheetByName(name);
        const input = target?.contains(row, col) ? target.getValue(row, col) : '';
        return isFormula(input) ? input : null;
      },
      sheetNames: () => this.host.sheets.map((one) => one.name),
    };
    this.evalContexts.set(sheet, ctx);
    return ctx;
  }

  /** Rows `top..bottom` of one worksheet column as typed arrays (see `column-store.ts`). */
  private columnOf(sheet: Worksheet, col: number, top: number, bottom: number): ColumnData | null {
    if (col >= sheet.columnCount) {
      return null;
    }
    let stores = this.columns.get(sheet);
    if (!stores) {
      stores = [];
      this.columns.set(sheet, stores);
    }
    const store = (stores[col] ??= new ColumnStore(sheet.rowCount));
    return store.view(top, bottom, (row) => this.read(sheet, row, col));
  }

  // ----- Dynamic arrays (spill) -----

  /**
   * The spill map of a worksheet, built on first use after a mutation. While
   * the maps are being built it is what the build has so far.
   */
  private spillFor(sheet: Worksheet): SpillMap {
    if (this.building) {
      return this.building.mapOf(sheet);
    }
    if (!this.spillMaps) {
      this.buildSpillMaps();
    }
    return this.spillMaps?.get(sheet.id) ?? EMPTY_SPILL_MAP;
  }

  /** {@link spillFor} for a caller outside evaluation: recorded changes are applied first. */
  private settledSpillFor(sheet: Worksheet): SpillMap {
    if (!this.ready) {
      this.prepare();
    }
    return this.spillFor(sheet);
  }

  /**
   * Evaluate every array formula in the workbook and place the results (see
   * `spill-rounds.ts`). What was evaluated on the way is kept, unless there
   * is a circular reference: some of it may have seen a formula half worked out.
   */
  private buildSpillMaps(): void {
    const rounds = new SpillRounds({
      sheets: this.host.sheets,
      sheetByName: (name) => this.host.sheetByName(name),
      read: (sheet, row, col) => this.read(sheet, row, col),
      evaluate: (sheet, { template: { parsed }, baseRow, col }, row) => {
        if (!parsed.ok) {
          return null;
        }
        const { value, grid } = this.chains.run(sheet, row, col, () =>
          evaluateAstArray(parsed.ast, this.contextFor(sheet), row - baseRow, { row, col }),
        );
        if (!grid) {
          this.memoFor(sheet).set(row, col, value);
        }
        return grid;
      },
      forget: (cells) => (cells ? this.forget(cells) : this.dropResults()),
    });
    this.building = rounds;
    let done = false;
    try {
      rounds.run();
      done = true;
    } finally {
      this.building = null;
      if (!done || this.sawCycle) {
        this.dropResults();
      }
    }
    this.spillMaps = new Map(this.host.sheets.map((sheet) => [sheet.id, rounds.mapOf(sheet)]));
    for (const { sheet, row, col } of rounds.circularCells()) {
      this.sawCycle = true;
      this.memoFor(sheet).set(row, col, errorValue('#CYCLE!'));
    }
  }

  /** The cells the formula in a cell fills, once it is worked out; null for a cell without one, or one without room. */
  private filledFrom(sheet: Worksheet, row: number, col: number): RefArea | null {
    if (!sheet.contains(row, col) || !isFormula(sheet.getValue(row, col))) {
      return null;
    }
    this.read(sheet, row, col);
    const spill = this.spillFor(sheet);
    const key = cellKey(row, col);
    const { bottom, right } = spill.anchors.get(key) ?? { bottom: row, right: col };
    return spill.blocked.has(key) ? null : { top: row, left: col, bottom, right };
  }

  /** The spill anchor covering a cell, whether the cell is the anchor or derived. */
  spillAnchorAt(sheet: Worksheet, row: number, col: number): SpillAnchor | null {
    const spill = this.settledSpillFor(sheet);
    const key = cellKey(row, col);
    const direct = spill.anchors.get(key);
    if (direct) {
      return direct;
    }
    const anchorKey = spill.derived.get(key);
    return anchorKey === undefined ? null : (spill.anchors.get(anchorKey) ?? null);
  }

  /** True when a cell holds a *derived* dynamic-array value — part of a spill but not its anchor. */
  isSpillDerivedCell(sheet: Worksheet, row: number, col: number): boolean {
    return this.settledSpillFor(sheet).derived.has(cellKey(row, col));
  }

  /** True when the worksheet has any dynamic array at all (placed or blocked). */
  hasSpills(sheet: Worksheet): boolean {
    return !isEmptySpillMap(this.settledSpillFor(sheet));
  }

  // ----- Conditional formatting -----

  /**
   * The background/text color a conditional-formatting rule paints on one
   * cell, from its *computed* value (a formula cell's result, not its source
   * text), or null when no rule applies. Rules are checked from most- to
   * least-recently applied, skipping any rule that covers the cell but whose
   * condition does not actually match it — the first (most recent) actual
   * match wins, mirroring `findValidation`'s "last rule wins" precedence.
   */
  conditionalFormatStyle(sheet: Worksheet, row: number, col: number): ConditionalFormatStyle | null {
    const rules = sheet.conditionalFormats;
    for (let i = rules.length - 1; i >= 0; i--) {
      const cf = rules[i];
      if (row < cf.top || row > cf.bottom || col < cf.left || col > cf.right) {
        continue;
      }
      const style = this.evaluateConditionalFormat(sheet, cf, row, col);
      if (style) {
        return style;
      }
    }
    return null;
  }

  private evaluateConditionalFormat(
    sheet: Worksheet,
    cf: CellConditionalFormat,
    row: number,
    col: number,
  ): ConditionalFormatStyle | null {
    const value = this.evaluate(sheet, row, col);
    const rule = cf.rule;
    if (rule.kind === 'cellValue') {
      return matchesCellValueRule(rule, value) ? rule.style : null;
    }
    if (rule.kind === 'duplicate') {
      const key = duplicateKey(value);
      return key !== null && this.duplicateKeysFor(sheet, cf).has(key) ? rule.style : null;
    }
    if (value.type !== 'number') {
      return null;
    }
    const range = this.colorScaleRangeFor(sheet, cf);
    return range ? { backgroundColor: colorScaleColor(rule, value.value, range) } : null;
  }

  /** The set of duplicate keys within a `duplicate` rule's range, cached per {@link conditionalFormatStats}. */
  private duplicateKeysFor(sheet: Worksheet, cf: CellConditionalFormat): Set<string> {
    const revision = this.host.revisionCounter;
    const cached = this.conditionalFormatStats.get(cf);
    if (cached && cached.revision === revision && cached.stats.kind === 'duplicate') {
      return cached.stats.keys;
    }
    const keys: Array<string | null> = [];
    for (let r = cf.top; r <= cf.bottom; r++) {
      for (let c = cf.left; c <= cf.right; c++) {
        keys.push(duplicateKey(this.evaluate(sheet, r, c)));
      }
    }
    const stats: ConditionalFormatRuleStats = { kind: 'duplicate', keys: findDuplicateKeys(keys) };
    this.conditionalFormatStats.set(cf, { revision, stats });
    return stats.keys;
  }

  /** The [min, max] of the numbers within a `colorScale` rule's range, cached per {@link conditionalFormatStats}. */
  private colorScaleRangeFor(
    sheet: Worksheet,
    cf: CellConditionalFormat,
  ): { min: number; max: number } | null {
    const revision = this.host.revisionCounter;
    const cached = this.conditionalFormatStats.get(cf);
    if (cached && cached.revision === revision && cached.stats.kind === 'colorScale') {
      return cached.stats;
    }
    const values: number[] = [];
    for (let r = cf.top; r <= cf.bottom; r++) {
      for (let c = cf.left; c <= cf.right; c++) {
        const value = this.evaluate(sheet, r, c);
        if (value.type === 'number') {
          values.push(value.value);
        }
      }
    }
    const range = colorScaleRange(values);
    if (!range) {
      return null;
    }
    const stats: ConditionalFormatRuleStats = { kind: 'colorScale', ...range };
    this.conditionalFormatStats.set(cf, { revision, stats });
    return range;
  }
}
