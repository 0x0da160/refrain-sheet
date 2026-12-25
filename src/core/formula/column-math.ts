// SPDX-License-Identifier: MIT
/**
 * The operators over whole columns: `(A2:A9999="x")*B2:B9999`.
 *
 * Each does for a row exactly what `operators.ts` does for its two values.
 * Two numbers are worked out here, and anything else is given to the operator
 * itself: once for each different text when the other side is one value, so a
 * column of categories is not compared letter by letter in every row.
 * `tests/core/formula/columnar.test.ts` checks the agreement on random data.
 */
import { ColumnBuilder, type Operand, type Side, sideOf, valueIn } from './column-grid';
import { sameNumber } from './functions/helpers';
import { applyBinary, applyLast, applyUnary } from './operators';
import { momentFromText } from './text-number';
import {
  type ColumnData,
  foldCase,
  type FormulaValue,
  KIND_BOOLEAN,
  KIND_EMPTY,
  KIND_ERROR,
  KIND_NUMBER,
  KIND_STRING,
  type ValueGrid,
} from './value';

const enum Op {
  Add,
  Subtract,
  Multiply,
  Divide,
  Equal,
  NotEqual,
  Less,
  Greater,
  LessEqual,
  GreaterEqual,
}

const OPS: ReadonlyMap<string, Op> = new Map([
  ['+', Op.Add],
  ['-', Op.Subtract],
  ['*', Op.Multiply],
  ['/', Op.Divide],
  ['=', Op.Equal],
  ['<>', Op.NotEqual],
  ['<', Op.Less],
  ['>', Op.Greater],
  ['<=', Op.LessEqual],
  ['>=', Op.GreaterEqual],
]);

/**
 * `left op right` for a column with a column of the same length or with a
 * single value; null for any other shape and for the other operators. `last`
 * is for the addition or subtraction a formula ends with (see `applyLast`).
 */
export function columnBinary(op: string, left: Operand, right: Operand, last: boolean): ValueGrid | null {
  const code = OPS.get(op);
  // The left side is read first, as it is when the cells are gone through.
  const a = code === undefined ? null : sideOf(left);
  const b = a && sideOf(right);
  if (
    code === undefined ||
    !a ||
    !b ||
    (a.step === b.step && (!a.step || a.column.length !== b.column.length))
  ) {
    return null;
  }
  const result = new ColumnBuilder((a.step ? a : b).column.length);
  const apply = last ? applyLast : applyBinary;
  const rest = otherwise(a.step === b.step ? null : (a.step ? a : b).column, (row) =>
    apply(op, valueIn(a.column, row * a.step), valueIn(b.column, row * b.step)),
  );
  if (code < Op.Equal) {
    calculate(code, a, b, last, result, rest);
  } else if (!compareText(code, a, b, result, rest)) {
    compare(code, a, b, result, rest);
  }
  return result.done();
}

/** A sign or `%` for each value of a column; null for a grid that is none. */
export function columnUnary(op: string, operand: Operand): ValueGrid | null {
  const side = sideOf(operand);
  if (!side?.step) {
    return null;
  }
  const { column } = side;
  const { kinds, nums, offset, length } = column;
  const result = new ColumnBuilder(length);
  const rest = otherwise(column, (row) => applyUnary(op, valueIn(column, row)));
  for (let row = 0; row < length; row++) {
    const kind = kinds[offset + row];
    if (kind === KIND_NUMBER || kind === KIND_BOOLEAN) {
      const n = nums[offset + row];
      result.kinds[row] = KIND_NUMBER;
      result.nums[row] = op === '-' ? -n : op === '%' ? n / 100 : n;
    } else {
      result.set(row, rest(row));
    }
  }
  return result.done();
}

/** What an operator gives in a row that is not worked out here. */
type Otherwise = (row: number) => FormulaValue;

/** `each`, asked once for each different text of the one column that it depends on. */
function otherwise(column: ColumnData | null, each: Otherwise): Otherwise {
  // A worksheet column can have far more texts than the rows asked for.
  if (!column || column.strings.length > column.length * 4) {
    return each;
  }
  const { kinds, ids, offset } = column;
  const known: FormulaValue[] = [];
  return (row) =>
    kinds[offset + row] === KIND_STRING ? (known[ids[offset + row]] ??= each(row)) : each(row);
}

