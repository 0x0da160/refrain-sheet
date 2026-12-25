// SPDX-License-Identifier: MIT
/**
 * What `IF` and `SUMPRODUCT` do for each row, done over whole typed columns
 * (see `../column-grid.ts`). Each gives null for arguments of another shape,
 * which are gone through cell by cell.
 */
import { ColumnBuilder, type Operand, sideOf, valueIn } from '../column-grid';
import {
  booleanValue,
  coerceToBoolean,
  type ColumnData,
  ERROR_CODES,
  errorValue,
  type FormulaValue,
  KIND_EMPTY,
  KIND_ERROR,
  KIND_NUMBER,
  KIND_STRING,
  numberValue,
  type ValueGrid,
} from '../value';

/**
 * `IF(condition, then, else)` for each value of a column; null when one of the
 * others is neither a column of the same length nor a single value.
 */
export function columnIf(values: readonly Operand[]): ValueGrid | null {
  const sides = values.map(sideOf);
  const [condition, ...choices] = sides;
  if (
    !condition?.step ||
    choices.some((side) => !side || (side.step && side.column.length !== condition.column.length))
  ) {
    return null;
  }
  const { column } = condition;
  const { kinds, nums, offset, length } = column;
  const result = new ColumnBuilder(length);
  for (let row = 0; row < length; row++) {
    const kind = kinds[offset + row];
    let holds: boolean | null = kind !== KIND_EMPTY && nums[offset + row] !== 0;
    if (kind === KIND_ERROR) {
      result.copy(row, column, row);
      continue;
    }
    if (kind === KIND_STRING) {
      holds = coerceToBoolean(valueIn(column, row));
    }
    const chosen = choices[holds ? 0 : 1];
    if (holds === null) {
      result.setError(row, '#VALUE!');
    } else if (chosen) {
      result.copy(row, chosen.column, row * chosen.step);
    } else {
      result.set(row, booleanValue(false));
    }
  }
  return result.done();
}

/**
 * The sum of the products of the rows of several columns, as `SUMPRODUCT`
 * takes them: anything but a number is 0, and the first error is the result.
 * Null when one of the grids is not a typed column.
 */
export function sumOfProducts(grids: readonly ValueGrid[]): FormulaValue | null {
  const columns: ColumnData[] = [];
  for (const grid of grids) {
    const column = sideOf(grid)?.column;
    if (!column) {
      return null;
    }
    columns.push(column);
  }
  let total = 0;
  for (let row = 0; row < columns[0].length; row++) {
    let product = 1;
    for (const { kinds, nums, ids, offset } of columns) {
      const kind = kinds[offset + row];
      if (kind === KIND_ERROR) {
        return errorValue(ERROR_CODES[ids[offset + row]]);
      }
      product *= kind === KIND_NUMBER ? nums[offset + row] : 0;
    }
    total += product;
  }
  return numberValue(total);
}
