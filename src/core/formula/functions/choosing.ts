// SPDX-License-Identifier: MIT
/**
 * Functions that give one of their own arguments, chosen by the others:
 * `IF`, `IFS`, `SWITCH` and `CHOOSE`.
 *
 * For one condition only the chosen argument is evaluated, since the others
 * may well be errors, and it comes back whole: `IF(A1, B1:B9, C1:C9)` is a
 * range. For a range or an array of conditions the choice is made once per
 * cell, and gives the cell at the same place of the chosen argument.
 */
import {
  booleanValue,
  coerceToBoolean,
  EMPTY_VALUE,
  errorValue,
  type FormulaValue,
  numberValue,
  type ValueGrid,
  valuesEqual,
} from '../value';
import { cellAt, overCells } from '../spread';
import { toNumber } from '../text-number';
import { EACH, type FunctionDef, functionGroup } from './contract';
import { NA_ERR, scannedGrid, VALUE_ERR, wholeOf } from './helpers';
import { columnIf } from './whole-columns';

const { defs, def } = functionGroup();

/**
 * How a function chooses: the index of the argument it gives, or a value when
 * it gives none of them. `valueOf` reads the arguments that decide.
 */
type Choose = (valueOf: (argument: number) => FormulaValue, count: number) => number | FormulaValue;

/** The same worked out for whole columns; null when the arguments are of another shape. */
type OverColumns = (values: ReadonlyArray<ValueGrid | FormulaValue>) => ValueGrid | null;

/** A `call` that gives the argument `choose` picks, and the cells which that one names. */
const choosing = (choose: Choose, overColumns?: OverColumns): Pick<FunctionDef, 'call' | 'areas'> => ({
  call: chosenValue(choose, overColumns),
  areas: (args) => {
    let several = false;
    const chosen = choose((i) => {
      several ||= args[i].isSingle?.() === false;
      return several ? EMPTY_VALUE : args[i].value();
    }, args.length);
    return several || typeof chosen !== 'number' ? null : (args[chosen].areas?.() ?? null);
  },
});

function chosenValue(choose: Choose, overColumns?: OverColumns): FunctionDef['call'] {
  return (args) => {
    let several = false;
    const once = choose((i) => {
      // One with several cells ends this try; nothing after it is evaluated.
      several ||= args[i].isSingle?.() === false;
      return several ? EMPTY_VALUE : args[i].value();
    }, args.length);
    if (!several) {
      return typeof once === 'number' ? wholeOf(args[once]) : once;
    }
    const values = args.map((arg) => {
      const read = scannedGrid(arg);
      return read.ok ? read.grid : read.error;
    });
    return (
      overColumns?.(values) ??
      overCells(values, (row, col) => {
        const chosen = choose((i) => cellAt(values[i], row, col), args.length);
        const value = typeof chosen === 'number' ? cellAt(values[chosen], row, col) : chosen;
        // An array holds 0 for a blank cell, as conventional spreadsheets have it.
        return value.type === 'empty' ? numberValue(0) : value;
      })
    );
  };
}

/** Whether a condition holds, or the error it gives instead. */
function holds(condition: FormulaValue): boolean | FormulaValue {
  return condition.type === 'error' ? condition : (coerceToBoolean(condition) ?? VALUE_ERR);
}

def({
  name: 'IF',
  minArgs: 2,
  maxArgs: 3,
  signature: 'IF(condition, then, else)',
  example: '=IF(A1>10, "big", "small")',
  category: 'logical',
  dynamic: true,
  spreadsOver: EACH,
  ...choosing((valueOf, count) => {
    const truth = holds(valueOf(0));
    if (typeof truth !== 'boolean') {
      return truth;
    }
    return truth ? 1 : count > 2 ? 2 : booleanValue(false);
  }, columnIf),
});

/** A call whose arguments do not come in the pairs the function reads. */
const ARG_COUNT_ERR = errorValue('#ERROR!');

def({
  name: 'IFS',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'IFS(condition1, value1, [condition2, value2], …)',
  example: '=IFS(A1>=80, "A", A1>=60, "B", TRUE, "C")',
  category: 'logical',
  dynamic: true,
  spreadsOver: EACH,
  ...choosing((valueOf, count) => {
    if (count % 2 !== 0) {
      return ARG_COUNT_ERR;
    }
    // Conditions are read in order and stop at the first true one.
    for (let i = 0; i < count; i += 2) {
      const truth = holds(valueOf(i));
      if (typeof truth !== 'boolean') {
        return truth;
      }
      if (truth) {
        return i + 1;
      }
    }
    return NA_ERR;
  }),
});

def({
  name: 'SWITCH',
  minArgs: 3,
  maxArgs: Infinity,
  signature: 'SWITCH(expression, value1, result1, [value2, result2], …, [default])',
  example: '=SWITCH(A1, 1, "Mon", 2, "Tue", "other")',
  category: 'logical',
  dynamic: true,
  spreadsOver: EACH,
  ...choosing((valueOf, count) => {
    const subject = valueOf(0);
    if (subject.type === 'error') {
      return subject;
    }
    // Matching is the lookups' equality (`valuesEqual`): text ignores case,
    // a number never equals text, and a blank equals "".
    let i = 1;
    for (; i + 1 < count; i += 2) {
      const candidate = valueOf(i);
      if (candidate.type === 'error') {
        return candidate;
      }
      if (valuesEqual(subject, candidate)) {
        return i + 1;
      }
    }
    // An argument left over after the pairs is the default.
    return i < count ? i : NA_ERR;
  }),
});

def({
  name: 'CHOOSE',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'CHOOSE(index_num, value1, [value2], …)',
  example: '=CHOOSE(A1, "low", "middle", "high")',
  category: 'lookup',
  dynamic: true,
  spreadsOver: EACH,
  ...choosing((valueOf, count) => {
    const index = valueOf(0);
    if (index.type === 'error') {
      return index;
    }
    const chosen = Math.trunc(toNumber(index) ?? 0);
    return chosen >= 1 && chosen < count ? chosen : VALUE_ERR;
  }),
});

export const CHOOSING_FUNCTIONS: readonly FunctionDef[] = defs;
