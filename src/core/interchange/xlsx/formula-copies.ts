// SPDX-License-Identifier: MIT
/**
 * The formulas of a worksheet as the file stores them, each worked out once.
 *
 * The worksheet knows which of its formulas are one formula filled down
 * (`formula-runs.ts`). The first of such a run is turned into the format's
 * spelling, and so is the second, which has to come out as the first one's
 * written for its own row; the others are then that with other row numbers.
 */
import { compileTemplate, type FormulaTemplate, templateSource } from '../../formula/template';
import type { FormulaRun } from '../../workbook/formula-runs';
import type { Worksheet } from '../../workbook/worksheet';
import { LAST_ROW } from './area';
import { type FileNames, MAX_STORED_LENGTH, storedFormula } from './write/formula';

/** A stored formula that is written the same in several rows, but for the row numbers that move with it. */
export interface FormulaCopies {
  /** The row it is written for. */
  readonly row: number;
  /** The formula, with a `=` the file leaves out. */
  readonly template: FormulaTemplate;
}

/** The text of one cell's formula, or the formula it is a copy of. */
export type StoredFormula = string | FormulaCopies;

/** The text of `formula` in `row`. */
export function formulaAt(formula: StoredFormula, row: number): string {
  return typeof formula === 'string' ? formula : templateSource(formula.template, row - formula.row).slice(1);
}

/** What is known of the run last met in a column. */
interface KnownRun {
  run: FormulaRun;
  /** The first of its formulas asked for, and its row. */
  first: string | null;
  row: number;
  /** Null until the second is asked for, or when it is no copy of the first. */
  copies: FormulaCopies | null;
  settled: boolean;
}

/** The last row number a formula can reach, by what it adds to the text at most. */
const MAX_ROW_DIGITS = String(LAST_ROW + 1).length;

export class StoredFormulas {
  /** By column. */
  private readonly known: KnownRun[] = [];

  constructor(
    private readonly sheet: Worksheet,
    private readonly names: FileNames,
    /** Whether `HYPERLINK` may be written (see {@link storedFormula}). */
    private readonly mayLink = false,
  ) {}

  private stored(input: string): string | null {
    return storedFormula(input, this.names, { mayLink: this.mayLink });
  }

  /** The formula `input` of the cell at `row`, `col`, or null when the format cannot hold it. */
  at(row: number, col: number, input: string): StoredFormula | null {
    const run = this.sheet.formulas.runAt(row, col);
    if (!run || run.start === run.end) {
      return this.stored(input);
    }
    const known = this.known[col];
    if (known?.run !== run) {
      const first = this.stored(input);
      this.known[col] = { run, first, row, copies: null, settled: first === null };
      return first;
    }
    if (known.copies && row >= known.row && reaches(known.copies, row)) {
      return known.copies;
    }
    const own = this.stored(input);
    if (!known.settled) {
      known.settled = true;
      known.copies = own === null ? null : copiesOf(known, row, own);
    }
    return own;
  }
}

/** The formula of a run as copies of its first, when `own`, further down at `row`, is one. */
function copiesOf({ first, row: start }: KnownRun, row: number, own: string): FormulaCopies | null {
  const copies = { row: start, template: compileTemplate(`=${first}`) };
  const { parsed, slotRows, names } = copies.template;
  const longest = first!.length + slotRows.length * MAX_ROW_DIGITS;
  // A formula with names, or functions stored with a prefix, is written out in every cell.
  return parsed.ok && !names && row > start && longest <= MAX_STORED_LENGTH && formulaAt(copies, row) === own
    ? copies
    : null;
}

/** Whether every row number of the formula is still one of the format's in `row`. */
function reaches({ row: start, template }: FormulaCopies, row: number): boolean {
  return template.slotRows.every((slot) => slot + row - start <= LAST_ROW + 1);
}
