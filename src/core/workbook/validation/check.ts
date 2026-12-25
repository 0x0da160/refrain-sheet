// SPDX-License-Identifier: MIT
/** Whether a data-validation rule, which can come from an untrusted file, is one the app can go by. */
import { isFormula } from '../../formula';
import { hasValidAreas } from '../rules/area';
import { isNumberOrFormula, isOperand, takesTwo } from '../rules/operand';
import {
  type CellValidation,
  MAX_MESSAGE_TEXT,
  MAX_MESSAGE_TITLE,
  MAX_VALIDATION_LIST_VALUES,
  MAX_VALIDATION_VALUE_LENGTH,
  type Message,
  type ValidationRule,
} from './rule';

function isRule(rule: ValidationRule): boolean {
  switch (rule.kind) {
    case 'any':
      return true;
    case 'list':
      return (
        rule.values.length > 0 &&
        rule.values.length <= MAX_VALIDATION_LIST_VALUES &&
        rule.values.every((value) => value !== '' && value.length <= MAX_VALIDATION_VALUE_LENGTH)
      );
    case 'source':
    case 'formula':
      return isOperand(rule.formula) && isFormula(rule.formula);
    default: {
      const { kind, operator, value1, value2 } = rule;
      if (operator === undefined) {
        // Every text has a length.
        return kind !== 'textLength' && value1 === undefined && value2 === undefined;
      }
      return (
        isNumberOrFormula(value1) && (takesTwo(operator) ? isNumberOrFormula(value2) : value2 === undefined)
      );
    }
  }
}

const isMessage = (message: Message | undefined): boolean =>
  message === undefined ||
  ((message.title ?? '').length <= MAX_MESSAGE_TITLE && (message.text ?? '').length <= MAX_MESSAGE_TEXT);

/**
 * Structural validation of a (possibly untrusted) rule against the size of
 * its worksheet and the documented bounds: the rule when all of it is fine,
 * otherwise null.
 */
export const validateValidation = (
  candidate: CellValidation,
  rowCount: number,
  columnCount: number,
): CellValidation | null =>
  hasValidAreas(candidate, rowCount, columnCount) &&
  isRule(candidate.rule) &&
  isMessage(candidate.error) &&
  isMessage(candidate.prompt)
    ? candidate
    : null;