function calculate(op: Op, a: Side, b: Side, last: boolean, result: ColumnBuilder, rest: Otherwise): void {
  const { kinds: ka, nums: na, offset: oa } = a.column;
  const { kinds: kb, nums: nb, offset: ob } = b.column;
  const { kinds, nums, length } = result;
  const [stepA, stepB] = [a.step, b.step];
  for (let row = 0, i = oa, j = ob; row < length; row++, i += stepA, j += stepB) {
    const p = ka[i];
    const q = kb[j];
    if (p === KIND_STRING || p === KIND_ERROR || q === KIND_STRING || q === KIND_ERROR) {
      result.set(row, rest(row));
      continue;
    }
    // A blank is 0, and TRUE is kept as 1.
    const x = p === KIND_EMPTY ? 0 : na[i];
    const y = q === KIND_EMPTY ? 0 : nb[j];
    let value: number;
    if (op === Op.Multiply) {
      value = x * y;
    } else if (op === Op.Divide) {
      if (y === 0) {
        result.setError(row, '#DIV/0!');
        continue;
      }
      value = x / y;
    } else {
      const added = op === Op.Add ? y : -y;
      value = x + added;
      if (last && value !== 0 && sameNumber(x, -added)) {
        value = 0;
      }
    }
    if (Number.isFinite(value)) {
      kinds[row] = KIND_NUMBER;
      nums[row] = value;
    } else {
      result.setError(row, '#NUM!');
    }
  }
}

function compare(op: Op, a: Side, b: Side, result: ColumnBuilder, rest: Otherwise): void {
  const { kinds: ka, nums: na, offset: oa } = a.column;
  const { kinds: kb, nums: nb, offset: ob } = b.column;
  const { kinds, nums, length } = result;
  const [stepA, stepB] = [a.step, b.step];
  for (let row = 0, i = oa, j = ob; row < length; row++, i += stepA, j += stepB) {
    const p = ka[i];
    const q = kb[j];
    if (p > KIND_NUMBER || q > KIND_NUMBER) {
      result.set(row, rest(row));
      continue;
    }
    // A blank beside a number or another blank is 0.
    const x = p === KIND_EMPTY ? 0 : na[i];
    const y = q === KIND_EMPTY ? 0 : nb[j];
    kinds[row] = KIND_BOOLEAN;
    nums[row] = holds(op, x === y || sameNumber(x, y) ? 0 : x < y ? -1 : 1) ? 1 : 0;
  }
}

/**
 * `column = "x"` or `column <> "x"` from the rows that hold the text, where
 * they are known; false when they are not.
 */
function compareText(op: Op, a: Side, b: Side, result: ColumnBuilder, rest: Otherwise): boolean {
  const [{ column }, { column: single }] = a.step ? [a, b] : [b, a];
  if ((op !== Op.Equal && op !== Op.NotEqual) || a.step === b.step || single.kinds[0] !== KIND_STRING) {
    return false;
  }
  const text = single.strings[0];
  // An empty text equals a blank, and a date in text a number.
  const groups =
    text === '' || momentFromText(text) !== null ? null : column.notes?.groupsFrom(column.offset);
  const rows = groups?.withText(column, foldCase(text));
  if (!groups || !rows) {
    return false;
  }
  result.kinds.fill(KIND_BOOLEAN);
  result.nums.fill(op === Op.Equal ? 0 : 1);
  rows.markIn(result.nums, op === Op.Equal ? 1 : 0);
  for (const row of groups.errors) {
    if (row < result.length) {
      result.set(row, rest(row));
    }
  }
  return true;
}

function holds(op: Op, order: number): boolean {
  switch (op) {
    case Op.Equal:
      return order === 0;
    case Op.NotEqual:
      return order !== 0;
    case Op.Less:
      return order < 0;
    case Op.Greater:
      return order > 0;
    case Op.LessEqual:
      return order <= 0;
    default:
      return order >= 0;
  }
}
