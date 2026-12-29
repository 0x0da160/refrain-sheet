// SPDX-License-Identifier: MIT
/**
 * Does the app compute what the file says? Every formula of an imported
 * workbook is computed once from the results the file stores for the cells
 * it reads, and its own result compared with the stored one. A formula whose
 * result differs is replaced by the stored value, so opening a file never
 * silently changes a number in it; every other formula stays live.
 *
 * Checking each formula against the stored inputs, rather than recalculating
 * everything, blames only the formula that differs and not all that depend
 * on it.
 */
import { makeGrid } from '../../formula/value';
import type { FormulaValue, ValueGrid } from '../../formula/value';
import { cellKey, EMPTY_SPILL_MAP, type SpillAnchor, type SpillMap } from '../../formula/spill';
import { yieldToBrowser } from '../../scheduler';
import type { FormulaRun } from '../../workbook/formula-runs';
import type { RsfDocument } from '../../rsf/document';
import type { Worksheet } from '../../workbook/worksheet';
import { inputOf } from './cell-input';
import { FIRST_DAY } from './days-1904';
import type { LossLog } from './losses';
import type { ArrayBlock, SheetBuilder } from './sheet/build';
import { asSingle } from './single';

export interface CheckedSheet {
  sheet: Worksheet;
  builder: SheetBuilder;
}

export interface CheckOptions {
  /** The stored results may be out of date: only a formula that comes to an error here takes its stored value. */
  stale: boolean;
  /** With `stale`: a stored `0` is a result like any other, and not what stands for none. */
  zeros: boolean;
  /** Days count from 1904 in the file, and from 1900 here, which a formula that shows a day as a number tells. */
  date1904: boolean;
  /** The file computes circular references step by step, which the app does not. */
  iterative: boolean;
  losses: LossLog;
  /** Time to spend comparing (ms); formulas left when it runs out are kept and counted. */
  budgetMs?: number;
}

/** Long enough for hundreds of thousands of ordinary formulas. */
const DEFAULT_BUDGET_MS = 6000;
/** Work done before the browser gets a turn (ms). */
const SLICE_MS = 12;

const now = (): number => performance.now();

/** Compare every formula of `sheets`, and store the file's value in place of those that differ. */
export async function checkResults(
  doc: RsfDocument,
  sheets: readonly CheckedSheet[],
  options: CheckOptions,
): Promise<void> {
  const check = new ResultCheck(doc, sheets, options);
  await check.run();
}

class ResultCheck {
  private readonly deadline: number;
  private sliceStart = now();
  /** Cells to replace, by worksheet. */
  private readonly wrong = new Map<Worksheet, Array<[number, number]>>();
  /** Formulas that would fill several cells here and one in the file. */
  private readonly several = new Map<Worksheet, Array<[number, number]>>();
  private readonly blocks = new Map<Worksheet, Map<string, ArrayBlock>>();

  constructor(
    private readonly doc: RsfDocument,
    private readonly sheets: readonly CheckedSheet[],
    private readonly options: CheckOptions,
  ) {
    this.deadline = now() + (options.budgetMs ?? DEFAULT_BUDGET_MS);
    for (const { sheet, builder } of sheets) {
      this.blocks.set(sheet, new Map(builder.blocks.map((b) => [cellKey(b.top, b.left), b])));
    }
  }

  async run(): Promise<void> {
    this.replaceUnreadable();
    if (this.options.stale) {
      await this.replaceResults(
        (value, stored) => value.type === 'error' || (this.options.date1904 && isOtherDay(value, stored)),
      );
    } else {
      this.doc.assumeResults(
        new Map(this.sheets.map(({ sheet, builder }) => [sheet, builder.stored])),
        new Map(this.sheets.map(({ sheet, builder }) => [sheet.id, this.storedSpills(sheet, builder)])),
      );
      // A blank the file stores as 0 (`=A1` with A1 blank) can matter to what reads it: look once more with it.
      if (!(await this.compareAll())) {
        await this.compareAll();
      }
      this.takeOne();
      this.replaceWrong();
      this.doc.recalculate();
      await this.checkBlocks();
      if (this.options.iterative) {
        // Circular references the file resolves by iterating; the app shows an error for them.
        await this.replaceResults((value) => value.type === 'error' && value.code === '#CYCLE!');
      }
    }
  }

