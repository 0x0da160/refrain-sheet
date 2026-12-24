// SPDX-License-Identifier: MIT
/**
 * Matrices, and sums over the numbers at the same places of two arrays.
 */
import { flattenGrid, type FormulaValue, makeGrid, MAX_ARRAY_COLS, numberValue } from '../value';
import { type FnArg, type FnResult, functionGroup, type FunctionDef } from './contract';
import { boundedGrid, gridOf, gridOrScalar, NUM_ERR, numberOf, VALUE_ERR } from './helpers';
import { pairsOf, type Pairs, total } from './samples';

const { defs, def } = functionGroup();

type Matrix = number[][];

/** The most rows of a matrix that is solved: the time grows with their cube. */
const MOST_ROWS = 300;
/** Steps of a multiplication, for the same reason. */
const MOST_STEPS = 50_000_000;

/** An argument whose cells all have to be numbers. */
function matrixOf(arg: FnArg): Matrix | FormulaValue {
  const read = gridOf(arg);
  if (!read.ok) {
    return read.error;
  }
  const other = flattenGrid(read.grid).find((value) => value.type !== 'number');
  if (other) {
    return other.type === 'error' ? other : VALUE_ERR;
  }
  return read.grid.cells.map((line) => line.map((value) => (value.type === 'number' ? value.value : 0)));
}
const isMatrix = (read: Matrix | FormulaValue): read is Matrix => Array.isArray(read);

const asGrid = (matrix: Matrix): FnResult =>
  gridOrScalar(boundedGrid(matrix.map((line) => line.map((value) => numberValue(value === 0 ? 0 : value)))));

/**
 * Clears the cells below the diagonal of `matrix`, and above it as well with
 * `beside`, whose rows go through the same steps. Gives the determinant; 0
 * when a column has nothing left to divide by.
 */
function eliminate(matrix: Matrix, beside: Matrix | null): number {
  const size = matrix.length;
  let determinant = 1;
  for (let i = 0; i < size; i++) {
    // The largest number of the column loses the fewest digits.
    let pivot = i;
    for (let row = i + 1; row < size; row++) {
      pivot = Math.abs(matrix[row][i]) > Math.abs(matrix[pivot][i]) ? row : pivot;
    }
    const divisor = matrix[pivot][i];
    if (divisor === 0) {
      return 0;
    }
    if (pivot !== i) {
      [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
      determinant = -determinant;
      if (beside) {
        [beside[i], beside[pivot]] = [beside[pivot], beside[i]];
      }
    }
    determinant *= divisor;
    if (beside) {
      matrix[i] = matrix[i].map((value) => value / divisor);
      beside[i] = beside[i].map((value) => value / divisor);
    }
    for (let row = beside ? 0 : i + 1; row < size; row++) {
      const times = beside ? matrix[row][i] : matrix[row][i] / divisor;
      if (row !== i && times !== 0) {
        subtract(matrix[row], matrix[i], times);
        if (beside) {
          subtract(beside[row], beside[i], times);
        }
      }
    }
  }
  return determinant;
}

function subtract(from: number[], line: readonly number[], times: number): void {
  for (let col = 0; col < line.length; col++) {
    from[col] -= line[col] * times;
  }
}

for (const name of ['MDETERM', 'MINVERSE'] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: 1,
    signature: `${name}(array)`,
    example: `=${name}(A1:C3)`,
    category: 'math',
    dynamic: name === 'MINVERSE',
    call: ([array]) => {
      const matrix = matrixOf(array);
      if (!isMatrix(matrix)) {
        return matrix;
      }
      const size = matrix.length;
      if (size !== matrix[0].length || size > MOST_ROWS) {
        return VALUE_ERR;
      }
      if (name === 'MDETERM') {
        return numberValue(eliminate(matrix, null));
      }
      const inverse = identity(size);
      return eliminate(matrix, inverse) === 0 ? NUM_ERR : asGrid(inverse);
    },
  });
}

const identity = (size: number): Matrix =>
  Array.from({ length: size }, (_row, r) => Array.from({ length: size }, (_col, c) => Number(r === c)));

def({
  name: 'MMULT',
  minArgs: 2,
  maxArgs: 2,
  signature: 'MMULT(array1, array2)',
  example: '=MMULT(A1:B3, D1:F2)',
  category: 'math',
  dynamic: true,
  call: (args) => {
    const [left, right] = args.map(matrixOf);
    if (!isMatrix(left) || !isMatrix(right)) {
      return isMatrix(left) ? (right as FormulaValue) : left;
    }
    if (left[0].length !== right.length || left.length * right.length * right[0].length > MOST_STEPS) {
      return VALUE_ERR;
    }
    return asGrid(
      left.map((line) => right[0].map((_value, col) => total(line.map((value, i) => value * right[i][col])))),
    );
  },
});

def({
  name: 'MUNIT',
  minArgs: 1,
  maxArgs: 1,
  signature: 'MUNIT(dimension)',
  example: '=MUNIT(3)',
  category: 'math',
  dynamic: true,
  call: ([dimension]) => {
    const size = numberOf(dimension);
    if (!size.ok) {
      return size.error;
    }
    const whole = Math.trunc(size.n);
    return whole < 1 || whole > MAX_ARRAY_COLS
      ? VALUE_ERR
      : gridOrScalar(makeGrid(identity(whole).map((line) => line.map(numberValue))));
  },
});

// ----- Two arrays, place by place -----

const ofPairs: ReadonlyArray<readonly [name: string, each: (x: number, y: number) => number]> = [
  ['SUMX2MY2', (x, y) => x * x - y * y],
  ['SUMX2PY2', (x, y) => x * x + y * y],
  ['SUMXMY2', (x, y) => (x - y) ** 2],
];
for (const [name, each] of ofPairs) {
  def({
    name,
    minArgs: 2,
    maxArgs: 2,
    signature: `${name}(array_x, array_y)`,
    example: `=${name}(A1:A10, B1:B10)`,
    category: 'math',
    call: (args) => {
      const pairs = pairsOf(args[0], args[1]);
      return 'x' in pairs ? numberValue(sumOf(pairs, each)) : pairs;
    },
  });
}

const sumOf = ({ x, y }: Pairs, each: (x: number, y: number) => number): number =>
  total(x.map((value, i) => each(value, y[i])));

export const MATRIX_FUNCTIONS: readonly FunctionDef[] = defs;
