// SPDX-License-Identifier: MIT
/**
 * The tree-walking evaluator: turns AST nodes into lazy, memoized `FnArg`
 * accessors and hands them to the function registry. Laziness is a
 * correctness requirement (see knowledge/architecture/dependency-rules.md).
 */
import { DEFAULT_DISPLAY_LANGUAGE } from '../workbook/display-language';
import { areaOf, areasOnSheets, commonAreas, spanOf, withinSheets } from './areas';
import type { AstNode, Parameter } from './ast';
import { boundsFor, cellReaderFor, type EvalContext, EvaluationStopped, type LeftOut } from './eval-context';
import {
  type Area,
  type Areas,
  type FnArg,
  type FnContext,
  type FnResult,
  type FormulaCell,
  type GridResult,
  isGrid,
  type LambdaValue,
  type Leaving,
  lookupFunction,
  type RefArea,
} from './functions';
import { columnBinary, columnUnary } from './column-math';
import { applyBinary, applyLast, applyUnary } from './operators';
import { rangeToGrid } from './range-grid';
import { cellAt, isSeveral, overCells, stacked } from './spread';
import {
  EMPTY_VALUE,
  errorValue,
  flattenGrid,
  type FormulaValue,
  makeGrid,
  MAX_RANGE_CELLS,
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
  /** The variables of the `LET`s and `LAMBDA`s around, the innermost first. */
  readonly names?: Named;
}

interface Named {
  readonly name: string;
  readonly value: Argument;
  readonly next?: Named;
}

/** A calculation with the variables around it, as `LAMBDA` gives it. */
interface Lambda {
  readonly params: readonly Parameter[];
  readonly body: AstNode;
  readonly ctx: EvalContext;
  readonly frame: Frame;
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
  const book = ctx;
  const fn: FnContext = cell
    ? { nowMs, displayLanguage, sheet, draws, book, cell }
    : { nowMs, displayLanguage, sheet, draws, book };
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
    grid: several ? makeGrid(result.cells.map(settledRow)) : null,
  };
}

/**
 * The cells a formula names, when these are one range (`=B2:B9`,
 * `=INDIRECT(A1)`), and otherwise every value it comes to.
 */
export function evaluateCells(
  ast: AstNode,
  ctx: EvalContext,
  rowShift = 0,
  cell?: FormulaCell,
): RefArea | FormulaValue[] {
  const named = areasOf(ast, ctx, frameFor(ctx, rowShift, cell));
  if (named) {
    return !named.ok ? [named.error] : named.areas.length === 1 ? named.areas[0] : [errorValue('#VALUE!')];
  }
  const { value, grid } = evaluateAstArray(ast, ctx, rowShift, cell);
  return grid ? grid.cells.flat() : [value];
}

/** A formula's result is never blank: `=A1` with nothing in `A1` is 0. */
const settled = (value: FormulaValue): FormulaValue => (value.type === 'empty' ? numberValue(0) : value);

const settledRow = (row: readonly FormulaValue[]): readonly FormulaValue[] =>
  row.some(({ type }) => type === 'empty') ? row.map(settled) : row;

