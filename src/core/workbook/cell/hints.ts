// SPDX-License-Identifier: MIT
/**
 * What is worth telling about a cell whose result is right by the rules of a
 * spreadsheet and still easy to take for something else:
 *
 * - a number that does not look as it was typed: `00123` shows 123, and a
 *   whole number of 17 digits or more shows zeros for its last ones;
 * - a formula that searches for the nearest value because the last argument
 *   of `VLOOKUP`, `HLOOKUP` or `MATCH` was left out;
 * - a formula that adds up a range with numbers in it that are text, which
 *   `SUM` and the like pass over.
 *
 * Nothing here changes a result. A range is searched only where the formula
 * names it (`SUM(A1:A9)`, not `SUM(FILTER(…))`).
 */
import type { CellRange } from '../../clipboard';
import { isFormula, parseFormula } from '../../formula';
import type { AstNode } from '../../formula/ast';
import { toNumber } from '../../formula/text-number';
import { parseNumericText } from '../../formula/value';
import { forEachIndexSliced } from '../../scheduler';
import { numberOfText } from '../entered-input';
import type { RsfDocument } from '../../rsf/document';
import type { Worksheet } from '../worksheet';

/** A number that shows other digits than the ones typed. */
export interface ChangedNumber {
  typed: string;
  shown: string;
}

/** A cell of a worksheet. */
export interface CellPlace {
  sheet: Worksheet;
  row: number;
  col: number;
}

/** Cells a formula takes the numbers of, and the function that does. */
interface NumberRange extends CellRange {
  sheet: Worksheet;
  by: string;
}

/** What the text of a formula says. */
export interface FormulaHints {
  /** The functions that search for the nearest value because their last argument is missing. */
  nearMatch: string[];
  ranges: NumberRange[];
}

/** Numbers that are text, in the ranges of a formula. */
export interface TextNumbers {
  count: number;
  first: CellPlace;
  /** Those of the active worksheet that were typed or read, rather than worked out by a formula. */
  own: Array<{ row: number; col: number }>;
  /** The functions that pass over them. */
  functions: string[];
}

/** Digits of a whole number a cell can show; the ones after them become zeros. */
const SHOWN_DIGITS = 15;

/** How many arguments each of these has when it searches for the nearest value without being told to. */
const NEAR_MATCH_ARGS: Readonly<Record<string, number>> = { VLOOKUP: 3, HLOOKUP: 3, MATCH: 2 };

type Pick = (args: readonly AstNode[]) => readonly AstNode[];
const all: Pick = (args) => args;
const first: Pick = (args) => args.slice(0, 1);
/** `SUMIF(where, what, numbers)`: the numbers are those of `where` when they are not named. */
const sumRange: Pick = (args) => args.slice(args.length > 2 ? 2 : 0).slice(0, 1);
/** `SUBTOTAL` and `AGGREGATE` say by a number what they work out; 3 counts texts too. */
const afterCode =
  (from: number): Pick =>
  ([code, ...rest]) =>
    code?.kind === 'number' && code.value % 100 === 3 ? [] : rest.slice(from - 1);

/** Which arguments of a function give it numbers, and nothing for the text among them. */
const NUMBER_ARGS = new Map<string, Pick>([
  ...'SUM AVERAGE MIN MAX COUNT PRODUCT SUMSQ SUMPRODUCT MEDIAN MODE.SNGL STDEV.S STDEV.P VAR.S VAR.P GEOMEAN HARMEAN DEVSQ AVEDEV'
    .split(' ')
    .map((name) => [name, all] as const),
  ...'LARGE SMALL PERCENTILE.INC PERCENTILE.EXC QUARTILE.INC QUARTILE.EXC TRIMMEAN SUMIFS AVERAGEIFS MAXIFS MINIFS'
    .split(' ')
    .map((name) => [name, first] as const),
  ['RANK.EQ', (args) => args.slice(1, 2)],
  ['RANK.AVG', (args) => args.slice(1, 2)],
  ['SUMIF', sumRange],
  ['AVERAGEIF', sumRange],
  ['SUBTOTAL', afterCode(1)],
  ['AGGREGATE', afterCode(2)],
]);

/**
 * The number at `row`, `col` of the active worksheet when it shows other
 * digits than the ones typed, in a cell without a number format: with one,
 * the look is chosen.
 */
export function changedNumber(doc: RsfDocument, row: number, col: number): ChangedNumber | null {
  const typed = doc.getValue(row, col);
  const isCode = /^[-+]?0\d/.test(typed);
  if (!isCode && !(typed.length > SHOWN_DIGITS && /^[-+]?\d+$/.test(typed))) {
    return null;
  }
  if (parseNumericText(typed) === null || doc.getStyle(row, col)?.numberFormat) {
    return null;
  }
  const shown = doc.getDisplayValue(row, col);
  return shown === typed.replace(/^\+/, '') ? null : { typed, shown };
}