  /**
   * True when the browser has waited long enough for a turn. Asked for each
   * formula: one alone can read millions of cells.
   */
  private get due(): boolean {
    return now() - this.sliceStart > SLICE_MS;
  }

  /** Give the browser a turn; false when the time for checking is up. */
  private async pause(): Promise<boolean> {
    await yieldToBrowser();
    this.sliceStart = now();
    return this.sliceStart <= this.deadline;
  }

  /** The result the file has for a formula, if it is one. */
  private storedAt(builder: SheetBuilder, row: number, col: number): FormulaValue | undefined {
    const stored = builder.stored.get(row, col);
    const isNone =
      this.options.stale && !this.options.zeros && stored?.type === 'number' && stored.value === 0;
    return isNone ? undefined : stored;
  }

  // ----- Formulas the app cannot read -----

  /**
   * Formulas the parser refuses, or with a function the app does not have: the
   * stored value, when there is one. So too with a name that nothing is defined
   * for, unless there is a result to compare its own with: what it needs the
   * name for may never be asked for, and the application which wrote the file
   * may have had nothing for it either.
   */
  private replaceUnreadable(): void {
    for (const { sheet, builder } of this.sheets) {
      for (const [row, col] of builder.unread) {
        if (this.options.zeros) {
          this.options.losses.add('formulaUnsupported', sheet.name, row, col);
          sheet.setCell(row, col, '0');
        } else if (sheet.formulas.runAt(row, col)?.template.parsed.ok) {
          this.options.losses.add('formulaUncomputed', sheet.name, row, col);
        }
      }
      const cells: Array<[number, number]> = [];
      for (const run of sheet.formulas.runs().flat()) {
        const { parsed, unknown } = run.template;
        for (let row = run.start; row <= run.end && (!parsed.ok || unknown); row++) {
          const stored = parsed.ok ? this.storedAt(builder, row, run.col) : undefined;
          const isCompared = stored !== undefined && !this.options.stale;
          const isUnnamed = stored?.type === 'error' && stored.code === '#NAME?';
          if (!isCompared && !isUnnamed) cells.push([row, run.col]);
        }
      }
      for (const [row, col] of cells) {
        const stored = this.storedAt(builder, row, col);
        this.options.losses.add(
          stored === undefined ? 'formulaUncomputed' : 'formulaUnsupported',
          sheet.name,
          row,
          col,
        );
        if (stored !== undefined) {
          this.replace(sheet, builder, row, col);
        }
      }
    }
  }

  // ----- Comparing -----

  /** Compare every formula; false when a stored 0 or empty text turned out to be a blank here. */
  private async compareAll(): Promise<boolean> {
    let settled = true;
    let stopped = false;
    for (const { sheet, builder } of this.sheets) {
      let unchecked = 0;
      const wrong: Array<[number, number]> = [];
      const several: Array<[number, number]> = [];
      for (const run of sheet.formulas.runs().flat()) {
        const { parsed, unknown, volatile } = run.template;
        if (!parsed.ok || (volatile && !unknown)) {
          continue;
        }
        for (let row = run.start; row <= run.end; row++) {
          if (!stopped && this.due) {
            stopped = !(await this.pause());
          }
          if (stopped && unknown) {
            wrong.push([row, run.col]);
            continue;
          }
          if (stopped) {
            unchecked += run.end - row + 1;
            break;
          }
          const outcome = this.compare(sheet, builder, run, row);
          if (outcome === 'different') {
            wrong.push([row, run.col]);
          } else if (outcome === 'several') {
            several.push([row, run.col]);
          } else if (outcome === 'blank') {
            settled = false;
          }
        }
      }
      this.wrong.set(sheet, wrong);
      this.several.set(sheet, several);
      this.options.losses.add('formulaUnchecked', sheet.name, -1, -1, unchecked);
    }
    return settled || stopped;
  }