/** The whole formula; see {@link applyLast} for what is special about its last step. */
function evalFormula(ast: AstNode, ctx: EvalContext, frame: Frame): ValueGrid | FormulaValue {
  const sum = ast.kind === 'binary' && (ast.op === '+' || ast.op === '-');
  return materialize(
    sum ? evalBinary(ast.op, ast.left, ast.right, ctx, frame, true) : evalNode(ast, ctx, frame),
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
  | { kind: 'grid'; grid: ValueGrid }
  /** Several ranges as one (`(A1:A3,C1:C3)`, `Jan:Mar!A1`), which only functions that take ranges can read. */
  | { kind: 'areas'; areas: readonly RefArea[] }
  /** Something to call: a `LAMBDA`, or a function by its name. */
  | { kind: 'lambda'; lambda: LambdaValue };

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
    case 'ref': {
      // A worksheet-qualified reference must resolve to a real worksheet;
      // an unknown name is #REF!, never silently redirected.
      if (ast.sheet !== undefined && boundsFor(ast.sheet, ctx) === null) {
        return scalar(errorValue('#REF!'));
      }
      return scalar(cellReaderFor(ast.sheet, ctx)(ast.absRow ? ast.row : ast.row + frame.shift, ast.col));
    }
    case 'range':
    case 'colrange':
    case 'rowrange': {
      const at = areaOf(ast, ctx, frame.shift);
      if (!at.ok) {
        return scalar(at.error);
      }
      const { top, left, sheet } = at.area;
      const bounds = ast.kind === 'range' ? null : boundsFor(sheet, ctx);
      const bottom = ast.kind === 'rowrange' ? Math.min(at.area.bottom, bounds!.rows - 1) : at.area.bottom;
      const right = ast.kind === 'colrange' ? Math.min(at.area.right, bounds!.cols - 1) : at.area.right;
      return range(top, bottom, left, right, sheet);
    }
    case 'sheets':
    case 'union':
    case 'intersection':
    case 'span':
    case 'spill':
      return cellsAt(areasOf(ast, ctx, frame), ctx);
    case 'single':
      return scalar(evalSingle(ast.operand, ctx, frame));
    case 'name':
      return named(ast.name, frame).resolve();
    case 'named':
      // Its variables are its own: none of those around it mean anything there.
      return ast.value ? evalNode(ast.value, ctx, { shift: frame.shift, fn: frame.fn }) : scalar(NO_NAME);
    case 'let':
      return evalNode(ast.body, ctx, withNames(ast.names, ast.values, ctx, frame));
    case 'lambda':
      return { kind: 'lambda', lambda: lambdaOf({ params: ast.params, body: ast.body, ctx, frame }) };
    case 'function':
      return { kind: 'lambda', lambda: functionAsLambda(ast.name, frame) };
    case 'apply':
      return evalApply(
        evalNode(ast.fn, ctx, frame),
        ast.args.map((arg) => makeArg(arg, ctx, frame)),
      );
    case 'unary':
      return evalUnary(ast.op, evalNode(ast.operand, ctx, frame), ctx);
    case 'binary':
      return evalBinary(ast.op, ast.left, ast.right, ctx, frame);
    case 'call':
      return evalCall(
        ast.name,
        ast.args.map((node) => makeArg(node, ctx, frame)),
        ctx,
        frame,
      );
    default:
      return written(ast);
  }
}

/** A value written in the formula. */
function written(
  ast: Extract<AstNode, { kind: 'number' | 'string' | 'boolean' | 'blank' | 'array' | 'error' }>,
): EvalResult {
  switch (ast.kind) {
    case 'blank':
      return scalar(EMPTY_VALUE);
    case 'array':
      return resultOf(ast.grid);
    case 'error':
      return scalar(errorValue(ast.code));
    case 'number':
      return scalar(numberValue(ast.value));
    default:
      return scalar({ type: ast.kind, value: ast.value } as FormulaValue);
  }
}

// ----- Cells named by references that are worked out -----

/** The cells of a reference as a result: one of them as its value. */
function cellsAt(at: Areas | null, ctx: EvalContext): EvalResult {
  if (!at?.ok) {
    return scalar(at?.error ?? errorValue('#VALUE!'));
  }
  if (at.areas.length !== 1) {
    return { kind: 'areas', areas: at.areas };
  }
  const { top, bottom, left, right, sheet } = at.areas[0];
  return top === bottom && left === right
    ? scalar(cellReaderFor(sheet, ctx)(top, left))
    : range(top, bottom, left, right, sheet);
}

/**
 * The cells a node names, or null for one that names none. A call that can
 * give a reference is asked for it, with `args` where its arguments are being
 * worked out already.
 */
function areasOf(node: AstNode, ctx: EvalContext, frame: Frame, args?: readonly FnArg[]): Areas | null {
  const known = (part: AstNode): Areas =>
    areasOf(part, ctx, frame) ?? { ok: false, error: errorValue('#VALUE!') };
  switch (node.kind) {
    case 'ref':
    case 'range':
    case 'colrange':
    case 'rowrange': {
      const at = areaOf(node, ctx, frame.shift);
      return at.ok ? { ok: true, areas: [at.area] } : at;
    }
    case 'sheets':
      return areasOnSheets(node.cells, node.first, node.last, ctx, frame.shift);
    case 'union': {
      const parts = node.parts.map(known);
      return (
        parts.find((part) => !part.ok) ?? {
          ok: true,
          areas: parts.flatMap((part) => (part.ok ? part.areas : [])),
        }
      );
    }
    case 'intersection':
      return commonAreas(known(node.left), known(node.right), ctx);
    case 'span':
      return spanOf(known(node.from), known(node.to), ctx);
    case 'spill': {
      const from = known(node.anchor);
      const area = from.ok && from.areas.length === 1 ? from.areas[0] : null;
      const filled = area && ctx.filledFrom?.(area.sheet, area.top, area.left);
      return filled
        ? { ok: true, areas: [{ ...filled, sheet: area.sheet }] }
        : { ok: false, error: errorValue('#REF!') };
    }
    case 'error':
      return { ok: false, error: errorValue(node.code) };
    case 'named':
      return { ok: false, error: NO_NAME };
    case 'name':
      return named(node.name, frame).areas();
    case 'let':
      return areasOf(node.body, ctx, withNames(node.names, node.values, ctx, frame));
    case 'call': {
      const fn = lookupFunction(node.name);
      return fn?.areas
        ? withinSheets(fn.areas(args ?? node.args.map((arg) => makeArg(arg, ctx, frame)), frame.fn), ctx)
        : null;
    }
    default:
      return null;
  }
}

