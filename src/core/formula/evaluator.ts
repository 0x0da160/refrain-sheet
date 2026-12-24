// SPDX-License-Identifier: MIT
/**
 * The tree-walking evaluator: turns AST nodes into lazy, memoized `FnArg`
 * accessors and hands them to the function registry. Laziness is a
 * correctness requirement (see knowledge/architecture/dependency-rules.md).
 */
import { DEFAULT_DISPLAY_LANGUAGE } from '../workbook/display-language';
import { boundsFor, cellReaderFor, type EvalContext, EvaluationStopped, type LeftOut } from './eval-context';
import {
  type FnArg,
  type FnContext,
  type FnResult,
  type FormulaCell,
  type GridResult,
  isGrid,
  type Leaving,
  lookupFunction,
  type RefArea,
} from './functions';
import { power, sameNumber } from './functions/helpers';
import type { AstNode } from './parser';
import { rangeToGrid } from './range-grid';
import { cellAt, isSeveral, overCells } from './spread';
import { momentFromText, toNumber } from './text-number';
import {
  booleanValue,
  coerceToText,
  compareValues,
  EMPTY_VALUE,
  errorValue,
  firstError,
  type FormulaValue,
  MAX_TEXT_LENGTH,
  numberValue,
  scalarGrid,
  type ValueGrid,
} from './value';

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

/**
 * What one formula's evaluation carries down its tree: the row shift its
 * relative rows move by (see {@link evaluateAst}), and the context every
 * function call in it receives.
 */
interface Frame {
  readonly shift: number;
  readonly fn: FnContext;
}

/**
 * The frame for evaluating one formula: the clock (and other per-pass
 * settings) the recalculation pass reads — supplied by the workbook so every
 * volatile function in one pass agrees, and injectable so tests never depend
 * on the wall clock — and the formula's own cell, when there is one.
 */
function frameFor(ctx: EvalContext, shift: number, cell: FormulaCell | undefined): Frame {
  const nowMs = ctx.nowMs ?? 0;
  const displayLanguage = ctx.displayLanguage ?? DEFAULT_DISPLAY_LANGUAGE;
  const sheet = ctx.sheetIndex ?? 0;
  const draws = 0;
  const fn: FnContext = cell
    ? { nowMs, displayLanguage, sheet, draws, cell }
    : { nowMs, displayLanguage, sheet, draws };
  return { shift, fn };
}

/**
 * Evaluate a parsed formula to a single value. Scalar semantics:
 * - arithmetic coerces numbers, booleans (1/0), empties (0), and numeric
 *   strings; other strings produce #VALUE!,
 * - division by zero produces #DIV/0!,
 * - operators work a range or an array out cell by cell (see `./spread.ts`),
 * - errors propagate,
 * - references outside the sheet evaluate as empty cells.
 *
 * When the formula produces an **array**, this returns its top-left value —
 * what the spill anchor itself displays. Use {@link evaluateAstArray} to get
 * the whole array for spilling.
 *
 * `rowShift` evaluates the formula as written `rowShift` rows further down:
 * every row reference without a `$` moves by that many rows. It is how one
 * parsed formula serves a whole column of filled-down copies (see
 * `./template.ts`); 0 evaluates the formula exactly as parsed.
 *
 * `cell` is the cell the formula is in, which `ROW()` and `COLUMN()` report.
 * Without it (a bare context) they are `#VALUE!`.
 */
export function evaluateAst(ast: AstNode, ctx: EvalContext, rowShift = 0, cell?: FormulaCell): FormulaValue {
  return settled(cellAt(evalFormula(ast, ctx, frameFor(ctx, rowShift, cell)), 0, 0));
}

/**
 * Evaluate a parsed formula, keeping an array result intact.
 *
 * Returns a {@link ValueGrid} only when the result has several cells, as that
 * of a bare range (`=A1:B2`) has; a single value comes back as `null` grid
 * with the value set, so callers can spill only what needs spilling.
 */