  private compare(
    sheet: Worksheet,
    builder: SheetBuilder,
    run: FormulaRun,
    row: number,
  ): 'same' | 'different' | 'several' | 'blank' {
    const { col } = run;
    const stored = builder.stored.get(row, col);
    const block = this.blocks.get(sheet)?.get(cellKey(row, col));
    if (stored === undefined) {
      return 'same'; // nothing to compare with
    }
    const result = this.doc.computeAssuming(sheet, row, col);
    if (!result) {
      return 'same';
    }
    if (!block && result.grid) {
      // Kept as the array it is when cells in its way are all that stops it.
      return stored.type === 'error' && stored.code === '#SPILL!' ? 'same' : 'several';
    }
    if (block) {
      return result.grid && sameBlock(block, result.grid, stored) ? 'same' : 'different';
    }
    if (!sameValue(result.value, stored)) {
      // A function that the application which wrote the file did not have is no result to keep.
      return stored.type === 'error' && stored.code === '#NAME?' ? 'same' : 'different';
    }
    if (result.value.type !== stored.type) {
      builder.stored.set(row, col, result.value);
      return 'blank';
    }
    return 'same';
  }

  /** The arrays as the file fills them, so formulas read their cells. */
  private storedSpills(sheet: Worksheet, builder: SheetBuilder): SpillMap {
    if (builder.blocks.length === 0) {
      return EMPTY_SPILL_MAP;
    }
    const anchors = new Map<string, SpillAnchor>();
    const derived = new Map<string, string>();
    for (const block of builder.blocks) {
      const { top, left } = block;
      const key = cellKey(top, left);
      const bottom = Math.min(block.bottom, sheet.rowCount - 1);
      const right = Math.min(block.right, sheet.columnCount - 1);
      const cells: FormulaValue[][] = [];
      for (let r = top; r <= bottom; r++) {
        const line: FormulaValue[] = [];
        for (let c = left; c <= right; c++) {
          line.push((r === top && c === left ? builder.stored : block.stored).get(r, c) ?? { type: 'empty' });
          if (r !== top || c !== left) derived.set(cellKey(r, c), key);
        }
        cells.push(line);
      }
      anchors.set(key, { row: top, col: left, bottom, right, grid: makeGrid(cells) });
    }
    return { anchors, derived, blocked: new Set(), past: new Map() };
  }

  /**
   * A formula that is not marked as an array formula takes one value of the
   * several it comes to, which an `@` says here. Kept so when that is the
   * value the file has for it.
   */
  private takeOne(): void {
    for (const { sheet, builder } of this.sheets) {
      for (const [row, col] of this.several.get(sheet) ?? []) {
        sheet.setCell(row, col, `=${asSingle(sheet.getValue(row, col).slice(1))}`);
        const result = this.doc.computeAssuming(sheet, row, col);
        const stored = builder.stored.get(row, col);
        if (result && (result.grid || !stored || !sameValue(result.value, stored))) {
          this.wrong.get(sheet)!.push([row, col]);
        }
      }
    }
  }

  // ----- Replacing -----

  private replaceWrong(): void {
    for (const { sheet, builder } of this.sheets) {
      for (const [row, col] of this.wrong.get(sheet) ?? []) {
        const isUnread = sheet.formulas.runAt(row, col)?.template.unknown;
        this.options.losses.add(isUnread ? 'formulaUnsupported' : 'formulaDifferent', sheet.name, row, col);
        this.replace(sheet, builder, row, col);
      }
    }
  }

  /** The stored value in place of a formula, and of the whole block when it fills one. */
  private replace(sheet: Worksheet, builder: SheetBuilder, row: number, col: number): void {
    const key = cellKey(row, col);
    const block = this.blocks.get(sheet)?.get(key);
    if (block) {
      for (let r = block.top; r <= Math.min(block.bottom, sheet.rowCount - 1); r++) {
        for (let c = block.left; c <= Math.min(block.right, sheet.columnCount - 1); c++) {
          sheet.setCell(r, c, inputOf(block.stored.get(r, c) ?? { type: 'empty' }));
        }
      }
      this.blocks.get(sheet)!.delete(key);
    }
    sheet.setCell(row, col, inputOf(builder.stored.get(row, col) ?? { type: 'empty' }));
  }