/** `@`: the cell of a range in the formula's own row or column, or the first value of an array. */
function evalSingle(operand: AstNode, ctx: EvalContext, frame: Frame): FormulaValue {
  const result = evalNode(operand, ctx, frame);
  if (result.kind === 'scalar') {
    return result.value;
  }
  if (result.kind !== 'range') {
    return cellAt(materialize(result, ctx), 0, 0);
  }
  const { top, bottom, left, right, sheet } = result;
  const { cell } = frame.fn;
  const row = top === bottom ? top : cell && cell.row >= top && cell.row <= bottom ? cell.row : null;
  const col = left === right ? left : cell && cell.col >= left && cell.col <= right ? cell.col : null;
  // A block has a cell beside the formula only where the formula is in line with both of its sides.
  return row === null || col === null ? errorValue('#VALUE!') : cellReaderFor(sheet, ctx)(row, col);
}

// ----- Variables and lambdas -----

const NO_NAME = errorValue('#NAME?');

function named(name: string, { names }: Frame): Argument {
  let one = names;
  while (one && one.name !== name) {
    one = one.next;
  }
  return one!.value; // the parser lets no other name through
}

/** `frame` with the variables of a `LET`, each of which sees those before it. */
function withNames(
  names: readonly string[],
  values: readonly AstNode[],
  ctx: EvalContext,
  frame: Frame,
): Frame {
  return names.reduce<Frame>(
    (around, name, i) => ({
      ...around,
      names: { name, value: makeArg(values[i], ctx, around), next: around.names },
    }),
    frame,
  );
}

/** Calls of lambdas in one another, and by one formula, before it is taken for one that never ends. */
const MAX_LAMBDA_DEPTH = 250;
const MAX_LAMBDA_CALLS = 1_000_000;
/** Cells that all these calls may read together. */
const MAX_LAMBDA_READS = 200_000_000;

/** What `lambda` comes to with its variables standing for `args`. */
function callLambda({ params, body, ctx, frame }: Lambda, args: readonly Argument[]): EvalResult {
  if (args.length > params.length || params.slice(args.length).some(({ optional }) => !optional)) {
    return scalar(errorValue('#VALUE!'));
  }
  const work = (frame.fn.lambdas ??= { depth: 0, calls: 0, cells: 0 });
  work.calls += 1;
  if (work.depth >= MAX_LAMBDA_DEPTH || work.calls > MAX_LAMBDA_CALLS || work.cells > MAX_LAMBDA_READS) {
    return scalar(errorValue('#NUM!'));
  }
  const names = params.reduce<Named | undefined>(
    (next, { name }, i) => ({ name, value: args[i] ?? LEFT_OUT, next }),
    frame.names,
  );
  work.depth += 1;
  try {
    return evalNode(body, ctx, { ...frame, names });
  } finally {
    work.depth -= 1;
  }
}

/** The result of a call as a value or a grid; a lambda is no value a cell could show. */
const lambdaResult = (result: EvalResult, ctx: EvalContext): FnResult =>
  result.kind === 'lambda' ? errorValue('#CALC!') : materialize(result, ctx);

class LambdaOf implements LambdaValue {
  readonly most: number;
  readonly least: number;

  constructor(readonly lambda: Lambda) {
    this.most = lambda.params.length;
    this.least = lambda.params.filter(({ optional }) => !optional).length;
  }

  call(values: ReadonlyArray<ValueGrid | FormulaValue>): FnResult {
    const { ctx } = this.lambda;
    return lambdaResult(
      callLambda(
        this.lambda,
        values.map((value) => knownArg(value, this.lambda)),
      ),
      ctx,
    );
  }
}

const lambdaOf = (lambda: Lambda): LambdaValue => new LambdaOf(lambda);

/** A function by its name as a lambda of its arguments. */
function functionAsLambda(name: string, frame: Frame): LambdaValue {
  const ctx = frame.fn.book as EvalContext;
  const { minArgs, maxArgs } = lookupFunction(name)!;
  const args = (values: ReadonlyArray<ValueGrid | FormulaValue>): Argument[] =>
    values.map((value) => knownArg(value, { ctx, frame }));
  return {
    name,
    most: maxArgs,
    least: minArgs,
    call: (values) => lambdaResult(evalCall(name, args(values), ctx, frame), ctx),
  };
}