export function evaluateAstArray(
  ast: AstNode,
  ctx: EvalContext,
  rowShift = 0,
  cell?: FormulaCell,
): { value: FormulaValue; grid: ValueGrid | null } {
  const result = evalFormula(ast, ctx, frameFor(ctx, rowShift, cell));
  const several = isSeveral(result) && (result.rows > 1 || result.cols > 1);
  return {
    value: settled(cellAt(result, 0, 0)),
    grid: several ? { ...result, cells: result.cells.map(settledRow) } : null,
  };
}

/** A formula's result is never blank: `=A1` with nothing in `A1` is 0. */
const settled = (value: FormulaValue): FormulaValue => (value.type === 'empty' ? numberValue(0) : value);

const settledRow = (row: readonly FormulaValue[]): readonly FormulaValue[] =>
  row.some(({ type }) => type === 'empty') ? row.map(settled) : row;

/** The whole formula; see {@link applyLast} for what is special about its last step. */
function evalFormula(ast: AstNode, ctx: EvalContext, frame: Frame): ValueGrid | FormulaValue {
  const sum = ast.kind === 'binary' && (ast.op === '+' || ast.op === '-');
  return materialize(
    sum ? evalBinary(ast.op, ast.left, ast.right, ctx, frame, applyLast) : evalNode(ast, ctx, frame),
    ctx,
  );
}

/**
 * A range result carries already-normalized, inclusive, used-grid-clamped
 * numeric bounds. An empty range (a whole-column/row range with no used grid,
 * or a column/row beyond the used bounds) has `top > bottom` or `left > right`.
 */
type EvalResult =
  | { kind: 'scalar'; value: FormulaValue }
  | {
      kind: 'range';
      top: number;
      bottom: number;
      left: number;
      right: number;
      /** Worksheet the range belongs to, for a qualified range (`Sheet1!A1:B10`). */
      sheet?: string;
    }
  /** A computed array. */
  | { kind: 'grid'; grid: ValueGrid };

function scalar(value: FormulaValue): EvalResult {
  return { kind: 'scalar', value };
}

function range(top: number, bottom: number, left: number, right: number, sheet?: string): EvalResult {
  return sheet === undefined
    ? { kind: 'range', top, bottom, left, right }
    : { kind: 'range', top, bottom, left, right, sheet };
}

function evalNode(ast: AstNode, ctx: EvalContext, frame: Frame): EvalResult {
  switch (ast.kind) {
    case 'number':
      return scalar(numberValue(ast.value));
    case 'string':
      return scalar({ type: 'string', value: ast.value });
    case 'boolean':
      return scalar({ type: 'boolean', value: ast.value });
    case 'blank':
      return scalar(EMPTY_VALUE);
    case 'array':
      return resultOf(ast.grid);
    case 'error':
      return scalar(errorValue(ast.code));
    case 'ref': {
      // A worksheet-qualified reference must resolve to a real worksheet;
      // an unknown name is #REF!, never silently redirected.
      if (ast.sheet !== undefined && boundsFor(ast.sheet, ctx) === null) {
        return scalar(errorValue('#REF!'));
      }
      return scalar(cellReaderFor(ast.sheet, ctx)(ast.absRow ? ast.row : ast.row + frame.shift, ast.col));
    }
    case 'range': {
      if (ast.sheet !== undefined && boundsFor(ast.sheet, ctx) === null) {
        return scalar(errorValue('#REF!'));
      }
      const fromRow = ast.from.absRow ? ast.from.row : ast.from.row + frame.shift;
      const toRow = ast.to.absRow ? ast.to.row : ast.to.row + frame.shift;
      const top = Math.min(fromRow, toRow);
      const bottom = Math.max(fromRow, toRow);
      const left = Math.min(ast.from.col, ast.to.col);
      const right = Math.max(ast.from.col, ast.to.col);
      return range(top, bottom, left, right, ast.sheet);
    }
    case 'colrange': {
      // A:C over the used grid: all used rows, columns clamped to used bounds.
      const bounds = boundsFor(ast.sheet, ctx);
      if (!bounds) {
        return scalar(errorValue('#REF!'));
      }
      const left = Math.min(ast.fromCol, ast.toCol);
      const right = Math.min(Math.max(ast.fromCol, ast.toCol), bounds.cols - 1);
      return range(0, bounds.rows - 1, left, right, ast.sheet);
    }
    case 'rowrange': {
      // 1:10 over the used grid: all used columns, rows clamped to used bounds.
      const bounds = boundsFor(ast.sheet, ctx);
      if (!bounds) {
        return scalar(errorValue('#REF!'));
      }
      const fromRow = ast.absFrom ? ast.fromRow : ast.fromRow + frame.shift;
      const toRow = ast.absTo ? ast.toRow : ast.toRow + frame.shift;
      const top = Math.min(fromRow, toRow);
      const bottom = Math.min(Math.max(fromRow, toRow), bounds.rows - 1);
      return range(top, bottom, 0, bounds.cols - 1, ast.sheet);
    }
    case 'unary':
      return evalUnary(ast.op, evalNode(ast.operand, ctx, frame), ctx);
    case 'binary':
      return evalBinary(ast.op, ast.left, ast.right, ctx, frame);
    case 'call':
      return evalCall(ast.name, ast.args, ctx, frame);
  }
}