/** What the text of the formula at `row`, `col` of `sheet` says, or null when there is nothing to tell. */
export function formulaHints(
  doc: RsfDocument,
  sheet: Worksheet,
  row: number,
  col: number,
): FormulaHints | null {
  const input = sheet.getValue(row, col);
  const parsed = isFormula(input) ? parseFormula(input, () => true) : null;
  if (!parsed?.ok) {
    return null;
  }
  const nearMatch = new Set<string>();
  const ranges: NumberRange[] = [];
  const visit = (node: AstNode): void => {
    if (node.kind === 'unary') {
      visit(node.operand);
    } else if (node.kind === 'binary') {
      visit(node.left);
      visit(node.right);
    } else if (node.kind === 'call') {
      if (NEAR_MATCH_ARGS[node.name] === node.args.length) {
        nearMatch.add(node.name);
      }
      for (const arg of NUMBER_ARGS.get(node.name)?.(node.args) ?? []) {
        const range = rangeOf(doc, sheet, arg);
        if (range) ranges.push({ ...range, by: node.name });
      }
      node.args.forEach(visit);
    }
  };
  visit(doc.names.inRule(parsed.ast, sheet.id, row, col, 0));
  return nearMatch.size + ranges.length > 0 ? { nearMatch: [...nearMatch], ranges } : null;
}

/** The cells a reference names, as far as the worksheet goes, or null for anything else. */
function rangeOf(doc: RsfDocument, own: Worksheet, node: AstNode): (CellRange & { sheet: Worksheet }) | null {
  if (node.kind !== 'ref' && node.kind !== 'range' && node.kind !== 'colrange' && node.kind !== 'rowrange') {
    return null;
  }
  const sheet = node.sheet === undefined ? own : doc.sheetByName(node.sheet);
  if (sheet?.kind !== 'grid') {
    return null;
  }
  const [lastRow, lastCol] = [sheet.rowCount - 1, sheet.columnCount - 1];
  const between = (a: number, b: number, last: number): [number, number] => [
    Math.min(a, b),
    Math.min(Math.max(a, b), last),
  ];
  let rows: [number, number] = [0, lastRow];
  let cols: [number, number] = [0, lastCol];
  if (node.kind === 'colrange') {
    cols = between(node.fromCol, node.toCol, lastCol);
  } else if (node.kind === 'rowrange') {
    rows = between(node.fromRow, node.toRow, lastRow);
  } else {
    const [from, to] = node.kind === 'ref' ? [node, node] : [node.from, node.to];
    rows = between(from.row, to.row, lastRow);
    cols = between(from.col, to.col, lastCol);
  }
  const range = { sheet, top: rows[0], bottom: rows[1], left: cols[0], right: cols[1] };
  return range.top > range.bottom || range.left > range.right ? null : range;
}

/**
 * Looks for numbers that are text in `ranges`, each cell counted once, in
 * slices that let the browser draw. Null when there are none, or when
 * `shouldStop` ended the search.
 */
export async function findTextNumbers(
  doc: RsfDocument,
  ranges: readonly NumberRange[],
  shouldStop: () => boolean,
): Promise<TextNumbers | null> {
  let count = 0;
  let start: CellPlace | null = null;
  const own: TextNumbers['own'] = [];
  const functions = new Set<string>();
  for (const [at, range] of ranges.entries()) {
    const { sheet, by, top, bottom, left, right } = range;
    const before = ranges.slice(0, at).filter((other) => other.sheet === sheet);
    const isCounted = (row: number, col: number): boolean =>
      before.some((r) => row >= r.top && row <= r.bottom && col >= r.left && col <= r.right);
    const look = (i: number): void => {
      const row = top + i;
      for (let col = left; col <= right; col++) {
        const value = doc.evaluateInSheet(sheet, row, col);
        if (value.type !== 'string' || toNumber(value) === null) {
          continue;
        }
        functions.add(by);
        if (!isCounted(row, col)) {
          count += 1;
          start ??= { sheet, row, col };
          if (sheet === doc.activeSheet && numberOfText(sheet.getValue(row, col), undefined, 2000)) {
            own.push({ row, col });
          }
        }
      }
    };
    if (!(await forEachIndexSliced(bottom - top + 1, look, { shouldStop }))) {
      return null;
    }
  }
  return start && { count, first: start, own, functions: [...functions] };
}
