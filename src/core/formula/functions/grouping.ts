// SPDX-License-Identifier: MIT
/**
 * `GROUPBY` and `PIVOTBY`: data put into groups by the values of its fields,
 * and what a function makes of each group, as a table with headers and totals.
 * `GROUPBY` is a `PIVOTBY` whose groups are all in rows.
 */
import type { DisplayLanguageId } from '../../workbook/display-language';
import {
  coerceToBoolean,
  flattenGrid,
  type FormulaValue,
  makeGrid,
  MAX_ARRAY_CELLS,
  numberValue,
  textValue,
  type ValueGrid,
} from '../value';
import { toNumber } from '../text-number';
import { type FnArg, type FnContext, type FnResult, functionGroup } from './contract';
import type { FunctionDef, LambdaValue } from './contract';
import { type Group, type GroupLine, type GroupOrder, groupRows, linesOf, sortGroups } from './groups';
import { boundedGrid, CALC_ERR, collectNumbers, DIV0_ERR, gridOf, gridOrScalar, NUM_ERR } from './helpers';
import { VALUE_ERR } from './helpers';
import { oneOf } from './lambdas';

const { defs, def } = functionGroup();

/** Values that all calls of the functions may be given together. */
const MAX_VALUES_GIVEN = 100_000_000;

const BLANK = textValue('');

/** Ends the work, with an error as the result. */
class Refusal extends Error {
  constructor(readonly value: FormulaValue) {
    super('No table can be made of this');
  }
}

function refuse(value: FormulaValue = VALUE_ERR): never {
  throw new Refusal(value);
}

/** The words in the result, which a workbook has in its language. */
interface Words {
  total: string;
  grandTotal: string;
  rowField: string;
  colField: string;
  value: string;
}
const WORDS: Record<DisplayLanguageId, Words> = {
  en: {
    total: 'Total',
    grandTotal: 'Grand Total',
    rowField: 'Row Field',
    colField: 'Column Field',
    value: 'Value',
  },
  ja: {
    total: '合計',
    grandTotal: '総計',
    rowField: '行フィールド',
    colField: '列フィールド',
    value: '値',
  },
};

/** The arguments of both functions, by what they are. */
interface Given {
  readonly rowFields?: FnArg;
  readonly colFields?: FnArg;
  readonly values: FnArg;
  readonly functions: FnArg;
  readonly headers?: FnArg;
  readonly rowTotals?: FnArg;
  readonly rowOrder?: FnArg;
  readonly colTotals?: FnArg;
  readonly colOrder?: FnArg;
  readonly filter?: FnArg;
  /** Whether each combination of the row fields is a group of its own, with no levels. */
  readonly isFlat?: FnArg;
  readonly relativeTo?: FnArg;
}

const isGiven = (arg: FnArg | undefined): arg is FnArg => arg !== undefined && !arg.isOmitted();

function readGrid(arg: FnArg): ValueGrid {
  const read = gridOf(arg);
  return read.ok ? read.grid : refuse(read.error);
}

/** Whole numbers, none when the argument is left out. */
function wholeNumbers(arg: FnArg | undefined): number[] {
  return !isGiven(arg)
    ? []
    : flattenGrid(readGrid(arg)).map((value) =>
        value.type === 'error' ? refuse(value) : Math.trunc(toNumber(value) ?? refuse()),
      );
}

/** A whole number from `least` to `most`, or null when the argument is left out. */
function optionIn(arg: FnArg | undefined, least: number, most: number): number | null {
  const numbers = wholeNumbers(arg);
  if (numbers.length === 0) {
    return null;
  }
  const [number] = numbers;
  return numbers.length > 1 || number < least || number > most ? refuse() : number;
}

// ----- The functions -----

interface Calculation {
  readonly lambda: LambdaValue;
  readonly label: FormulaValue;
}

interface Calculations {
  readonly list: readonly Calculation[];
  /** Whether each has rows of its own, and not columns. */
  readonly isDown: boolean;
  /** Whether the result says which is which. */
  readonly hasLabels: boolean;
}