/**
 * The single value an evaluation result stands for where a function takes
 * one value, or null when it has none: a range or a computed array of several
 * cells. (A function that is worked out once per cell never asks this of one;
 * see `FunctionDef.perCell`.)
 */
function asScalar(result: EvalResult): FormulaValue | null {
  if (result.kind === 'scalar') {
    return result.value;
  }
  if (result.kind === 'grid' && result.grid.rows === 1 && result.grid.cols === 1) {
    return result.grid.cells[0][0];
  }
  return null;
}

/** An evaluation result as a value or a grid: the cells of a range are read, or say why they cannot be. */
function materialize(result: EvalResult, ctx: EvalContext): ValueGrid | FormulaValue {
  if (result.kind === 'scalar') {
    return result.value;
  }
  if (result.kind === 'grid') {
    return result.grid;
  }
  const read = rangeToGrid(result, ctx);
  return read.ok ? read.grid : read.error;
}

const resultOf = (value: ValueGrid | FormulaValue): EvalResult =>
  isSeveral(value) ? { kind: 'grid', grid: value } : scalar(value);

/** A sign or `%`, once per cell of a range or an array. */
function evalUnary(op: string, operand: EvalResult, ctx: EvalContext): EvalResult {
  if (operand.kind === 'scalar') {
    return scalar(applyUnary(op, operand.value));
  }
  const cells = materialize(operand, ctx);
  return resultOf(overCells([cells], (row, col) => applyUnary(op, cellAt(cells, row, col))));
}

function applyUnary(op: string, operand: FormulaValue): FormulaValue {
  if (operand.type === 'error') {
    return operand;
  }
  const n = toNumber(operand);
  if (n === null) {
    return errorValue('#VALUE!');
  }
  return numberValue(op === '-' ? -n : op === '%' ? n / 100 : n);
}

/** An operator, once per cell when a side of it is a range or an array (see `./spread.ts`). */
function evalBinary(
  op: string,
  leftAst: AstNode,
  rightAst: AstNode,
  ctx: EvalContext,
  frame: Frame,
  apply = applyBinary,
): EvalResult {
  const left = evalNode(leftAst, ctx, frame);
  const right = evalNode(rightAst, ctx, frame);
  if (left.kind === 'scalar' && right.kind === 'scalar') {
    return scalar(apply(op, left.value, right.value));
  }
  const a = materialize(left, ctx);
  const b = materialize(right, ctx);
  return resultOf(overCells([a, b], (row, col) => apply(op, cellAt(a, row, col), cellAt(b, row, col))));
}

/**
 * The addition or subtraction a formula ends with. When it takes a number from
 * one that is the same to 15 digits, only what binary numbers cannot hold is
 * left, and the result is 0: `=0.1+0.2-0.3` is 0 and not 5.6E-17.
 */
function applyLast(op: string, left: FormulaValue, right: FormulaValue): FormulaValue {
  const result = applyBinary(op, left, right);
  if (result.type !== 'number' || result.value === 0) {
    return result;
  }
  const taken = toNumber(right) ?? 0;
  return sameNumber(toNumber(left) ?? 0, op === '-' ? taken : -taken) ? numberValue(0) : result;
}

const COMPARISON_OPS: readonly string[] = ['=', '<>', '<', '>', '<=', '>='];

