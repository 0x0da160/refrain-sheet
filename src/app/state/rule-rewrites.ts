// SPDX-License-Identifier: MIT
/** The formulas of the rules of worksheets, conditional formats and data validation, when places or names change. */
import { formatPlaces } from '../../core/workbook/conditional/rule';
import type { Operation } from '../../core/workbook/history';
import { validationPlaces } from '../../core/workbook/validation/rule';
import type { RsfDocument } from '../../core/rsf/document';

/**
 * What `rewrite` makes of the formulas in the rules of `sheets` where a
 * change of places or names reaches them: the same it makes of a formula on
 * the worksheet `home`.
 */
export const ruleRewrites = (
  sheets: RsfDocument['sheets'],
  rewrite: (formula: string, home: string) => string,
): Operation[] =>
  sheets.flatMap(({ id: sheetId, name, conditionalFormats, validations }): Operation[] => {
    const own = (formula: string): string => rewrite(formula, name);
    const formats = formatPlaces.withFormulas(conditionalFormats, own);
    const rules = validationPlaces.withFormulas(validations, own);
    return [
      ...(formats === conditionalFormats
        ? []
        : [{ type: 'conditionalFormats' as const, before: conditionalFormats, after: formats, sheetId }]),
      ...(rules === validations
        ? []
        : [{ type: 'validations' as const, before: validations, after: rules, sheetId }]),
    ];
  });
