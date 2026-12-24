// SPDX-License-Identifier: MIT
/**
 * Functions that take one value per argument, such as `INT` or `FIND`.
 *
 * Given a range or an array, such a function is worked out once per cell, as
 * a comparison is, and gives an array of the same shape. That is what lets
 * `FILTER(A1:A9, ISNUMBER(SEARCH("x", A1:A9)))` keep the rows with an x.
 * Several ranges must have one shape; a single value goes with every cell.
 * An argument that is a list, as the holidays of `WORKDAY`, is read whole.
 */
import {
  booleanValue,
  coerceToBoolean,
  coerceToNumber,
  coerceToText,
  EMPTY_VALUE,
  type FormulaValue,
  makeGrid,
  MAX_TEXT_LENGTH,
  numberValue,
  textValue,
  type ValueGrid,
} from '../value';
import { type FnArg, type FnResult, type FunctionDef, functionGroup } from './contract';
import { CALC_ERR, collectNumbers, collectValues, VALUE_ERR } from './helpers';

/** How an argument is read. An error in any but a `value` is the result. */
interface Reads {
  number: number;
  text: string;
  boolean: boolean;
  /** The value as it is, an error included. */
  value: FormulaValue;
  /** The dates of a range, an array or a value, read once and not cell by cell; other text is an error. */
  dates: readonly number[];
  /** Every number, likewise, from the smallest to the largest. */
  ordered: readonly number[];
  /** Every text that is not empty, likewise. */
  texts: readonly string[];
}

type Kind = keyof Reads;
const READ_WHOLE: ReadonlySet<Kind> = new Set<Kind>(['dates', 'ordered', 'texts']);
/** An argument that can be left out ends in `?`, and is then `undefined`. */
type Taken = Kind | `${Kind}?`;
type Read<K> = K extends `${infer R extends Kind}?`
  ? Reads[R] | undefined
  : K extends Kind
    ? Reads[K]
    : never;

/** What such a function gives: a plain value, or an error. */
type Outcome = number | string | boolean | FormulaValue;

interface ValueFunction<K extends readonly Taken[]> {
  readonly name: string;
  readonly signature: string;
  readonly example: string;
  readonly category: FunctionDef['category'];
  readonly takes: K;
  readonly apply: (...values: { -readonly [I in keyof K]: Read<K[I]> }) => Outcome;
}

/** {@link functionGroup} for functions that take one value per argument. */
export function valueFunctionGroup(): {
  defs: FunctionDef[];
  def: <const K extends readonly Taken[]>(entry: ValueFunction<K>) => void;
} {
  const { defs, def } = functionGroup();
  return {
    defs,
    def: ({ takes, apply, ...entry }) => {
      const kinds = takes.map((taken) => taken.replace('?', '') as Kind);
      const required = takes.filter((taken) => !taken.endsWith('?')).length;
      const run = apply as (...values: unknown[]) => Outcome;
      def({
        ...entry,
        minArgs: required,
        maxArgs: takes.length,
        dynamic: true,
        spreadsOver: (argument) => !READ_WHOLE.has(kinds[argument]),
        // `FN(a,,c)`: nothing for an argument that can be left out, a blank for one that cannot.
        call: (args) =>
          overCells(
            args.map((arg, i) => operandOf(arg, kinds[i]) ?? (i < required ? EMPTY_VALUE : undefined)),
            (values) => applyTo(run, kinds, values),
          ),
      });
    },
  };
}

/** A list read whole: it goes with every cell, as a single value does. */
class Whole {
  constructor(readonly list: readonly (number | string)[]) {}
}

/** What goes into one calculation: nothing for an argument left empty. */
type Single = FormulaValue | Whole | undefined;
type Operand = Single | ValueGrid;

const isCells = (operand: Operand): operand is ValueGrid =>
  operand !== undefined && (operand as ValueGrid).cells !== undefined;

function operandOf(arg: FnArg, kind: Kind): Operand {
  if (arg.isOmitted()) {
    return undefined;
  }
  if (kind === 'ordered') {
    return orderedOf(arg);
  }
  if (kind === 'dates' || kind === 'texts') {
    const values: FormulaValue[] = [];
    const error = collectValues([arg], values) ?? values.find((value) => value.type === 'error');
    if (error) {
      return error;
    }
    const read: (value: FormulaValue) => number | string | null =
      kind === 'dates' ? coerceToNumber : coerceToText;
    const list = values.filter((value) => coerceToText(value) !== '').map(read);
    return list.includes(null) ? VALUE_ERR : new Whole(list as Array<number | string>);
  }
  const read = arg.grid();
  if (!read.ok) {
    return read.error;
  }
  const { grid } = read;
  return grid.rows === 1 && grid.cols === 1 ? grid.cells[0][0] : grid;
}

/** The numbers of a range in order, kept with its cells: a column of ranks or percentiles reads one range. */
const orderedLists = new WeakMap<ValueGrid, Whole>();

function orderedOf(arg: FnArg): Operand {
  const read = arg.grid();
  const known = read.ok && orderedLists.get(read.grid);
  if (known) {
    return known;
  }
  const numbers: number[] = [];
  const error = collectNumbers(arg, numbers);
  if (error) {
    return error;
  }
  const ordered = new Whole(numbers.sort((a, b) => a - b));
  if (read.ok) {
    orderedLists.set(read.grid, ordered);
  }
  return ordered;
}

/** `once` for the one value of every operand, or for each cell of those that have several. */
function overCells(
  operands: readonly Operand[],
  once: (values: readonly Single[]) => FormulaValue,
): FnResult {
  const shape = operands.find(isCells);
  if (!shape) {
    return once(operands as readonly Single[]);
  }
  const { rows, cols } = shape;
  if (operands.some((operand) => isCells(operand) && (operand.rows !== rows || operand.cols !== cols))) {
    return VALUE_ERR;
  }
  if (rows === 0 || cols === 0) {
    return CALC_ERR;
  }
  const cells: FormulaValue[][] = [];
  for (let r = 0; r < rows; r++) {
    const line: FormulaValue[] = [];
    for (let c = 0; c < cols; c++) {
      line.push(once(operands.map((operand) => (isCells(operand) ? operand.cells[r][c] : operand))));
    }
    cells.push(line);
  }
  return makeGrid(cells);
}

function applyTo(
  apply: (...values: unknown[]) => Outcome,
  kinds: readonly Kind[],
  values: readonly Single[],
): FormulaValue {
  const read: unknown[] = [];
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const kind = kinds[i];
    if (value === undefined || kind === 'value') {
      read.push(value);
      continue;
    }
    if (value instanceof Whole) {
      read.push(value.list);
      continue;
    }
    if (value.type === 'error') {
      return value;
    }
    const plain =
      kind === 'number'
        ? coerceToNumber(value)
        : kind === 'text'
          ? coerceToText(value)
          : coerceToBoolean(value);
    if (plain === null) {
      return VALUE_ERR;
    }
    read.push(plain);
  }
  return outcomeValue(apply(...read));
}

function outcomeValue(outcome: Outcome): FormulaValue {
  switch (typeof outcome) {
    case 'number':
      return numberValue(outcome === 0 ? 0 : outcome); // never -0
    case 'string':
      return outcome.length > MAX_TEXT_LENGTH ? VALUE_ERR : textValue(outcome);
    case 'boolean':
      return booleanValue(outcome);
    default:
      return outcome;
  }
}