const isLambda = (part: LambdaValue | FormulaValue): part is LambdaValue => 'call' in part;
const labelOf = (lambda: LambdaValue): FormulaValue => textValue(lambda.name ?? 'CUSTOM');

/** `SUM`, a `LAMBDA`, or several with `HSTACK` or `VSTACK`, and beside or below them the labels they are to have. */
function calculationsOf(arg: FnArg): Calculations {
  const parts = arg.lambdas?.() ?? refuse();
  const isDown = parts.length > 1 && !(parts.length === 2 && !parts[1].some(isLambda));
  const lines = isDown
    ? parts.map(([first, second]) => [first, second])
    : parts[0].map((first, i) => [first, parts[1]?.[i]]);
  if (isDown && parts[0].length > 2) {
    return refuse();
  }
  const list = lines.map(([lambda, label]) => {
    if (!lambda || !isLambda(lambda) || (label && isLambda(label))) {
      return refuse(lambda && !isLambda(lambda) && lambda.type === 'error' ? lambda : VALUE_ERR);
    }
    return { lambda, label: label ?? labelOf(lambda) };
  });
  return { list, isDown, hasLabels: list.length > 1 || lines[0][1] !== undefined };
}

// ----- The data -----

/** The data by columns, without its headers. */
interface Data {
  readonly rowFields: ReadonlyArray<readonly FormulaValue[]>;
  readonly colFields: ReadonlyArray<readonly FormulaValue[]>;
  readonly values: ReadonlyArray<readonly FormulaValue[]>;
  /** The rows to be counted, by their place. */
  readonly rows: number[];
  /** The names of the fields and the values, for a result that shows them. */
  readonly names: { row: FormulaValue[]; col: FormulaValue[]; value: FormulaValue[] } | null;
}

function dataOf(given: Given, calculations: Calculations, words: Words): Data {
  const values = readGrid(given.values);
  const [rowFields, colFields] = [given.rowFields, given.colFields].map((arg) =>
    isGiven(arg) ? readGrid(arg) : null,
  );
  if (!rowFields && !colFields) {
    return refuse();
  }
  const filter = isGiven(given.filter) ? readGrid(given.filter) : null;
  if (
    [rowFields, colFields, filter].some((grid) => grid && grid.rows !== values.rows) ||
    (filter?.cols ?? 1) > 1
  ) {
    return refuse();
  }
  const mode = optionIn(given.headers, 0, 3);
  const hasHeaders =
    mode === null
      ? values.cells[0][0].type === 'string' && values.cells[1]?.[0].type === 'number'
      : mode === 1 || mode === 3;
  const hasLevels = (!calculations.isDown && calculations.list.length > 1) || (colFields?.cols ?? 0) > 1;
  const showsNames = mode === null ? hasHeaders && hasLevels : mode >= 2;
  const from = hasHeaders ? 1 : 0;
  const columns = (grid: ValueGrid | null): FormulaValue[][] =>
    Array.from({ length: grid?.cols ?? 0 }, (_, c) => grid!.cells.slice(from).map((line) => line[c]));
  const names = (grid: ValueGrid | null, word: string): FormulaValue[] =>
    Array.from({ length: grid?.cols ?? 0 }, (_, c) =>
      hasHeaders ? grid!.cells[0][c] : textValue(`${word} ${c + 1}`),
    );
  const rows = Array.from({ length: values.rows - from }, (_, row) => row).filter((row) => {
    const include = filter?.cells[row + from][0];
    return include?.type === 'error' ? refuse(include) : !include || (coerceToBoolean(include) ?? refuse());
  });
  return {
    rowFields: columns(rowFields),
    colFields: columns(colFields),
    values: columns(values),
    rows: rows.length > 0 ? rows : refuse(CALC_ERR),
    names: showsNames
      ? {
          row: names(rowFields, words.rowField),
          col: names(colFields, words.colField),
          value: names(values, words.value),
        }
      : null,
  };
}

// ----- What the functions make of the groups -----

