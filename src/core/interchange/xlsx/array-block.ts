// SPDX-License-Identifier: MIT
/** Which formulas an `.xlsx` file has to mark as array formulas, and the cells they fill. */
import type { AstNode } from '../../formula';
import { spreads } from '../../formula/spill';
import type { RsfDocument } from '../../workbook/rsf-document';
import type { Worksheet } from '../../workbook/worksheet';
import type { Area } from './area';

/** Functions whose result is an array even when it fills one cell. */
const GIVE_ARRAYS = new Set(
  (
    'CHOOSECOLS CHOOSEROWS DROP FILTER FREQUENCY HSTACK SEQUENCE SORT SORTBY TAKE TEXTSPLIT TOCOL TOROW ' +
    'TRANSPOSE UNIQUE VSTACK XLOOKUP'
  ).split(' '),
);

/** The range the result of the array formula at `row`, `col` fills, or undefined for any other formula. */
export function arrayBlock(doc: RsfDocument, sheet: Worksheet, row: number, col: number): Area | undefined {
  const template = sheet.formulas.runAt(row, col)?.template;
  if (!template?.canSpill || !template.parsed.ok) {
    return undefined;
  }
  const spill = doc.spillAnchorAt(sheet.id, row, col);
  if (spill?.row === row && spill.col === col) {
    return { top: row, left: col, bottom: spill.bottom, right: spill.right };
  }
  return computesArrays(template.parsed.ast, false)
    ? { top: row, left: col, bottom: row, right: col }
    : undefined;
}

/**
 * Whether part of a formula is an array, or is worked out once per cell of a
 * range. In a formula not marked for it the format means the one cell of the
 * range beside the formula, but for the arguments of `SUMPRODUCT`: `whole`.
 */
function computesArrays(ast: AstNode, whole: boolean): boolean {
  switch (ast.kind) {
    case 'call': {
      const name = ast.name.toUpperCase();
      // The cells CHOOSE names are its result as they are.
      if (GIVE_ARRAYS.has(name) || (!whole && name !== 'CHOOSE' && spreads(ast))) {
        return true;
      }
      return ast.args.some((arg) => computesArrays(arg, whole || name === 'SUMPRODUCT'));
    }
    case 'unary':
      return computesArrays(ast.operand, whole);
    case 'binary':
      return (!whole && spreads(ast)) || computesArrays(ast.left, whole) || computesArrays(ast.right, whole);
    default:
      return false;
  }
}
