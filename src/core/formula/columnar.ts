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
 * those against the data once, not once per formula. Formulas that each ask
 * for another value find its rows in `row-groups.ts` instead.
 *
 * `tests/core/formula/columnar.test.ts` checks the agreement on random data.
 */
import { valueIn } from './column-grid';
import { type Criterion, matchesCriterion } from './criteria';
import { countBelow } from './in-order';
import type { RowGroup } from './row-groups';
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
} from './value';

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

function numberMatches(test: NumberTest, n: number, { number: operand, same }: Criterion): boolean {
  switch (test) {
    case NumberTest.Never:
      return false;
    case NumberTest.Always:
      return true;
    case NumberTest.Equal:
      return n >= same.low && n <= same.high;
    case NumberTest.NotEqual:
      return !(n >= same.low && n <= same.high);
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
      /** How many of those positions held a number in `values`, and the lowest and highest of them. */
      numbers: number;
      low: number;
      high: number;
    };

/** A column and the criterion its cells must satisfy. */
interface ColumnPair {
  column: ColumnData;
  criterion: Criterion;
}

/**
 * Scan `pairs`, and tally `values` at every position that satisfies all of
 * them. Every column must have the same length.
 *
 * The rows are found from the masks of the pairs, or, when one of the criteria
 * asks for a value that few rows have and its mask is not there already, by
 * going through those rows alone. `COUNTIF(B:B,">"&B2)`, a rank, is read off
 * the numbers in order.
 */
export function scanColumns(pairs: readonly ColumnPair[], values: ColumnData | null): ColumnScan {
  const masks = pairs.map(({ column, criterion }) => column.notes?.masks.get(maskKey(column, criterion)));
  return (
    (masks.includes(undefined) ? tallyFewest(pairs, masks, values) : null) ??
    (pairs.length === 1 && !masks[0] && !values ? countInOrder(pairs[0]) : null) ??
    tallyMasked(
      pairs.map(({ column, criterion }, i) => masks[i] ?? rowMask(column, criterion)),
      values,
    )
  );
}

/** The scan through the rows that hold the value the fewest rows do, or null when that is no less work. */
function tallyFewest(
  pairs: readonly ColumnPair[],
  masks: ReadonlyArray<Uint32Array | undefined>,
  values: ColumnData | null,
): ColumnScan | null {
  let few: { group: RowGroup; at: number } | null = null;
  for (const [at, { column, criterion }] of pairs.entries()) {
    const group = masks[at] ? null : column.notes?.groupsFrom(column.offset).find(column, criterion);
    if (group && (!few || group.count < few.group.count)) {
      few = { group, at };
    }
  }
  const { length } = pairs[0].column;
  if (!few) {
    return null;
  }
  const { group, at } = few;
  if (pairs.length === 1) {
    return group.tally(length, values);
  }
  if (group.count > length / 4) {
    return null;
  }
  const others = pairs.flatMap((pair, i) => (i === at ? [] : [rowTest(pair, masks[i])]));
  return group.tallyWhere(length, values, (row) => others.every((test) => test(row)));
}

/** How many numbers are above or below another, or null for any other criterion. */
function countInOrder({ column, criterion: { op, kind, number } }: ColumnPair): ColumnScan | null {
  // Beside a number, nothing but a number has an order.
  const ordered =
    kind === 'number' && op !== '=' && op !== '<>' ? column.notes?.numbersInOrder(column) : null;
  if (!ordered) {
    return null;
  }
  const below = countBelow(ordered, number, op === '<=' || op === '>');
  const hits = op === '<' || op === '<=' ? below : ordered.length - below;
  return { error: null, hits, total: 0, numbers: 0, low: Infinity, high: -Infinity };
}

/** Whether one row satisfies a criterion, from its mask when there is one. */
function rowTest({ column, criterion }: ColumnPair, mask: Uint32Array | undefined): (row: number) => boolean {
  if (mask) {
    return (row) => (mask[row >> 5] & (1 << (row & 31))) !== 0;
  }
  const { kinds, nums, ids, offset, strings } = column;
  const numbers = numberTest(criterion);
  const texts = new Map<number, boolean>();
  return (row) => {
    const at = offset + row;
    if (kinds[at] === KIND_NUMBER) {
      return numberMatches(numbers, nums[at], criterion);
    }
    if (kinds[at] !== KIND_STRING) {
      return matchesCriterion(valueIn(column, row), criterion);
    }
    let known = texts.get(ids[at]);
    if (known === undefined) {
      known = matchesCriterion({ type: 'string', value: strings[ids[at]] }, criterion);
      texts.set(ids[at], known);
    }
    return known;
  };
}

/** Row masks kept per column before the oldest are dropped (each is one bit per row). */
const MAX_KEPT_MASKS = 256;

/** What a mask is kept under: the rows it covers and the criterion. */
const maskKey = ({ offset, length }: ColumnData, { op, kind, number, text }: Criterion): string =>
  [offset, length, op, kind, String(number), text].join('\u0000');

/**
 * Which rows of `column` satisfy `criterion`, one bit per row (bit `i & 31`
 * of word `i >> 5`). Kept with the column, so the next formula with the same
 * criterion reuses it.
 */
function rowMask(column: ColumnData, criterion: Criterion): Uint32Array {
  const matches = (value: FormulaValue): number => Number(matchesCriterion(value, criterion));
  const numbers = numberTest(criterion);
  const blank = matches(EMPTY_VALUE);
  const booleans = [matches({ type: 'boolean', value: false }), matches({ type: 'boolean', value: true })];
  const errors = ERROR_CODES.map((code) => matches(errorValue(code)));
  const { kinds, nums, ids, offset, length, strings } = column;
  // Per distinct text of the column: 1 for a match, 0 for none, 2 while not asked yet.
  const texts = new Uint8Array(strings.length).fill(2);
  const bits = new Uint32Array((length + 31) >> 5);
  for (let word = 0, at = offset; word < bits.length; word++) {
    const from = at;
    const end = Math.min(at + 32, offset + length);
    // The rows that hold a number, which are compared together after the others.
    let ofNumbers = 0;
    let set = 0;
    for (let k = 0; at < end; at++, k++) {
      const kind = kinds[at];
      if (kind === KIND_NUMBER) {
        ofNumbers |= 1 << k;
      } else if (kind === KIND_STRING) {
        const id = ids[at];
        if (texts[id] === 2) {
          texts[id] = matches({ type: 'string', value: strings[id] });
        }
        set |= texts[id] << k;
      } else {
        set |=
          (kind === KIND_EMPTY ? blank : kind === KIND_BOOLEAN ? booleans[nums[at]] : errors[ids[at]]) << k;
      }
    }
    if (ofNumbers !== 0) {
      set |= numberBits(nums, from, end, numbers, criterion) & ofNumbers;
    }
    bits[word] = set;
  }
  if (column.notes) {
    const { masks } = column.notes;
    if (masks.size >= MAX_KEPT_MASKS) {
      masks.clear();
    }
    masks.set(maskKey(column, criterion), bits);
  }
  return bits;
}

/**
 * What comparing up to 32 numbers with that of a criterion gives, one bit each. Every
 * comparison has its own plain loop: with the one to make chosen in each row,
 * a million rows take several times as long.
 */
function numberBits(
  nums: Float64Array,
  from: number,
  end: number,
  test: NumberTest,
  { number: operand, same: { low, high } }: Criterion,
): number {
  let set = 0;
  switch (test) {
    case NumberTest.Never:
      return 0;
    case NumberTest.Always:
      return -1;
    case NumberTest.Equal:
    case NumberTest.NotEqual:
      for (let k = 0, at = from; at < end; at++, k++) {
        set |= (Number(nums[at] >= low) & Number(nums[at] <= high)) << k;
      }
      return test === NumberTest.Equal ? set : ~set;
    case NumberTest.Greater:
    case NumberTest.LessEqual:
      for (let k = 0, at = from; at < end; at++, k++) {
        set |= Number(nums[at] > operand) << k;
      }
      return test === NumberTest.Greater ? set : ~set;
    case NumberTest.Less:
    case NumberTest.GreaterEqual:
      for (let k = 0, at = from; at < end; at++, k++) {
        set |= Number(nums[at] < operand) << k;
      }
      return test === NumberTest.Less ? set : ~set;
  }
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
  let low = Infinity;
  let high = -Infinity;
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
        const value = values.nums[at];
        total += value;
        numbers += 1;
        if (value < low) low = value;
        if (value > high) high = value;
      } else if (kind === KIND_ERROR) {
        return { error: errorValue(ERROR_CODES[values.ids[at]]) };
      }
      word ^= lowest;
    }
  }
  return { error: null, hits, total, numbers, low, high };
}