/** One result for each group: a function of one of the value columns. */
interface Output {
  readonly calculation: Calculation;
  readonly value: number;
}

/** What {@link Results} takes as the whole that a group is a part of, by the number of `relative_to`. */
type RelativeTo = 0 | 1 | 2 | 3 | 4;

/** The values of the rows that a row group and a column group have in common, and what a function makes of them. */
class Results {
  /** The column group of each row of the data, the innermost one. */
  private readonly columnOf = new Map<number, Group>();
  private readonly shared = new Map<Group, Map<Group, number[]>>();
  private readonly grids = new WeakMap<readonly number[], ValueGrid[]>();
  private readonly sums = new WeakMap<ValueGrid, FormulaValue>();
  private given = 0;

  constructor(
    private readonly data: Data,
    private readonly rowsAll: Group,
    private readonly colsAll: Group,
    private readonly relativeTo: RelativeTo,
  ) {
    for (const { group } of linesOf(colsAll, { depth: 0, isFirst: false })) {
      group.rows.forEach((row) => this.columnOf.set(row, group));
    }
  }

  /** What the function makes of the rows in both groups; an empty text when there are none. */
  of(row: Group, col: Group, { calculation: { lambda }, value }: Output): FormulaValue {
    const rows = this.rowsIn(row, col);
    if (rows.length === 0) {
      return BLANK;
    }
    const part = this.gridOf(rows, value);
    // Of the functions with a name, only those that need a second array get one: `ARRAYTOTEXT` has another use for it.
    if (lambda.least < 2 && (lambda.name !== undefined || lambda.most < 2)) {
      this.count(part.rows);
      return oneOf(lambda.call([part]));
    }
    const whole = this.gridOf(this.whole(row, col), value);
    if (lambda.name === 'PERCENTOF') {
      return shareOf(this.sumOf(part), this.sumOf(whole));
    }
    this.count(part.rows + whole.rows);
    return oneOf(lambda.call([part, whole]));
  }

  private whole(row: Group, col: Group): readonly number[] {
    switch (this.relativeTo) {
      case 0:
        return col.rows;
      case 1:
        return row.rows;
      case 2:
        return this.data.rows;
      case 3:
        return this.rowsIn(row, col.parent ?? col);
      case 4:
        return this.rowsIn(row.parent ?? row, col);
    }
  }

  private rowsIn(row: Group, col: Group): readonly number[] {
    if (col === this.colsAll || row === this.rowsAll) {
      return col === this.colsAll ? row.rows : col.rows;
    }
    let byColumn = this.shared.get(row);
    if (!byColumn) {
      byColumn = new Map();
      this.shared.set(row, byColumn);
      for (const place of row.rows) {
        for (let at: Group | null = this.columnOf.get(place)!; at && at !== this.colsAll; at = at.parent) {
          const rows = byColumn.get(at);
          if (rows) rows.push(place);
          else byColumn.set(at, [place]);
        }
      }
    }
    return byColumn.get(col) ?? [];
  }

  private gridOf(rows: readonly number[], value: number): ValueGrid {
    let grids = this.grids.get(rows);
    if (!grids) {
      grids = [];
      this.grids.set(rows, grids);
    }
    return (grids[value] ??= makeGrid(rows.map((row) => [this.data.values[value][row]])));
  }

  private sumOf(grid: ValueGrid): FormulaValue {
    let sum = this.sums.get(grid);
    if (!sum) {
      this.count(grid.rows);
      sum = sumOfGrid(grid);
      this.sums.set(grid, sum);
    }
    return sum;
  }

  private count(values: number): void {
    this.given += values;
    if (this.given > MAX_VALUES_GIVEN) {
      refuse(NUM_ERR);
    }
  }
}

/** The sum of the numbers in an array, or the first error in it. */
function sumOfGrid(grid: ValueGrid): FormulaValue {
  let sum = 0;
  for (const value of flattenGrid(grid)) {
    if (value.type === 'error') {
      return value;
    }
    sum += value.type === 'number' ? value.value : 0;
  }
  return numberValue(sum);
}

