// SPDX-License-Identifier: MIT
/**
 * Data > Check Values > Check Cells…: every formula that ends in an error and
 * every cell that breaks its data-validation rule, on one worksheet or across
 * the workbook.
 * Typing is already checked as it is entered; this finds what got in some
 * other way (a file saved before the rule, a rule applied over existing
 * values, a blank in a required column, a formula whose result changed). It
 * only reports: nothing is changed or converted.
 *
 * Work is bounded: a rule is checked only down to the last row that holds
 * anything (blank rows below the data are not "missing"), and the scan
 * stops once `limit` problems are found.
 */
import type { FormulaValue } from '../../formula/value';
import { asPart, runAtOnce, type PacedWork } from '../../paced-work';
import type { Worksheet } from '../worksheet';
import { type CellValidation, findValidation, type ValidationProblem } from './rule';

/** What is wrong with a cell: how it breaks its rule, or that its formula ends in an error. */
type CellProblem = ValidationProblem | 'formulaError';

/** One cell with something wrong. */
interface ValidationIssue {
  sheetId: string;
  sheetName: string;
  row: number;
  col: number;
  /** The cell's text as it is displayed. */
  value: string;
  problem: CellProblem;
}

/** The most problems one check lists. */
export const MAX_VALIDATION_ISSUES = 1000;

/** Cells looked at between two pauses. */
const PAUSE_CELLS = 2048;

/** What a check found; `truncated` when it stopped at the limit. */
interface ValidationCheck {
  issues: ValidationIssue[];
  truncated: boolean;
}

/** What a check asks of the workbook. */
interface CheckedWorkbook {
  evaluateInSheet(sheet: Worksheet, row: number, col: number): FormulaValue;
  validationProblem(
    sheet: Worksheet,
    own: CellValidation,
    row: number,
    col: number,
  ): ValidationProblem | null;
  getSheetDisplayValue(sheetId: string, row: number, col: number): string;
}

/** Check each of `sheets` in turn, in order, sharing one limit. */
export function* findCellProblems(
  doc: CheckedWorkbook,
  sheets: readonly Worksheet[],
  limit: number = MAX_VALIDATION_ISSUES,
): PacedWork<ValidationCheck> {
  const issues: ValidationIssue[] = [];
  for (const [i, sheet] of sheets.entries()) {
    const room = limit - issues.length;
    const found = yield* asPart(problemsOn(doc, sheet, room + 1), i / sheets.length, (i + 1) / sheets.length);
    for (const at of found.slice(0, room)) {
      const value = doc.getSheetDisplayValue(sheet.id, at.row, at.col);
      issues.push({ sheetId: sheet.id, sheetName: sheet.name, ...at, value });
    }
    if (found.length > room) {
      return { issues, truncated: true };
    }
  }
  return { issues, truncated: false };
}

/** {@link findCellProblems}, all of it now. */
export const checkValidations = (
  doc: CheckedWorkbook,
  sheets: readonly Worksheet[],
  limit?: number,
): ValidationCheck => runAtOnce(findCellProblems(doc, sheets, limit));

interface Place {
  row: number;
  col: number;
  problem: CellProblem;
}

/** The first `limit` cells of `sheet` with something wrong, in reading order. */
function* problemsOn(doc: CheckedWorkbook, sheet: Worksheet, limit: number): PacedWork<Place[]> {
  if (sheet.kind !== 'grid') {
    return [];
  }
  const isError = (row: number, col: number): boolean =>
    sheet.isFormulaCell(row, col) && doc.evaluateInSheet(sheet, row, col).type === 'error';
  const errors: Place[] = [];
  const formulas = sheet.countFormulaCells() > 0 ? sheet.listFormulaCells() : [];
  for (const [i, { row, col }] of formulas.entries()) {
    if (i % PAUSE_CELLS === PAUSE_CELLS - 1) {
      yield i / formulas.length / 2;
    }
    if (isError(row, col) && errors.push({ row, col, problem: 'formulaError' }) === limit) {
      break;
    }
  }
  const broken: Place[] = [];
  let seen = 0;
  for (const { row, col, own } of ruledCells(sheet)) {
    if (++seen % PAUSE_CELLS === 0) {
      yield 0.5;
    }
    const problem = doc.validationProblem(sheet, own, row, col);
    // An error breaks most rules too, and is what there is to put right.
    if (problem && !isError(row, col) && broken.push({ row, col, problem }) === limit) {
      break;
    }
  }
  return [...errors, ...broken].sort((a, b) => a.row - b.row || a.col - b.col).slice(0, limit);
}

/** The cells of `sheet` that have a rule, each with the one that counts for it, in reading order. */
function* ruledCells(sheet: Worksheet): Iterable<{ row: number; col: number; own: CellValidation }> {
  const rules = sheet.validations;
  const last = Math.min(sheet.usedExtent().rows - 1, Math.max(...rules.map(({ bottom }) => bottom)));
  for (let row = Math.min(...rules.map(({ top }) => top)); row <= last; row++) {
    const here = rules.filter(({ top, bottom }) => top <= row && row <= bottom);
    const right = Math.max(...here.map((own) => own.right));
    for (let col = Math.min(...here.map(({ left }) => left)); col <= right; col++) {
      const own = findValidation(here, row, col);
      if (own) {
        yield { row, col, own };
      }
    }
  }
}
