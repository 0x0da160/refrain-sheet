// SPDX-License-Identifier: MIT
/** What is to be written into one worksheet of an edited `.xlsx` file, before any of it is written. */
import type { Worksheet } from '../../workbook/worksheet';
import type { Area } from './area';
import { type CellMap, setCell, type SheetShown } from './edit-collect';
import type { StoredFormulas } from './formula-copies';
import type { RowVisibility } from './hidden-change';
import type { ObjectPlaces } from './patch/drawing';
import type { HeadChange } from './patch/sheet-head';
import type { SheetLayout } from './sheet/layout';
import type { CellEdit, CellWrite, SheetPatch } from './patch/sheet';

export type Write = (format: number) => CellWrite;

export const textCell =
  (value: string): Write =>
  () => ({ kind: 'value', value: { type: 'string', value } });

/** A worksheet that changes: its part as the file has it, and what is to be written into it. */
export interface SheetPlan {
  sheet: Worksheet;
  path: string;
  xml: string;
  /** Whether the file has a chart sheet here, of which `xml` is what it would be as a worksheet. */
  isChart: boolean;
  /** Where its objects are now, when any of them changed. */
  places: ObjectPlaces | null;
  layout: SheetLayout;
  writes: CellMap<CellEdit>;
  heights: Map<number, number | null>;
  head: HeadChange;
  /** The rows to hide and to show, and what stands after the cells, when the user changed something there. */
  rows: RowVisibility | null;
  tail: SheetPatch['tail'];
  /** How the app shows it, when the user changed something on it. */
  now: SheetShown | null;
  /** Where formulas may come to something else now. */
  stale: Area[];
  formulas: StoredFormulas;
  /** The formulas of cells that have that of their column in a table, as the table has it. */
  calculated: CellMap<string>;
  /** The texts of cells that name the columns of new tables, and the totals rows that may hold anything. */
  headers: CellMap<string>;
  totals: readonly Area[];
}

/** Have a cell hold what `make` gives, unless its content is settled. */
export function giveContent(writes: CellMap<CellEdit>, row: number, col: number, make: () => Write): void {
  const edit = writes.get(row)?.get(col);
  if (!edit?.content) {
    setCell(writes, row, col, { ...edit, content: make() });
  }
}