function applyBinary(op: string, left: FormulaValue, right: FormulaValue): FormulaValue {
  const err = firstError(left, right);
  if (err) {
    return err;
  }
  if (COMPARISON_OPS.includes(op)) {
    return evalComparison(op, left, right);
  }
  if (op === '&') {
    // Each side as CONCAT would write it; errors were handled above.
    const text = (coerceToText(left) ?? '') + (coerceToText(right) ?? '');
    return text.length > MAX_TEXT_LENGTH ? errorValue('#VALUE!') : { type: 'string', value: text };
  }
  const a = toNumber(left);
  const b = toNumber(right);
  if (a === null || b === null) {
    return errorValue('#VALUE!');
  }
  switch (op) {
    case '+':
      return numberValue(a + b);
    case '-':
      return numberValue(a - b);
    case '*':
      return numberValue(a * b);
    case '/':
      if (b === 0) {
        return errorValue('#DIV/0!');
      }
      return numberValue(a / b);
    case '^':
      return power(a, b);
    default:
      return errorValue('#ERROR!');
  }
}

/**
 * `=`, `<` and the others: every number is before every text, and every text
 * before `FALSE` and `TRUE`, so any two values have an order. Text compares
 * without regard to case, and numbers to 15 digits, so `0.1+0.2=0.3` is `TRUE`.
 */
function evalComparison(op: string, left: FormulaValue, right: FormulaValue): FormulaValue {
  const [a, b] = [beside(left, right), beside(right, left)];
  const same = a.type === 'number' && b.type === 'number' && sameNumber(a.value, b.value);
  const order = same ? 0 : compareValues(a, b);
  switch (op) {
    case '=':
      return booleanValue(order === 0);
    case '<>':
      return booleanValue(order !== 0);
    case '<':
      return booleanValue(order < 0);
    case '>':
      return booleanValue(order > 0);
    case '<=':
      return booleanValue(order <= 0);
    case '>=':
      return booleanValue(order >= 0);
    default:
      return errorValue('#ERROR!');
  }
}

/**
 * `value` as it compares with `other`: a blank is the 0, the empty text or the
 * `FALSE` of the other's kind, and text that is a date or a time is that one
 * beside a number, because a date typed into a cell is kept as text here.
 */
function beside(value: FormulaValue, other: FormulaValue): FormulaValue {
  if (value.type === 'empty') {
    return other.type === 'string'
      ? { type: 'string', value: '' }
      : other.type === 'boolean'
        ? booleanValue(false)
        : numberValue(0);
  }
  const moment = value.type === 'string' && other.type === 'number' ? momentFromText(value.value) : null;
  return moment === null ? value : numberValue(moment);
}

/**
 * Build the lazy, memoized accessor a function sees for one argument.
 *
 * Laziness is not an optimization here, it is a correctness requirement: `IF`
 * and `IFERROR` must be able to *not* evaluate a branch whose evaluation would
 * raise an error the formula exists to avoid. Memoization then guarantees that
 * a function reading the same argument as both a value and a grid evaluates
 * it once.
 */
function makeArg(node: AstNode, ctx: EvalContext, frame: Frame): FnArg {
  let evaluated: EvalResult | null = null;
  const resolve = (): EvalResult => (evaluated ??= evalNode(node, ctx, frame));
  let gridCache: GridResult | null = null;
  const isRangeNode = node.kind === 'range' || node.kind === 'colrange' || node.kind === 'rowrange';
  const lazyGrid = (): GridResult => {
    if (gridCache) {
      return gridCache;
    }
    const result = resolve();
    if (result.kind === 'range') {
      gridCache = rangeToGrid(result, ctx);
    } else if (result.kind === 'grid') {
      gridCache = { ok: true, grid: result.grid };
    } else if (result.value.type === 'error') {
      gridCache = { ok: false, error: result.value };
    } else {
      gridCache = { ok: true, grid: scalarGrid(result.value) };
    }
    return gridCache;
  };
  return {
    value(): FormulaValue {
      return asScalar(resolve()) ?? errorValue('#VALUE!');
    },
    grid(): GridResult {
      const result = lazyGrid();
      if (result.ok) {
        // Read a range's cells now, as this call always has (see RangeGrid).
        void result.grid.cells;
      }
      return result;
    },
    lazyGrid,
    isRange(): boolean {
      return isRangeNode;
    },
    isOmitted(): boolean {
      return node.kind === 'blank';
    },
    isSingle(): boolean {
      return resolve().kind === 'scalar';
    },
    area() {
      return referenceArea(node, ctx, frame.shift);
    },
    leftOut(leaving) {
      return leftOutOf(node, ctx, frame.shift, leaving);
    },
  };
}