/** A call of what a formula has worked out: a lambda, or nothing that can be called. */
function evalApply(fn: EvalResult, args: readonly Argument[]): EvalResult {
  if (fn.kind === 'scalar' && fn.value.type === 'error') {
    return fn;
  }
  if (fn.kind !== 'lambda') {
    return scalar(errorValue('#REF!'));
  }
  const { lambda } = fn;
  return lambda instanceof LambdaOf ? callLambda(lambda.lambda, args) : scalar(errorValue('#VALUE!'));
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
  if (result.kind === 'lambda') {
    return errorValue('#CALC!');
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
  if (result.kind !== 'range') {
    return errorValue(result.kind === 'lambda' ? '#CALC!' : '#VALUE!');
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
  return resultOf(
    columnUnary(op, cells) ?? overCells([cells], (row, col) => applyUnary(op, cellAt(cells, row, col))),
  );
}

/** An operator, once per cell when a side of it is a range or an array (see `./spread.ts`). */
function evalBinary(
  op: string,
  leftAst: AstNode,
  rightAst: AstNode,
  ctx: EvalContext,
  frame: Frame,
  last = false,
): EvalResult {
  const apply = last ? applyLast : applyBinary;
  const left = evalNode(leftAst, ctx, frame);
  const right = evalNode(rightAst, ctx, frame);
  if (left.kind === 'scalar' && right.kind === 'scalar') {
    return scalar(apply(op, left.value, right.value));
  }
  const a = materialize(left, ctx);
  const b = materialize(right, ctx);
  return resultOf(
    columnBinary(op, a, b, last) ??
      overCells([a, b], (row, col) => apply(op, cellAt(a, row, col), cellAt(b, row, col))),
  );
}

/**
 * The lazy, memoized accessor a function sees for one argument.
 *
 * Laziness is not an optimization here, it is a correctness requirement: `IF`
 * and `IFERROR` must be able to *not* evaluate a branch whose evaluation would
 * raise an error the formula exists to avoid. Memoization then guarantees that
 * a function reading the same argument as both a value and a grid evaluates
 * it once.
 */
class Argument implements FnArg {
  private evaluated: EvalResult | null;
  private read: GridResult | null = null;
  private named: Areas | null | undefined = undefined;
  /** The arguments of a call, shared by its value and the cells it names. */
  private args: readonly Argument[] | undefined = undefined;
  private readonly omitted: boolean;

  constructor(
    private readonly node: AstNode,
    private readonly ctx: EvalContext,
    private readonly frame: Frame,
    /** What it comes to, when that is known without `node`. */
    known: EvalResult | null = null,
  ) {
    this.evaluated = known;
    this.omitted = node.kind === 'blank' && known === null;
  }

  resolve(): EvalResult {
    return (this.evaluated ??= this.evaluate());
  }

  private evaluate(): EvalResult {
    const { node, ctx, frame } = this;
    switch (node.kind) {
      case 'call':
        return evalCall(node.name, this.argsOf(node), ctx, frame);
      case 'sheets':
      case 'union':
      case 'intersection':
      case 'span':
      case 'spill':
        return cellsAt(this.areas(), ctx);
      default:
        return evalNode(node, ctx, frame);
    }
  }

  private argsOf(node: { args: readonly AstNode[] }): readonly Argument[] {
    return (this.args ??= node.args.map((arg) => makeArg(arg, this.ctx, this.frame)));
  }

  value(): FormulaValue {
    return asScalar(this.resolve()) ?? errorValue('#VALUE!');
  }

  grid(): GridResult {
    const result = this.lazyGrid();
    if (result.ok) {
      // Read a range's cells now, as this call always has (see RangeGrid).
      void result.grid.cells;
    }
    return result;
  }

  lazyGrid(): GridResult {
    return (this.read ??= this.readGrid());
  }

  private readGrid(): GridResult {
    const { ctx, frame } = this;
    const result = this.resolve();
    if (result.kind === 'range' || result.kind === 'areas') {
      const read = result.kind === 'range' ? rangeToGrid(result, ctx) : areasToGrid(result.areas, ctx);
      const work = frame.fn.lambdas;
      if (work && read.ok) {
        work.cells += read.grid.rows * read.grid.cols;
      }
      return read;
    }
    if (result.kind === 'grid') {
      return { ok: true, grid: result.grid };
    }
    const value = result.kind === 'scalar' ? result.value : errorValue('#CALC!');
    return value.type === 'error' ? { ok: false, error: value } : { ok: true, grid: scalarGrid(value) };
  }

  isRange(): boolean {
    const { kind } = this.node;
    if (
      kind === 'range' ||
      kind === 'colrange' ||
      kind === 'rowrange' ||
      kind === 'sheets' ||
      kind === 'union'
    ) {
      return true;
    }
    if (kind === 'ref' || this.resolve().kind === 'scalar') {
      return false;
    }
    const at = this.areas();
    return at?.ok === true;
  }

  isOmitted(): boolean {
    return this.omitted;
  }

  isSingle(): boolean {
    return this.resolve().kind === 'scalar';
  }

  areas(): Areas | null {
    if (this.named === undefined) {
      const { node, ctx, frame } = this;
      this.named = areasOf(node, ctx, frame, node.kind === 'call' ? this.argsOf(node) : undefined);
    }
    return this.named;
  }

  area(): Area | null {
    const at = this.areas();
    if (!at?.ok) {
      return at;
    }
    return at.areas.length === 1
      ? { ok: true, area: at.areas[0] }
      : { ok: false, error: errorValue('#VALUE!') };
  }

  leftOut(leaving: Leaving): LeftOut | null {
    const at = this.area();
    return at?.ok ? leftOutOf(at.area, this.ctx, leaving) : null;
  }

  lambda(): LambdaValue | null {
    const result = this.resolve();
    return result.kind === 'lambda' ? result.lambda : null;
  }

  lambdas(): Array<Array<LambdaValue | FormulaValue>> | null {
    const { node } = this;
    if (node.kind === 'call' && (node.name === 'HSTACK' || node.name === 'VSTACK')) {
      return stacked(
        this.argsOf(node).map((arg) => arg.lambdas()),
        node.name === 'VSTACK',
      );
    }
    const lambda = this.lambda();
    if (lambda) {
      return [[lambda]];
    }
    const read = this.grid();
    return read.ok ? read.grid.cells.map((line) => [...line]) : [[read.error]];
  }

  isArray(): boolean {
    return this.resolve().kind === 'grid';
  }
}

/** The accessor of an argument; a variable is the one it was given. */
function makeArg(node: AstNode, ctx: EvalContext, frame: Frame): Argument {
  return node.kind === 'name' ? named(node.name, frame) : new Argument(node, ctx, frame);
}

/** An argument that is worked out already. */
function knownArg(
  value: ValueGrid | FormulaValue,
  { ctx, frame }: { ctx: EvalContext; frame: Frame },
): Argument {
  const result: EvalResult = isSeveral(value) ? { kind: 'grid', grid: value } : scalar(value);
  return new Argument({ kind: 'blank' }, ctx, frame, result);
}

/** What stands for a parameter of a lambda that is not given. */
const LEFT_OUT = new Argument(
  { kind: 'blank' },
  { getCell: () => EMPTY_VALUE },
  {
    shift: 0,
    fn: { nowMs: 0, displayLanguage: DEFAULT_DISPLAY_LANGUAGE },
  },
);

/** The cells of several ranges, one after the other, as one column. */
function areasToGrid(areas: readonly RefArea[], ctx: EvalContext): GridResult {
  const cells: FormulaValue[][] = [];
  for (const area of areas) {
    const read = rangeToGrid(area, ctx);
    if (!read.ok) {
      return read;
    }
    if (cells.length + read.grid.rows * read.grid.cols > MAX_RANGE_CELLS) {
      return { ok: false, error: errorValue('#VALUE!') };
    }
    for (const value of flattenGrid(read.grid)) {
      cells.push([value]);
    }
  }
  return { ok: true, grid: makeGrid(cells) };
}

/** Which cells of an area a subtotal does not count (see `EvalContext.leftOut`), or null. */
function leftOutOf(area: RefArea, ctx: EvalContext, leaving: Leaving): LeftOut | null {
  const leftOut = ctx.leftOut?.(area.sheet, area, leaving) ?? null;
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
function evalCall(name: string, args: readonly Argument[], ctx: EvalContext, frame: Frame): EvalResult {
  const fn = lookupFunction(name);
  if (!fn) {
    return scalar(errorValue('#NAME?'));
  }
  if (args.length < fn.minArgs || args.length > fn.maxArgs) {
    return scalar(errorValue('#ERROR!'));
  }
  let result: FnResult;
  try {
    if (fn.isReference?.(args)) {
      return cellsAt(withinSheets(fn.areas!(args, frame.fn), ctx), ctx);
    }
    result = fn.call(args, frame.fn);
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
