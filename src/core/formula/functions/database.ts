// SPDX-License-Identifier: MIT
/**
 * Functions of a table with headings, that take the rows a second table asks for.
 *
 * The criteria have headings as well. A row is taken when it meets every
 * condition of one line under them: conditions beside one another all have
 * to hold, and lines below one another are alternatives.
 */
import { type Criterion, matchesCriterion, parseCriterion } from '../criteria';

import { coerceToText, foldCase, type FormulaValue, numberValue, type ValueGrid } from '../value';
import { type FnArg, type FunctionDef, functionGroup } from './contract';
import { DIV0_ERR, gridOf, isBlank, NUM_ERR, standardDeviation, VALUE_ERR, variance } from './helpers';
import { mean, total } from './samples';

const { defs, def } = functionGroup();

const label = (value: FormulaValue): string => foldCase((coerceToText(value) ?? '').trim());

/** The column that a heading or a number names, from 0; -1 when there is none. */
function columnOf(table: ValueGrid, field: FormulaValue): number {
  if (field.type === 'number') {
    const col = Math.trunc(field.value) - 1;
    return col >= 0 && col < table.cols ? col : -1;
  }
  return field.type === 'string' ? table.cells[0].map(label).indexOf(label(field)) : -1;
}

interface Condition {
  readonly col: number;
  readonly criterion: Criterion;
}

/** What each line of the criteria asks for, or null when one of them cannot be read. */
function linesOf(table: ValueGrid, criteria: ValueGrid): Condition[][] | null {
  const columns = criteria.cells[0].map((heading) => columnOf(table, heading));
  const lines: Condition[][] = [];
  for (const line of criteria.cells.slice(1)) {
    const conditions: Condition[] = [];
    for (const [i, asked] of line.entries()) {
      if (isBlank(asked)) {
        continue;
      }
      const parsed = parseCriterion(beginning(asked));
      // A heading that is none of the table's is for a condition worked out by a formula, row by row.
      if (columns[i] === -1 || !parsed.ok) {
        return null;
      }
      conditions.push({ col: columns[i], criterion: parsed.criterion });
    }
    lines.push(conditions);
  }
  return lines;
}

/** A text without an operator asks for what begins with it: `Ap` finds `Apple`, and `=Ap` does not. */
function beginning(asked: FormulaValue): FormulaValue {
  if (asked.type !== 'string' || /^[<>=]/.test(asked.value)) {
    return asked;
  }
  const parsed = parseCriterion(asked);
  const isText = parsed.ok && (parsed.criterion.kind === 'text' || parsed.criterion.kind === 'wildcard');
  return isText ? { type: 'string', value: `${asked.value}*` } : asked;
}

/** The cells of one column in the rows that are asked for; without a column, one that is not blank for each row. */
function chosen(
  [database, field, criteria]: readonly FnArg[],
  anyField: boolean,
): FormulaValue[] | FormulaValue {
  const table = gridOf(database);
  const asked = gridOf(criteria);
  if (!table.ok || !asked.ok) {
    return table.ok ? (asked as { error: FormulaValue }).error : table.error;
  }
  const every = anyField && (field.isOmitted() || isBlank(field.value()));
  const which = field.isOmitted() ? VALUE_ERR : field.value();
  if (!every && which.type === 'error') {
    return which;
  }
  const col = every ? -1 : columnOf(table.grid, which);
  const lines = linesOf(table.grid, asked.grid);
  if ((!every && col === -1) || lines === null || lines.length === 0) {
    return VALUE_ERR;
  }
  const cells: FormulaValue[] = [];
  for (const row of table.grid.cells.slice(1)) {
    if (lines.some((line) => line.every(({ col: at, criterion }) => matchesCriterion(row[at], criterion)))) {
      cells.push(every ? numberValue(1) : row[col]);
    }
  }
  return cells;
}

/** The number, or an error for too few numbers. */
type Reduce = (numbers: readonly number[]) => number | FormulaValue;

const orDivided = (result: number | null): number | FormulaValue => result ?? DIV0_ERR;
const ofNumbers: ReadonlyArray<readonly [name: string, reduce: Reduce]> = [
  ['DSUM', total],
  ['DAVERAGE', (all) => (all.length === 0 ? DIV0_ERR : mean(all))],
  ['DCOUNT', (all) => all.length],
  ['DMAX', (all) => all.reduce((most, value) => Math.max(most, value), all[0] ?? 0)],
  ['DMIN', (all) => all.reduce((least, value) => Math.min(least, value), all[0] ?? 0)],
  ['DPRODUCT', (all) => (all.length === 0 ? 0 : all.reduce((product, value) => product * value, 1))],
  ['DSTDEV', (all) => orDivided(standardDeviation(all, false))],
  ['DSTDEVP', (all) => orDivided(standardDeviation(all, true))],
  ['DVAR', (all) => orDivided(variance(all, false))],
  ['DVARP', (all) => orDivided(variance(all, true))],
];

function define(name: string, call: (cells: readonly FormulaValue[]) => FormulaValue): void {
  def({
    name,
    minArgs: 3,
    maxArgs: 3,
    signature: `${name}(database, field, criteria)`,
    example: `=${name}(A1:D20, "Amount", F1:G2)`,
    category: 'database',
    call: (args) => {
      const cells = chosen(args, name.startsWith('DCOUNT'));
      return Array.isArray(cells) ? call(cells) : cells;
    },
  });
}

for (const [name, reduce] of ofNumbers) {
  define(name, (cells) => {
    const numbers: number[] = [];
    for (const cell of cells) {
      if (cell.type === 'error' && name !== 'DCOUNT') {
        return cell;
      }
      if (cell.type === 'number') {
        numbers.push(cell.value);
      }
    }
    const result = reduce(numbers);
    return typeof result === 'number' ? numberValue(result) : result;
  });
}

define('DCOUNTA', (cells) => numberValue(cells.filter((cell) => !isBlank(cell)).length));
define('DGET', (cells) => (cells.length === 1 ? cells[0] : cells.length === 0 ? VALUE_ERR : NUM_ERR));

export const DATABASE_FUNCTIONS: readonly FunctionDef[] = defs;