/**
 * The cells a reference node names, worked out from the node alone — no cell
 * is read, so `=ROW(A1)` in A1 is not a circular reference. Null for a node
 * that is not a reference. Rows move by `shift` as they do when the
 * reference is read; a whole-column or whole-row range spans the used rows or
 * columns of its worksheet, and a worksheet that does not exist is #REF!.
 */
function referenceArea(
  node: AstNode,
  ctx: EvalContext,
  shift: number,
): { ok: true; area: RefArea } | { ok: false; error: FormulaValue } | null {
  if (node.kind !== 'ref' && node.kind !== 'range' && node.kind !== 'colrange' && node.kind !== 'rowrange') {
    return null;
  }
  const bounds = boundsFor(node.sheet, ctx);
  if (!bounds) {
    return { ok: false, error: errorValue('#REF!') };
  }
  const row = (written: number, fixed: true | undefined): number => (fixed ? written : written + shift);
  // Two written ends, in either order, as an inclusive [first, last].
  const ends = (a: number, b: number): [number, number] => (a <= b ? [a, b] : [b, a]);
  let rows: [number, number];
  let cols: [number, number];
  switch (node.kind) {
    case 'ref':
      rows = ends(row(node.row, node.absRow), row(node.row, node.absRow));
      cols = [node.col, node.col];
      break;
    case 'range':
      rows = ends(row(node.from.row, node.from.absRow), row(node.to.row, node.to.absRow));
      cols = ends(node.from.col, node.to.col);
      break;
    case 'colrange':
      rows = [0, bounds.rows - 1];
      cols = ends(node.fromCol, node.toCol);
      break;
    case 'rowrange':
      rows = ends(row(node.fromRow, node.absFrom), row(node.toRow, node.absTo));
      cols = [0, bounds.cols - 1];
      break;
  }
  return { ok: true, area: { top: rows[0], bottom: rows[1], left: cols[0], right: cols[1] } };
}

/** Which cells of the grid of a reference a subtotal does not count (see `EvalContext.leftOut`), or null. */
function leftOutOf(node: AstNode, ctx: EvalContext, shift: number, leaving: Leaving): LeftOut | null {
  const named = referenceArea(node, ctx, shift);
  if (!named?.ok || !ctx.leftOut) {
    return null;
  }
  const { area } = named;
  const leftOut = ctx.leftOut((node as { sheet?: string }).sheet, area, leaving);
  return leftOut && ((row, col) => leftOut(area.top + row, area.left + col));
}

/**
 * Dispatch a call through the registry. The registry owns names, arity, and
 * semantics; this function owns only the plumbing between AST nodes and
 * {@link FnArg} accessors.
 *
 * A grid result becomes a `grid` evaluation result, which the workbook turns
 * into a spill. Everything else is a scalar.
 */
function evalCall(name: string, args: AstNode[], ctx: EvalContext, frame: Frame): EvalResult {
  const fn = lookupFunction(name);
  if (!fn) {
    return scalar(errorValue('#NAME?'));
  }
  if (args.length < fn.minArgs || args.length > fn.maxArgs) {
    return scalar(errorValue('#ERROR!'));
  }
  const accessors = args.map((node) => makeArg(node, ctx, frame));
  let result: FnResult;
  try {
    result = fn.call(accessors, frame.fn);
  } catch (error) {
    if (error instanceof EvaluationStopped) {
      throw error;
    }
    // A function must not be able to take the whole application down. Any
    // unexpected throw (a host limit such as string length, or a bug) becomes
    // an ordinary formula error in that one cell.
    return scalar(errorValue('#VALUE!'));
  }
  return isGrid(result) ? { kind: 'grid', grid: result } : scalar(result);
}
