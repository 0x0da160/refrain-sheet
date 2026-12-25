// SPDX-License-Identifier: MIT
/**
 * Data > Check Data…: every cell that breaks its data-validation rule, on
 * one worksheet or across the workbook. Typing is already checked as it is
 * entered; this finds what got in some other way (a file saved before the
 * rule, a rule applied over existing values, a blank in a required column, a
 * formula whose result changed). It only reports: nothing is changed or
 * converted.
 *
 * Work is bounded: a rule is checked only down to the last row that holds
 * anything (blank rows below the data are not "missing"), and the scan
 * stops once `limit` problems are found.
 */
import type { Worksheet } from '../worksheet';
import { type CellValidation, findValidation, type ValidationProblem } from './rule';

/** One cell that breaks its rule. */
interface ValidationIssue {
  sheetId: string;
  sheetName: string;
  row: number;
  col: number;
  /** The cell's text as it is displayed. */
  value: string;
  problem: ValidationProblem;
}

/** The most problems one check lists. */
export const MAX_VALIDATION_ISSUES = 1000;

/** What a check found; `truncated` when it stopped at the limit. */
interface ValidationCheck {
  issues: ValidationIssue[];
  truncated: boolean;
}

/** What a check asks of the workbook. */
interface CheckedWorkbook {
  validationProblem(
    sheet: Worksheet,
    own: CellValidation,
    row: number,
    col: number,
  ): ValidationProblem | null;
  getSheetDisplayValue(sheetId: string, row: number, col: number): string;
}

/** Check each of `sheets` in turn, in order, sharing one limit. */
export function checkValidations(
  doc: CheckedWorkbook,
  sheets: readonly Worksheet[],
  limit: number = MAX_VALIDATION_ISSUES,
): ValidationCheck {
  const issues: ValidationIssue[] = [];
  for (const sheet of sheets) {
    for (const { row, col, problem } of problemsOn(doc, sheet)) {
      if (issues.length >= limit) {
        return { issues, truncated: true };
      }
      const value = doc.getSheetDisplayValue(sheet.id, row, col);
      issues.push({ sheetId: sheet.id, sheetName: sheet.name, row, col, value, problem });
    }
  }
  return { issues, truncated: false };
}

/** The cells of `sheet` that break the rule that counts for them, in reading order. */
function* problemsOn(
  doc: CheckedWorkbook,
  sheet: Worksheet,
): Iterable<Pick<ValidationIssue, 'row' | 'col' | 'problem'>> {
  const rules = sheet.kind === 'grid' ? sheet.validations : [];
  const last = Math.min(sheet.usedExtent().rows - 1, Math.max(...rules.map(({ bottom }) => bottom)));
  for (let row = Math.min(...rules.map(({ top }) => top)); row <= last; row++) {
    const here = rules.filter(({ top, bottom }) => top <= row && row <= bottom);
    const right = Math.max(...here.map((own) => own.right));
    for (let col = Math.min(...here.map(({ left }) => left)); col <= right; col++) {
      const own = findValidation(here, row, col);
      const problem = own && doc.validationProblem(sheet, own, row, col);
      if (problem) {
        yield { row, col, problem };
      }
    }
  }
}
