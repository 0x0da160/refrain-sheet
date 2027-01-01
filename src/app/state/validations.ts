// SPDX-License-Identifier: MIT
/**
 * The active worksheet's data-validation rules (Data > Check Values > Data
 * Validation…), and what they say of the values that are entered. An `.rsf`
 * worksheet keeps the rules in the file (`Worksheet.validations`), so applying
 * or clearing one is an undoable history entry.
 */
import { activeSheetOf, isWorkbook } from '../../core/editor-document';
import { cellLabel, isFormula } from '../../core/formula';
import type { PrintArea } from '../../core/print-layout';
import type { RsfDocument } from '../../core/rsf/document';
import type { CellChange, Operation } from '../../core/workbook/history';
import { areasOf } from '../../core/workbook/rules/area';
import {
  type CellValidation,
  findValidation,
  replacesValidation,
  type ValidationProblem,
  validationsOutside,
} from '../../core/workbook/validation/rule';
import type { Worksheet } from '../../core/workbook/worksheet';
import { t } from '../i18n';
import type { AppState } from './index';
import type { Tab } from './types';

/** Replace the active worksheet's rules with `next` as one undoable entry; false when nothing changed. */
function replaceValidations(
  state: AppState,
  tab: Tab,
  next: (rules: readonly CellValidation[]) => readonly CellValidation[],
  label: string,
): boolean {
  const sheet = activeSheetOf(tab.doc);
  if (!sheet) {
    return false;
  }
  const { id: sheetId, validations: before } = sheet;
  return state.pushEntry(tab, {
    label,
    sheetId,
    ops: [{ type: 'validations', before, after: next(before), sheetId }],
  });
}

/**
 * Apply a rule: in place of `instead`, or of the one for the same range (for
 * a column rule, the same columns) when that is left out. It alone counts for
 * its cells then, so the other rules leave them out.
 */
export const setValidation = (
  state: AppState,
  tab: Tab,
  validation: CellValidation,
  instead?: CellValidation,
): boolean =>
  replaceValidations(
    state,
    tab,
    (rules) => {
      const others = instead
        ? rules.filter((own) => own !== instead)
        : rules.filter((own) => !replacesValidation(validation, own));
      return [
        ...areasOf(validation).reduce<readonly CellValidation[]>(validationsOutside, others),
        validation,
      ];
    },
    'history.setValidation',
  );

/** Take the rules away from the cells of `areas`. */
export const clearValidation = (state: AppState, tab: Tab, areas: readonly PrintArea[]): boolean =>
  replaceValidations(
    state,
    tab,
    (rules) => areas.reduce<readonly CellValidation[]>(validationsOutside, rules),
    'history.clearValidation',
  );

// ----- What is entered -----

/** A change that leaves a cell with a value its rule does not allow. */
export interface BrokenRule {
  sheet: Worksheet;
  row: number;
  col: number;
  own: CellValidation;
  problem: ValidationProblem;
}

const isStructural = ({ type }: Operation): boolean =>
  type === 'rows' || type === 'cols' || type === 'sheets';

/** The changes of values in `ops` that are not a formula following cells that moved, on the worksheets with rules. */
function* enteredCells(
  doc: RsfDocument,
  ops: readonly Operation[],
): Iterable<{ sheet: Worksheet; changes: readonly CellChange[] }> {
  const moves = ops.some(isStructural);
  // Later insertions and deletions would have moved the cells of an earlier change.
  const from = moves ? ops.reduce((last, op, i) => (isStructural(op) ? i + 1 : last), 0) : 0;
  for (const op of ops.slice(from)) {
    if (op.type !== 'cells') {
      continue;
    }
    const sheet = op.sheetId === undefined ? doc.activeSheet : doc.sheetById(op.sheetId);
    if (sheet && sheet.validations.length > 0) {
      const changes = moves
        ? op.changes.filter(({ before, after }) => !isFormula(before ?? '') || !isFormula(after ?? ''))
        : op.changes;
      yield { sheet, changes };
    }
  }
}

/**
 * The first change of `ops`, which are made already, that is refused by the
 * rule for its cell, or else the first one whose rule has something to say.
 */
export function brokenRule(tab: Tab, ops: readonly Operation[]): BrokenRule | null {
  const { doc } = tab;
  if (!isWorkbook(doc)) {
    return null;
  }
  let first: BrokenRule | null = null;
  for (const { sheet, changes } of enteredCells(doc, ops)) {
    for (const { row, col } of changes) {
      const own = findValidation(sheet.validations, row, col);
      const problem = own && own.reaction !== 'none' ? doc.validationProblem(sheet, own, row, col) : null;
      if (own && problem) {
        const broken = { sheet, row, col, own, problem };
        if (own.reaction === undefined) {
          return broken;
        }
        first ??= broken;
      }
    }
  }
  return first;
}

/** Say what a rule does not allow, in the words of the rule when it has some. */
export function announceBroken(state: AppState, { row, col, own, problem }: BrokenRule): void {
  const cell = cellLabel(row, col);
  const { title, text } = own.error ?? {};
  const words = [title, text].filter((part) => part).join(t('notify.messageJoin'));
  const reason = words || t(`validation.problem.${problem}`);
  const isKept = own.reaction !== undefined;
  state.announce?.(
    t(isKept ? 'notify.valueQuestioned' : 'notify.invalidValue', { cell, reason }),
    own.reaction === 'information' ? 'info' : 'warn',
  );
}
