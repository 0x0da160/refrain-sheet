// SPDX-License-Identifier: MIT
/** Which formulas an `.xlsx` file has to mark as array formulas, and the cells they fill. */
import type { AstNode } from '../../formula';
import { lookupFunction } from '../../formula/functions';
import { canSpill } from '../../formula/spill';
import type { RsfDocument } from '../../rsf/document';
import type { Worksheet } from '../../workbook/worksheet';
import type { Area } from './area';

/** Functions whose result is an array even when it fills one cell. */
const GIVE_ARRAYS = new Set(
  (
    'BYCOL BYROW CHOOSECOLS CHOOSEROWS DROP EXPAND FILTER FREQUENCY GROUPBY GROWTH HSTACK LINEST LOGEST MAKEARRAY MAP ' +
    'MINVERSE MMULT MODE.MULT MUNIT PIVOTBY RANDARRAY REDUCE REGEXEXTRACT SCAN SEQUENCE SORT SORTBY TAKE TEXTSPLIT TOCOL ' +
    'TOROW TRANSPOSE TREND TRIMRANGE UNIQUE VSTACK WRAPCOLS WRAPROWS XLOOKUP'
  ).split(' '),
);

const TAKE_ARRAYS = new Set(
  (
    'AGGREGATE CHISQ.TEST CHITEST CORREL COVAR COVARIANCE.P COVARIANCE.S F.TEST FORECAST FORECAST.LINEAR FTEST ' +
    'INTERCEPT LOOKUP MDETERM MINVERSE MMULT MODE MODE.MULT MODE.SNGL PEARSON PROB RSQ SLOPE STEYX SUMPRODUCT ' +
    'SUMX2MY2 SUMX2PY2 SUMXMY2 T.TEST TRANSPOSE TTEST'
  ).split(' '),
);

/** Whether a function takes an array there in any formula, and so all in it is worked out for each cell. */
export function takesArrays(name: string, argument: number): boolean {
  return TAKE_ARRAYS.has(name) || (name === 'INDEX' && argument === 0);
}

/** Functions that pass on the cells of an argument, and the arguments they are chosen by. */
export const CHOOSE_CELLS: ReadonlyMap<string, (argument: number) => boolean> = new Map<
  string,
  (argument: number) => boolean
>([
  ['CHOOSE', (i) => i === 0],
  ['IF', (i) => i === 0],
  ['IFS', (i) => i % 2 === 0],
  ['SWITCH', (i) => i === 0 || i % 2 === 1],
]);

/** The range the result of the array formula at `row`, `col` fills, or undefined for any other formula. */
export function arrayBlock(doc: RsfDocument, sheet: Worksheet, row: number, col: number): Area | undefined {
  const { parsed, canSpill: mayFill, unknown } = sheet.formulas.runAt(row, col)?.template ?? {};
  if (!parsed?.ok || unknown) {
    return undefined;
  }
  const spill = mayFill ? doc.spillAnchorAt(sheet.id, row, col) : null;
  if (spill?.row === row && spill.col === col) {
    return { top: row, left: col, bottom: spill.bottom, right: spill.right };
  }
  return isRange(parsed.ast) || computesArrays(parsed.ast, false)
    ? { top: row, left: col, bottom: row, right: col }
    : undefined;
}

/** Cells written as a reference of any kind but a single cell. */
const RANGES: ReadonlySet<AstNode['kind']> = new Set<AstNode['kind']>([
  ...(['range', 'colrange', 'rowrange', 'sheets', 'union', 'intersection', 'span', 'spill'] as const),
]);
const isRange = ({ kind }: AstNode): boolean => RANGES.has(kind);

/**
 * Whether part of a formula is an array, or is worked out once per cell of a
 * range. In a formula not marked for it the format means the one cell of the
 * range beside the formula, but not where a function takes arrays (`taken`).
 */
function computesArrays(ast: AstNode, taken: boolean): boolean {
  switch (ast.kind) {
    case 'unary':
      return (!taken && canSpill(ast.operand)) || computesArrays(ast.operand, taken);
    case 'binary':
      return (
        (!taken && (canSpill(ast.left) || canSpill(ast.right))) ||
        computesArrays(ast.left, taken) ||
        computesArrays(ast.right, taken)
      );
    case 'call': {
      const chosenBy = CHOOSE_CELLS.get(ast.name);
      const fn = lookupFunction(ast.name);
      const over = chosenBy ?? fn?.perCell ?? fn?.spreadsOver;
      if (
        GIVE_ARRAYS.has(ast.name) ||
        (!taken && over && ast.args.some((arg, i) => over(i) && !takesArrays(ast.name, i) && canSpill(arg)))
      ) {
        return true;
      }
      return ast.args.some((arg, i) => computesArrays(arg, !chosenBy && (taken || takesArrays(ast.name, i))));
    }
    case 'let':
    case 'lambda':
    case 'apply':
    case 'function':
      return true; // whatever is worked out inside, it is done as in an array formula
    case 'single': {
      // `@` takes one value of what a function gives, which needs no mark of its own.
      const { operand } = ast;
      return operand.kind === 'call'
        ? operand.args.some((arg) => computesArrays(arg, false))
        : computesArrays(operand, false);
    }
    default:
      return false;
  }
}
