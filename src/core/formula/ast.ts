// SPDX-License-Identifier: MIT
/** What a parsed formula is made of. */
import type { ErrorCode, ValueGrid } from './value';

export interface RefNode {
  kind: 'ref';
  row: number;
  col: number;
  /**
   * Worksheet-qualified reference (`Sheet1!A1`): the target worksheet's name.
   * Absent for an ordinary reference, which resolves against the current
   * worksheet. Resolution is workbook-provided (see EvalContext.getSheetCell);
   * an unresolvable name evaluates to #REF!.
   */
  sheet?: string;
  /**
   * Present when the row is written with a `$` (`A$1`). It never changes which
   * cell is read here; it marks the row as fixed when one parsed formula is
   * evaluated for another row of the same column (see `./template.ts`).
   */
  absRow?: true;
}

/** Cells written out in a formula. */
export type CellsNode =
  | RefNode
  | { kind: 'range'; from: RefNode; to: RefNode; sheet?: string }
  /** Whole-column range (e.g. A:C); bounded to the used grid at evaluation. */
  | { kind: 'colrange'; fromCol: number; toCol: number; sheet?: string }
  /** Whole-row range (e.g. 1:10); bounded to the used grid at evaluation. */
  | { kind: 'rowrange'; fromRow: number; toRow: number; sheet?: string; absFrom?: true; absTo?: true };

/** A variable that `LAMBDA` takes, by its name in upper case. */
export interface Parameter {
  readonly name: string;
  readonly optional: boolean;
}

export type AstNode =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  /** The `TRUE` / `FALSE` literals. */
  | { kind: 'boolean'; value: boolean }
  | CellsNode
  /** The same cells on every worksheet from one to another (`Jan:Mar!A1`). */
  | { kind: 'sheets'; first: string; last: string; cells: CellsNode }
  /** Several references as one (`(A1:A3,C1:C3)`). */
  | { kind: 'union'; parts: AstNode[] }
  /** The cells that both references name (`A1:C3 B2:D4`). */
  | { kind: 'intersection'; left: AstNode; right: AstNode }
  /** A range with an end that is worked out (`A1:INDEX(B:B,3)`). */
  | { kind: 'span'; from: AstNode; to: AstNode }
  /** The cells that the formula in a cell fills (`A1#`). */
  | { kind: 'spill'; anchor: AstNode }
  /** `@`: of a range the cell beside the formula, of an array the first value. */
  | { kind: 'single'; operand: AstNode }
  /** A variable of `LET` or `LAMBDA`, by its name in upper case. */
  | { kind: 'name'; name: string }
  /**
   * A name the formula does not explain: one of the workbook's (`./names.ts`),
   * of the worksheet `sheet` where that is written, or a function the app does
   * not have. What it stands for takes its place before the formula is worked
   * out; only a `LAMBDA` that calls itself keeps it, with itself as `value`.
   */
  | { kind: 'named'; name: string; sheet?: string; value?: AstNode }
  | { kind: 'let'; names: string[]; values: AstNode[]; body: AstNode }
  | { kind: 'lambda'; params: Parameter[]; body: AstNode }
  /** A function by its name alone, where a `LAMBDA` is asked for (`BYROW(A1:C3,SUM)`). */
  | { kind: 'function'; name: string }
  /** A call of what is no function of the app: a `LAMBDA`, or a variable that is one. */
  | { kind: 'apply'; fn: AstNode; args: AstNode[] }
  /** A sign before its operand, or `%` after it (`50%` is 0.5). */
  | { kind: 'unary'; op: '+' | '-' | '%'; operand: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; name: string; args: AstNode[] }
  /**
   * An empty argument slot (`XLOOKUP(a, b, c, , 2)`). It evaluates to the
   * blank value, and functions can tell it apart from an explicitly written
   * blank through {@link FnArg.isOmitted} so an omitted optional argument
   * still means "use the default".
   */
  | { kind: 'blank' }
  /** An array written out: `{1,2;3,4}` is two rows of two values. */
  | { kind: 'array'; grid: ValueGrid }
  | { kind: 'error'; code: ErrorCode };

/** What a node is made of, in the order it is written. */
export function partsOf(ast: AstNode): readonly AstNode[] {
  switch (ast.kind) {
    case 'unary':
    case 'single':
      return [ast.operand];
    case 'binary':
    case 'intersection':
      return [ast.left, ast.right];
    case 'call':
      return ast.args;
    case 'sheets':
      return [ast.cells];
    case 'union':
      return ast.parts;
    case 'span':
      return [ast.from, ast.to];
    case 'spill':
      return [ast.anchor];
    case 'let':
      return [...ast.values, ast.body];
    case 'lambda':
      return [ast.body];
    case 'apply':
      return [ast.fn, ...ast.args];
    default:
      return [];
  }
}

/** `ast` made of other `parts`, which are as many and in the order {@link partsOf} gives them in. */
export function withParts(ast: AstNode, parts: readonly AstNode[]): AstNode {
  switch (ast.kind) {
    case 'unary':
    case 'single':
      return { ...ast, operand: parts[0] };
    case 'binary':
    case 'intersection':
      return { ...ast, left: parts[0], right: parts[1] };
    case 'call':
      return { ...ast, args: [...parts] };
    case 'union':
      return { ...ast, parts: [...parts] };
    case 'span':
      return { ...ast, from: parts[0], to: parts[1] };
    case 'spill':
      return { ...ast, anchor: parts[0] };
    case 'let':
      return { ...ast, values: parts.slice(0, -1), body: parts[parts.length - 1] };
    case 'lambda':
      return { ...ast, body: parts[0] };
    case 'apply':
      return { ...ast, fn: parts[0], args: parts.slice(1) };
    default:
      return ast; // the cells of `sheets` are written out, and nothing else has parts
  }
}
