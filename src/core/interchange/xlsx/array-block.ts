// SPDX-License-Identifier: MIT
/** Which formulas an `.xlsx` file has to mark as array formulas, and the cells they fill. */
import type { RsfDocument } from '../../workbook/rsf-document';
import type { Worksheet } from '../../workbook/worksheet';
import type { Area } from './area';

/** Functions whose result is an array even when it fills one cell. */
const GIVES_ARRAY = /\b(?:FILTER|SEQUENCE|SORT|SORTBY|TEXTSPLIT|UNIQUE|XLOOKUP)\(/i;

/** The range the result of the array formula at `row`, `col` fills, or undefined for any other formula. */
export function arrayBlock(
  doc: RsfDocument,
  sheet: Worksheet,
  row: number,
  col: number,
  formula: () => string,
): Area | undefined {
  if (!sheet.formulas.runAt(row, col)?.template.canSpill) {
    return undefined;
  }
  const spill = doc.spillAnchorAt(sheet.id, row, col);
  if (spill?.row === row && spill.col === col) {
    return { top: row, left: col, bottom: spill.bottom, right: spill.right };
  }
  return GIVES_ARRAY.test(formula()) ? { top: row, left: col, bottom: row, right: col } : undefined;
}
