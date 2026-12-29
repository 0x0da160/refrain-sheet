// SPDX-License-Identifier: MIT
/**
 * A table that grows when something is typed or pasted right below it: whether
 * it does, and what goes along. A reference to all rows of its data, with or
 * without its header, is one to the longer table afterwards, wherever it is
 * written, so that a sum or a chart of a column counts the new rows too.
 */
import { refRewriter, sheetNameKey } from '../../formula';
import type { CellRange } from '../../clipboard';
import type { CellChange } from '../history';
import type { RangedRule } from '../rules/area';
import type { SheetTable } from '../sheet/tables';
import type { Worksheet } from '../worksheet';

/** A table, and how many rows it takes in below its last one. */
export interface TableGrowth {
  readonly table: SheetTable;
  readonly rows: number;
}

const hasText = (value: string | null): boolean => value !== null && value !== '';

/**
 * Which table of `sheet` takes in what was entered by `changes`, or null when
 * none does. The rows right below it have to be empty beside what is entered,
 * and nothing may be entered beside the table in them. A table with totals ends
 * with these. A row of formulas alone is no data: it may be a sum of the table.
 */
export function tableGrowth(sheet: Worksheet, changes: readonly CellChange[]): TableGrowth | null {
  for (const table of sheet.tables) {
    const rows = table.totals ? 0 : rowsTaken(sheet, table, changes);
    if (rows > 0) {
      return { table, rows };
    }
  }
  return null;
}

function rowsTaken(
  sheet: Worksheet,
  { left, right, bottom }: SheetTable,
  changes: readonly CellChange[],
): number {
  /** The columns entered in each row, or null for one the table cannot take in. */
  const entered = new Map<number, Set<number> | null>();
  const withData = new Set<number>();
  for (const { row, col, before, after } of changes) {
    if (row <= bottom || (!hasText(before) && !hasText(after))) {
      continue;
    }
    const known = entered.get(row);
    if (known === null) {
      continue;
    }
    if (hasText(before) || col < left || col > right) {
      entered.set(row, null);
      continue;
    }
    entered.set(row, (known ?? new Set()).add(col));
    if (!after!.startsWith('=')) withData.add(row);
  }
  let rows = 0;
  for (let row = bottom + 1; row < sheet.rowCount && withData.has(row); row++) {
    const cols = entered.get(row);
    if (!cols || !isFree(sheet, row, left, right, cols)) {
      break;
    }
    rows += 1;
  }
  return rows;
}

/** Whether the cells of a row under a table are empty but for the columns `entered`, and no part of anything else. */
function isFree(
  sheet: Worksheet,
  row: number,
  left: number,
  right: number,
  entered: ReadonlySet<number>,
): boolean {
  const isIn = ({ top, bottom, left: from, right: to }: CellRange): boolean =>
    row >= top && row <= bottom && to >= left && from <= right;
  for (let col = left; col <= right; col++) {
    if (!entered.has(col) && sheet.getValue(row, col) !== '') return false;
  }
  return !sheet.tables.some(isIn) && !sheet.merges.some(isIn);
}

// ----- What goes along -----

/** Whether a range is one of all rows of the table's data, for some of its columns. */
const isOfTable = ({ table }: TableGrowth, { top, left, bottom, right }: CellRange): boolean =>
  bottom === table.bottom &&
  (top === table.top || (table.header && top === table.top + 1)) &&
  left >= table.left &&
  right <= table.right;

/** `range` with the new rows when it is one of the table's. */
export const grownRange = <T extends CellRange>(growth: TableGrowth, range: T): T =>
  isOfTable(growth, range) ? { ...range, bottom: range.bottom + growth.rows } : range;

/** A rule for all rows of the table's data, or for more above it, is for the new rows too. */
export function grownRules<T extends RangedRule>(growth: TableGrowth, rules: readonly T[]): readonly T[] {
  const { table, rows } = growth;
  const first = table.header ? table.top + 1 : table.top;
  const grown = <R extends CellRange>(area: R): R =>
    area.bottom === table.bottom && area.top <= first && area.left >= table.left && area.right <= table.right
      ? { ...area, bottom: area.bottom + rows }
      : area;
  const now = rules.map((rule) => {
    const areas = rule.areas?.map(grown);
    if (!areas) {
      return grown(rule);
    }
    return areas.every((area, i) => area === rule.areas![i])
      ? rule
      : { ...rule, areas, bottom: Math.max(rule.bottom, ...areas.map(({ bottom }) => bottom)) };
  });
  return now.every((rule, i) => rule === rules[i]) ? rules : now;
}

/**
 * Has a formula on the worksheet `homeSheet` go along with a table that grows
 * on `sheet`. `onlyFixed` is for the formulas in the table itself, where the
 * last row of `B$2:B10` is the row of the formula: a running total stays one.
 */
export function growthRewriter(
  growth: TableGrowth,
  sheet: string,
  homeSheet: string,
  onlyFixed = false,
): (src: string) => string {
  const key = sheetNameKey(sheet);
  return refRewriter(
    {
      mapRange: (from, to) => {
        const [high, low] = from.row > to.row ? [from, to] : [to, from];
        const range = {
          top: low.row,
          bottom: high.row,
          left: Math.min(from.col, to.col),
          right: Math.max(from.col, to.col),
        };
        const bottom = onlyFixed && !high.absRow ? high.row : grownRange(growth, range).bottom;
        const grown = { row: bottom, col: high.col };
        return high === to ? { from, to: grown } : { from: grown, to };
      },
    },
    { homeSheet, shouldMapCoords: (name) => name !== null && sheetNameKey(name) === key },
  );
}

/**
 * The formula cells of `sheet` that may read all rows of the table, which is
 * on `target`. They are found by the formulas that were filled down, so a long
 * column of them is one look and not one for each of its cells.
 */
export function readersOfTable(
  growth: TableGrowth,
  target: Worksheet,
  sheet: Worksheet,
): Array<{ row: number; col: number }> {
  const { table } = growth;
  const key = sheetNameKey(target.name);
  const found: Array<{ row: number; col: number }> = [];
  sheet.formulas.runs().forEach((runs, col) => {
    for (const { start, end, baseRow, template } of runs) {
      const rows = new Set<number>();
      let all = false;
      for (const { sheet: name, left, right, rows: ends } of template.precedents) {
        const isThere = name === undefined ? sheet === target : sheetNameKey(name) === key;
        if (!ends || !isThere || left < table.left || right > table.right) {
          continue;
        }
        all ||= (ends.absA && ends.a === table.bottom) || (ends.absB && ends.b === table.bottom);
        if (!ends.absA) rows.add(baseRow + table.bottom - ends.a);
        if (!ends.absB) rows.add(baseRow + table.bottom - ends.b);
      }
      if (all) {
        for (let row = start; row <= end; row++) found.push({ row, col });
      } else {
        found.push(...[...rows].filter((row) => row >= start && row <= end).map((row) => ({ row, col })));
      }
    }
  });
  return found;
}
