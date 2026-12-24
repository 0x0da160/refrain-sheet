// SPDX-License-Identifier: MIT
/**
 * Long chains of formulas, each reading the one before it.
 *
 * A formula is evaluated when another reads it, which is a call within a
 * call: a balance carried down some thousand rows, asked for at its last row,
 * would need more of the call stack than there is. So a formula that would
 * be nested too deeply is not evaluated there. {@link TooDeep} goes back up to
 * a formula nearer the start, which has that one evaluated first, and is
 * then evaluated again itself. What was finished on the way is kept, so a
 * chain costs about twice what it would in the right order.
 */
import { EvaluationStopped } from '../formula/eval-context';
import type { Worksheet } from './worksheet';

/** How many formulas may be nested, before one is left for later. */
const FIRST_LIMIT = 64;

/** The same where one formula reads the ends of many chains (see {@link RAISE_AFTER}). */
const LAST_LIMIT = 256;

/** Every so many levels, a formula takes care of what is too deep below it. */
const LEVELS = 8;

/**
 * How often a formula is evaluated again before the limit goes up a step. A
 * sum of a long range whose cells are the ends of chains would start over
 * for each; with more room below it, the chains are taken care of there.
 */
const RAISE_AFTER = 16;

/** Thrown for a formula that would be nested too deeply. */
class TooDeep extends EvaluationStopped {
  /** Whether it is marked as being evaluated, while one it reads is evaluated first. */
  held = false;

  constructor(
    readonly sheet: Worksheet,
    readonly row: number,
    readonly col: number,
  ) {
    super('A formula is nested too deeply');
  }
}

/** What this needs from the recalculation engine. */
export interface FormulaReader {
  /** Evaluate a formula cell that has not been. */
  read(sheet: Worksheet, row: number, col: number): unknown;
  /** Take a formula cell for one that is being evaluated, so that reading it is a circular reference, or no longer. */
  hold(sheet: Worksheet, row: number, col: number): void;
  release(sheet: Worksheet, row: number, col: number): void;
}

export class DeepChains {
  private depth = 0;
  private limit = FIRST_LIMIT;

  constructor(private readonly reader: FormulaReader) {}

  /** What `evaluate` gives, which evaluates the formula of a cell. */
  run<T>(sheet: Worksheet, row: number, col: number, evaluate: () => T): T {
    if (this.depth >= this.limit) {
      throw new TooDeep(sheet, row, col);
    }
    const { depth, limit } = this;
    this.depth += 1;
    try {
      return depth % LEVELS === 0 ? this.withoutLimit(evaluate) : evaluate();
    } finally {
      this.depth = depth;
      this.limit = limit;
    }
  }

  private withoutLimit<T>(evaluate: () => T): T {
    /** The formulas to evaluate first, each because the one before it reads it. */
    const first: TooDeep[] = [];
    try {
      for (let stops = 0; ;) {
        const next = first[first.length - 1];
        try {
          if (!next) {
            return evaluate();
          }
          this.release(next);
          this.reader.read(next.sheet, next.row, next.col);
          first.pop();
        } catch (error) {
          if (!(error instanceof TooDeep)) {
            throw error;
          }
          if (next) {
            this.reader.hold(next.sheet, next.row, next.col);
            next.held = true;
          }
          first.push(error);
          stops += 1;
          if (stops % RAISE_AFTER === 0) {
            this.limit = Math.min(this.limit + FIRST_LIMIT, LAST_LIMIT);
          }
        }
      }
    } finally {
      for (const each of first.reverse()) {
        this.release(each);
      }
    }
  }

  private release(cell: TooDeep): void {
    if (cell.held) {
      this.reader.release(cell.sheet, cell.row, cell.col);
      cell.held = false;
    }
  }
}
