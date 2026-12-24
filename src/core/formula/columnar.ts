// SPDX-License-Identifier: MIT
/**
 * Conditional aggregation over typed columns: the scan behind `COUNTIFS`,
 * `SUMIFS` and friends when every range is one long worksheet column (see
 * {@link ColumnData}).
 *
 * It computes exactly what the cell-by-cell scan in `functions/aggregate.ts`
 * computes — that scan stays as the reference and as the path for every other
 * shape of argument. To keep the two from drifting:
 *
 * - whether a cell satisfies a criterion is decided by `matchesCriterion`
 *   itself, once per distinct text, boolean, error and blank; only the
 *   comparison of a number with a numeric operand is written out here, as the
 *   same `===`, `<` and `>` that function uses;
 * - numbers are added one at a time in row order, so a sum has the same last
 *   bit either way, and the first error among the rows added up is the result.
 *
 * The order in which criteria are tested cannot change the result, which is
 * what lets a scan work on one bit per row: each (column, criterion) pair
 * becomes a row mask, kept with the column until a row changes, and a formula
 * combines the masks of its pairs. A summary sheet
 * whose formulas share their period and category criteria tests each of
 * those against the data once, not once per formula.
 *
 * `tests/core/formula-columnar.test.ts` checks the agreement on random data.
 */
import { type Criterion, matchesCriterion } from './criteria';
import {
  type ColumnData,
  EMPTY_VALUE,
  ERROR_CODES,
  errorValue,
  type FormulaValue,
  KIND_BOOLEAN,
  KIND_EMPTY,
  KIND_ERROR,
  KIND_NUMBER,
  KIND_STRING,
  type ValueGrid,
} from './value';

/** The grid's typed column, or null when it has none. */
export function columnOf(grid: ValueGrid): ColumnData | null {
  return grid.cols === 1 && grid.column ? grid.column() : null;
}

/** How a number cell is tested against one criterion. */
const enum NumberTest {
  Never,
  Always,
  Equal,
  NotEqual,
  Greater,
  GreaterEqual,
  Less,
  LessEqual,
}

function numberTest({ op, kind }: Criterion): NumberTest {
  if (kind !== 'number' && kind !== 'date') {
    // Nothing else an operand can be is equal to a number, or in order with one.
    return op === '<>' ? NumberTest.Always : NumberTest.Never;
  }
  switch (op) {
    case '=':
      return NumberTest.Equal;
    case '<>':
      return NumberTest.NotEqual;
    case '>':
      return NumberTest.Greater;
    case '>=':
      return NumberTest.GreaterEqual;
    case '<':
      return NumberTest.Less;
    case '<=':
      return NumberTest.LessEqual;
  }
}

function numberMatches(test: NumberTest, n: number, operand: number): boolean {
  switch (test) {
    case NumberTest.Never:
      return false;
    case NumberTest.Always:
      return true;
    case NumberTest.Equal:
      return n === operand;
    case NumberTest.NotEqual:
      return n !== operand;
    case NumberTest.Greater:
      return n > operand;
    // `>=` and `<=` are "not less" and "not greater", as `matchesCriterion`
    // orders two numbers — the same answer for every pair, NaN included.
    case NumberTest.GreaterEqual:
      return !(n < operand);
    case NumberTest.Less:
      return n < operand;
    case NumberTest.LessEqual:
      return !(n > operand);
  }
}

/** What a scan found: the first error in scan order, or the tallies. */
export type ColumnScan =
  | { error: FormulaValue }
  | {
      error: null;
      /** Positions satisfying every criterion. */
      hits: number;
      /** Sum of the numbers of `values` at those positions. */
      total: number;
      /** How many of those positions held a number in `values`. */
      numbers: number;
    };

/**
 * Scan `pairs` (each a column and the criterion its cells must satisfy), and
 * tally `values` at every position that satisfies all of them. Every column
 * must have the same length.
 */
export function scanColumns(
  pairs: ReadonlyArray<{ column: ColumnData; criterion: Criterion }>,
  values: ColumnData | null,
): ColumnScan {
  return tallyMasked(
    pairs.map(({ column, criterion }) => rowMask(column, criterion)),
    values,
  );
}

/** Row masks kept per column before the oldest are dropped (each is one bit per row). */
const MAX_KEPT_MASKS = 256;

/**
 * Which rows of `column` satisfy `criterion`, one bit per row (bit `i & 31`
 * of word `i >> 5`). Kept with the column, so the next formula with the same
 * criterion reuses it.
 */
function rowMask(column: ColumnData, criterion: Criterion): Uint32Array {
  const key = [
    column.offset,
    column.length,
    criterion.op,
    criterion.kind,
    String(criterion.number),
    criterion.text,
  ].join('\u0000');
  const kept = column.derived?.get(key);
  if (kept) {
    return kept;
  }
  const matches = (value: FormulaValue): boolean => matchesCriterion(value, criterion);
  const numbers = numberTest(criterion);
  const blank = matches(EMPTY_VALUE);
  const booleans = [matches({ type: 'boolean', value: false }), matches({ type: 'boolean', value: true })];
  const errors = ERROR_CODES.map((code) => matches(errorValue(code)));
  const { kinds, nums, ids, offset, length, strings } = column;
  // Per distinct text of the column: 0 not asked yet, 1 no match, 2 match.
  const texts = new Uint8Array(strings.length);
  const bits = new Uint32Array((length + 31) >> 5);
  for (let i = 0; i < length; i++) {
    const at = offset + i;
    const kind = kinds[at];
    let ok: boolean;
    if (kind === KIND_STRING) {
      const id = ids[at];
      texts[id] ||= matches({ type: 'string', value: strings[id] }) ? 2 : 1;
      ok = texts[id] === 2;
    } else if (kind === KIND_NUMBER) {
      ok = numberMatches(numbers, nums[at], criterion.number);
    } else if (kind === KIND_EMPTY) {
      ok = blank;
    } else if (kind === KIND_BOOLEAN) {
      ok = booleans[nums[at]];
    } else {
      ok = errors[ids[at]];
    }
    if (ok) {
      bits[i >> 5] |= 1 << (i & 31);
    }
  }
  if (column.derived) {
    if (column.derived.size >= MAX_KEPT_MASKS) {
      column.derived.clear();
    }
    column.derived.set(key, bits);
  }
  return bits;
}

/** The number of set bits in a 32-bit word. */
function popcount(word: number): number {
  let v = word - ((word >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Tally the rows set in every mask, visiting them in row order. */
function tallyMasked(masks: readonly Uint32Array[], values: ColumnData | null): ColumnScan {
  const first = masks[0];
  let hits = 0;
  let total = 0;
  let numbers = 0;
  for (let w = 0; w < first.length; w++) {
    let word = first[w];
    for (let k = 1; k < masks.length && word !== 0; k++) {
      word &= masks[k][w];
    }
    if (word === 0) {
      continue;
    }
    hits += popcount(word);
    if (!values) {
      continue;
    }
    const base = values.offset + (w << 5);
    while (word !== 0) {
      const lowest = word & -word;
      const at = base + (31 - Math.clz32(lowest));
      const kind = values.kinds[at];
      if (kind === KIND_NUMBER) {
        total += values.nums[at];
        numbers += 1;
      } else if (kind === KIND_ERROR) {
        return { error: errorValue(ERROR_CODES[values.ids[at]]) };
      }
      word ^= lowest;
    }
  }
  return { error: null, hits, total, numbers };
}
