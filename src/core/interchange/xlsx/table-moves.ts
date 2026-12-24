// SPDX-License-Identifier: MIT
/**
 * What becomes of the tables a worksheet of the file has: each goes where the
 * app has it now, or stays as it is, along with the rows and columns, where
 * the format or what else is in the file does not allow the change.
 */
import { sameRange } from '../../workbook/range-index';
import { hasData } from '../../workbook/table-edit';
import { type Area, overlaps } from './area';
import type { SheetSteps } from './axis-steps';
import {
  areaOfTable,
  type FileTable,
  looseTable,
  planTable,
  readFileTable,
  type TablePlan,
  type TableTexts,
} from './moved-table';
import { isReshaped, type TableChange, type TablesNow } from './table-changes';

/** A table of the file, and what becomes of it. */
export interface TableMove {
  readonly part: string;
  readonly xml: string;
  /** What the file says of it. */
  readonly table: FileTable;
  readonly plan: TablePlan;
}

export interface TableMovesContext {
  /** The name formulas of the file have for the worksheet. */
  sheet: string;
  steps: SheetSteps;
  texts: TableTexts;
  /** What the app has of the tables, or undefined when it has none. */
  now: TablesNow | undefined;
  /** The cells of the worksheet now that no table can be over, beside those the app knows of. */
  taken: readonly Area[];
  /** Whether something in the file goes by the columns of the table in a part, as the buttons to filter it by do. */
  isHeld(part: string): boolean;
  /** Told of a change of the user that is not made, at a cell of the worksheet now. */
  lose(at: Pick<Area, 'top' | 'left'>): void;
  /** Told of a table that cannot follow the rows and columns, at its place in the file. */
  block(at: Pick<Area, 'top' | 'left'>): void;
}

/** Plan the tables in `parts`, given with their texts. */
export function planTables(
  parts: ReadonlyArray<readonly [part: string, xml: string | null]>,
  ctx: TableMovesContext,
): TableMove[] {
  const { steps, texts, now, taken, isHeld, lose, block } = ctx;
  const moves: TableMove[] = [];
  /** The tables that went where the app has them, by their place in `moves`, with how else they would be. */
  const changed = new Map<number, { change: TableChange; plain: () => TablePlan | null }>();
  let isKept = false;
  for (const [part, xml] of parts) {
    const table = xml === null ? null : readFileTable(xml);
    if (xml === null || !table) {
      if (xml === null) block({ top: 0, left: 0 });
      continue;
    }
    const plain = (): TablePlan | null => planTable(table, steps, texts);
    const change = changeOf(areaOfTable(table, steps), table.name, now);
    let plan: TablePlan | null;
    if (!change || !(isReshaped(change) || lostRows(change, table))) {
      plan = plain();
    } else if (table.isQuery || isHeld(part)) {
      plan = plain();
      isKept = true;
      if (plan && isReshaped(change)) lose(change.now ?? change.known);
    } else if (!change.now || !hasData(change.now)) {
      plan = looseTable(table, ctx.sheet);
      if (change.now) lose(change.now);
    } else if (now?.fits(change.now, change.known) && !taken.some((area) => overlaps(area, change.now!))) {
      plan = planTable(table, steps, texts, change);
      if (plan) changed.set(moves.length, { change, plain });
    } else {
      plan = plain();
      isKept = true;
      if (plan) lose(change.now);
    }
    if (plan) {
      moves.push({ part, xml, table, plan });
    } else {
      block(table.area);
    }
  }
  if (isKept && [...changed.keys()].some((at) => isOver(moves, at))) {
    // One that stays is in the way of another: then all of them stay.
    for (const [at, { change, plain }] of changed) {
      const plan = plain();
      lose(change.now ?? change.known);
      if (plan) moves[at] = { ...moves[at], plan };
    }
  }
  return moves;
}

/** Whether the rows that were deleted leave a table without its header, its totals or its data. */
const lostRows = ({ known }: TableChange, { headerRows, totalRows, area }: FileTable): boolean =>
  Number(known.header) !== headerRows ||
  Number(known.totals) !== totalRows ||
  (!hasData(known) && area.bottom - area.top + 1 > headerRows + totalRows);

/** What the app has made of the table that is at `area` once rows and columns have changed places. */
const changeOf = (area: Area | null, name: string, now: TablesNow | undefined): TableChange | undefined =>
  area === null
    ? undefined
    : (now?.changes.find(({ known }) => sameRange(known, area)) ??
      now?.changes.find(({ known }) => known.name?.toLowerCase() === name));

const isOver = (moves: readonly TableMove[], at: number): boolean =>
  moves.some(({ plan: { area } }, i) => {
    const own = moves[at].plan.area;
    return i !== at && area !== null && own !== null && overlaps(area, own);
  });