function shareOf(part: FormulaValue, whole: FormulaValue): FormulaValue {
  if (part.type !== 'number' || whole.type !== 'number') {
    return part.type === 'number' ? whole : part;
  }
  return whole.value === 0 ? DIV0_ERR : numberValue(part.value / whole.value);
}

// ----- The table -----

/** What each group has a column for: every value, every function, or the functions one for each value. */
function outputsOf({ list, isDown }: Calculations, values: number): Output[][] {
  const places = Array.from({ length: values }, (_, value) => value);
  if (isDown || list.length === 1) {
    return list.map((calculation) => places.map((value) => ({ calculation, value })));
  }
  return values === 1 || values === list.length
    ? [list.map((calculation, i) => ({ calculation, value: values === 1 ? 0 : i }))]
    : refuse();
}

/** The order of the groups by the `sort_order` argument: numbers of fields, or one of an output, a minus for the largest first. */
function orderOf(
  arg: FnArg | undefined,
  fields: number,
  outputs: readonly Output[],
  resultOf: (group: Group, output: Output) => FormulaValue,
): GroupOrder {
  const numbers = wholeNumbers(arg);
  const isOutput = numbers.length === 1 && Math.abs(numbers[0]) > fields;
  if (numbers.some((number) => number === 0 || Math.abs(number) > fields + (isOutput ? outputs.length : 0))) {
    return refuse();
  }
  const order = (number: number): 1 | -1 => (number < 0 ? -1 : 1);
  if (isOutput) {
    const output = outputs[Math.abs(numbers[0]) - fields - 1];
    return { by: 'value', order: order(numbers[0]), valueOf: (group) => resultOf(group, output) };
  }
  return {
    by: 'fields',
    fields: numbers.map((number) => ({ field: Math.abs(number) - 1, order: order(number) })),
  };
}

/** One side of the table: its lines, and what stands at the head of each. */
interface Side {
  readonly lines: readonly GroupLine[];
  readonly heads: ReadonlyArray<readonly FormulaValue[]>;
}

function sideOf(all: Group, fields: number, totalDepth: number, words: Words): Side {
  const depth = Math.abs(totalDepth);
  const lines = linesOf(all, { depth, isFirst: totalDepth < 0 });
  const total = textValue(depth > 1 ? words.grandTotal : words.total);
  return {
    lines,
    heads: lines.map(({ group, isTotal }) => {
      const head = isTotal && group === all ? [total] : group.keys;
      return [...head, ...Array.from({ length: fields - head.length }, () => BLANK)];
    }),
  };
}