  /**
   * Arrays as the app places them. An array here cannot read another one's
   * cells and only so many are placed, which comparing one formula at a time
   * does not show.
   */
  private async checkBlocks(): Promise<void> {
    let inTime = true;
    let changed = false;
    for (const { sheet, builder } of this.sheets) {
      for (const [, block] of [...(this.blocks.get(sheet) ?? [])]) {
        if (inTime && this.due) {
          inTime = await this.pause();
        }
        const { top, left } = block;
        const stored = builder.stored.get(top, left);
        if (stored === undefined || sheet.formulas.runAt(top, left)?.template.volatile) {
          continue;
        }
        const placed = this.doc.spillAnchorAt(sheet.id, top, left);
        if (!placed || !sameBlock(block, placed.grid, stored)) {
          this.options.losses.add('formulaDifferent', sheet.name, top, left);
          this.replace(sheet, builder, top, left);
          // An array that gives way can make room for the next one; once the time is up, they are only replaced.
          changed ||= !inTime;
          if (inTime) {
            this.doc.recalculate();
          }
        }
      }
    }
    if (changed) {
      this.doc.recalculate();
    }
  }

  /** Recalculate, and store the file's value, unless it is an error, where what the app comes to `isWrong`. */
  private async replaceResults(
    isWrong: (value: FormulaValue, stored: FormulaValue) => boolean,
  ): Promise<void> {
    for (const { sheet, builder } of this.sheets) {
      const cells: Array<[number, number]> = [];
      for (const run of sheet.formulas.runs().flat()) {
        for (let row = run.start; row <= run.end; row++) {
          if (this.due && !(await this.pause())) {
            break;
          }
          const stored = this.storedAt(builder, row, run.col);
          if (
            stored &&
            stored.type !== 'error' &&
            isWrong(this.doc.evaluateInSheet(sheet, row, run.col), stored)
          ) {
            cells.push([row, run.col]);
          }
        }
      }
      for (const [row, col] of cells) {
        this.options.losses.add('formulaDifferent', sheet.name, row, col);
        this.replace(sheet, builder, row, col);
      }
    }
    this.doc.recalculate();
  }
}

/** Whether the app shows as a number the day the file counts from 1904. */
const isOtherDay = (value: FormulaValue, stored: FormulaValue): boolean =>
  value.type === 'number' && stored.type === 'number' && value.value - stored.value === FIRST_DAY;

/** Whether an array has the block's shape and values. */
function sameBlock(block: ArrayBlock, grid: ValueGrid, first: FormulaValue): boolean {
  if (grid.rows !== block.bottom - block.top + 1 || grid.cols !== block.right - block.left + 1) {
    return false;
  }
  return grid.cells.every((line, r) =>
    line.every((value, c) =>
      sameValue(
        value,
        r === 0 && c === 0 ? first : (block.stored.get(block.top + r, block.left + c) ?? { type: 'empty' }),
      ),
    ),
  );
}

/** Rounding differences between two calculations are far smaller than this. */
const TOLERANCE = 1e-9;

/**
 * Whether a computed value is the stored one: numbers up to rounding, and a
 * blank the same as the 0 or empty text a file stores for it.
 */
export function sameValue(computed: FormulaValue, stored: FormulaValue): boolean {
  if (computed.type === 'number' && stored.type === 'number') {
    const [a, b] = [computed.value, stored.value];
    // Beside a 0, what rounding leaves has no size to go by.
    const size = a === 0 || b === 0 ? 1 : Math.max(Math.abs(a), Math.abs(b));
    return a === b || Math.abs(a - b) <= TOLERANCE * size;
  }
  if (computed.type === stored.type) {
    switch (computed.type) {
      case 'error':
        return computed.code === (stored as typeof computed).code;
      case 'empty':
        return true;
      default:
        return computed.value === (stored as typeof computed).value;
    }
  }
  return (
    computed.type === 'empty' &&
    ((stored.type === 'number' && stored.value === 0) || (stored.type === 'string' && stored.value === ''))
  );
}