function tableOf(given: Given, ctx: FnContext): FnResult {
  const words = WORDS[ctx.displayLanguage];
  const calculations = calculationsOf(given.functions);
  const data = dataOf(given, calculations, words);
  const { rowFields, colFields, names } = data;
  const isFlat = optionIn(given.isFlat, 0, 1) === 1;
  const depthIn = (arg: FnArg | undefined, fields: number): number => {
    const most = Math.max(1, isFlat ? 1 : fields);
    return optionIn(arg, -most, most) ?? 1;
  };
  const [rowDepth, colDepth] = [
    depthIn(given.rowTotals, rowFields.length),
    depthIn(given.colTotals, colFields.length),
  ];
  const relativeTo = (optionIn(given.relativeTo, 0, 4) ?? 0) as RelativeTo;

  const [rowsAll, colsAll] = [
    groupRows(data.rows, rowFields, isFlat),
    groupRows(data.rows, colFields, false),
  ];
  const results = new Results(data, rowsAll, colsAll, relativeTo);
  const outputs = outputsOf(calculations, data.values.length);
  const [first] = outputs;
  sortGroups(
    rowsAll,
    orderOf(given.rowOrder, rowFields.length, first, (group, output) => results.of(group, colsAll, output)),
  );
  sortGroups(
    colsAll,
    orderOf(given.colOrder, colFields.length, first, (group, output) => results.of(rowsAll, group, output)),
  );
  const [rows, cols] = [
    sideOf(rowsAll, rowFields.length, rowDepth, words),
    sideOf(colsAll, colFields.length, colDepth, words),
  ];
  const { isDown, hasLabels, list } = calculations;
  const isLabelled = isDown && hasLabels;
  const width = rowFields.length + (isLabelled ? 1 : 0);
  if (rows.lines.length * outputs.length * (width + cols.lines.length * first.length) > MAX_ARRAY_CELLS) {
    return NUM_ERR;
  }

  const blanks = Array.from({ length: width }, () => BLANK);
  const across = (cell: (line: number, output: number) => FormulaValue): FormulaValue[] =>
    cols.lines.flatMap((_, line) => first.map((_output, output) => cell(line, output)));
  const cells: FormulaValue[][] = [];
  if (names && colFields.length > 0) {
    cells.push([...blanks, ...across((line, i) => names.col[line * first.length + i] ?? BLANK)]);
  }
  colFields.forEach((_field, field) => cells.push([...blanks, ...across((line) => cols.heads[line][field])]));
  if (hasLabels && !isDown) {
    cells.push([...blanks, ...across((_line, i) => first[i].calculation.label)]);
  }
  if (names) {
    cells.push([
      ...names.row,
      ...(isLabelled ? [BLANK] : []),
      ...across((_line, i) => names.value[first[i].value]),
    ]);
  }
  rows.lines.forEach(({ group }, at) => {
    outputs.forEach((own, i) => {
      cells.push([
        ...rows.heads[at],
        ...(isLabelled ? [list[i].label] : []),
        ...across((line, output) => results.of(group, cols.lines[line].group, own[output])),
      ]);
    });
  });
  return gridOrScalar(boundedGrid(cells));
}

/** {@link tableOf}, or the error that kept it from being made. */
function table(given: Given, ctx: FnContext): FnResult {
  try {
    return tableOf(given, ctx);
  } catch (error) {
    if (error instanceof Refusal) {
      return error.value;
    }
    throw error;
  }
}

def({
  name: 'GROUPBY',
  minArgs: 3,
  maxArgs: 8,
  signature:
    'GROUPBY(row_fields, values, function, [field_headers], [total_depth], [sort_order], [filter_array], [field_relationship])',
  example: '=GROUPBY(A1:A20, C1:C20, SUM)',
  category: 'arrays',
  dynamic: true,
  call: ([rowFields, values, functions, headers, rowTotals, rowOrder, filter, isFlat], ctx) =>
    table({ rowFields, values, functions, headers, rowTotals, rowOrder, filter, isFlat }, ctx),
});

def({
  name: 'PIVOTBY',
  minArgs: 4,
  maxArgs: 11,
  signature:
    'PIVOTBY(row_fields, col_fields, values, function, [field_headers], [row_total_depth], [row_sort_order], [col_total_depth], [col_sort_order], [filter_array], [relative_to])',
  example: '=PIVOTBY(A1:A20, B1:B20, C1:C20, SUM)',
  category: 'arrays',
  dynamic: true,
  call: (args, ctx) => {
    const [rowFields, colFields, values, functions, headers, rowTotals] = args;
    const [rowOrder, colTotals, colOrder, filter, relativeTo] = args.slice(6);
    return table(
      {
        ...{ rowFields, colFields, values, functions, headers, rowTotals },
        ...{ rowOrder, colTotals, colOrder, filter, relativeTo },
      },
      ctx,
    );
  },
});

def({
  name: 'PERCENTOF',
  minArgs: 2,
  maxArgs: 2,
  signature: 'PERCENTOF(data_subset, data_all)',
  example: '=PERCENTOF(B2:B5, B2:B20)',
  category: 'math',
  call: (args) => {
    const [part, whole] = args.map((arg) => {
      const numbers: number[] = [];
      return collectNumbers(arg, numbers) ?? numberValue(numbers.reduce((sum, number) => sum + number, 0));
    });
    return shareOf(part, whole);
  },
});

export const GROUPING_FUNCTIONS: readonly FunctionDef[] = defs;
