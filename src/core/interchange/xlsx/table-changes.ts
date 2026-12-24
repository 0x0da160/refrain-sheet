// SPDX-License-Identifier: MIT
/**
 * What the user made of the tables of a worksheet since its `.xlsx` file was
 * read: which table of the app each one of the file is now, and which ones
 * the file does not have.
 */
import type { RsfDocument } from '../../workbook/rsf-document';
import { sameRange } from '../../workbook/range-index';
import type { SheetTable, SheetTables } from '../../workbook/sheet-tables';
import { looksEqual } from '../../workbook/table-look';
import type { Worksheet } from '../../workbook/worksheet';
import { tableFits } from './sheet-tables-write';

/** What the user made of a table of the file. */
export interface TableChange {
  /** The table as the app would have it had only rows and columns changed places. */
  readonly known: SheetTable;
  /** As it is now; null when it is no table any more. */
  readonly now: SheetTable | null;
  /** Whether the text of a cell is another one than in the file. */
  isTyped(row: number, col: number): boolean;
}

/** What the user made of the tables of a worksheet. */
export interface TablesEdit {
  readonly changes: readonly TableChange[];
  /** The tables the file does not have. */
  readonly added: SheetTables;
}

/**
 * Tell which of the tables `now` each one of `known` is: the one of its name
 * in its place, or the one of its name wherever that is, or else the one in
 * its place.
 */
export function tablesEdit(
  known: SheetTables,
  now: SheetTables,
  isTyped: (row: number, col: number) => boolean,
): TablesEdit {
  const left = new Set(now);
  const found = new Map<SheetTable, SheetTable>();
  const nameOf = ({ name }: SheetTable): string | null => name?.toLowerCase() ?? null;
  const placeOf = ({ top, left: col, bottom, right }: SheetTable): string =>
    `${top}:${col}:${bottom}:${right}`;
  const keys = [(table: SheetTable) => `${placeOf(table)} ${nameOf(table)}`, nameOf, placeOf];
  for (const keyOf of keys) {
    const byKey = new Map([...left].map((table) => [keyOf(table), table]));
    for (const table of known) {
      const key = keyOf(table);
      const other = key === null || found.has(table) ? undefined : byKey.get(key);
      if (other && left.delete(other)) {
        found.set(table, other);
      }
    }
  }
  return {
    changes: known.map((table) => ({ known: table, now: found.get(table) ?? null, isTyped })),
    added: now.filter((table) => left.has(table)),
  };
}

const isTypedIn = ({ isTyped }: TableChange, { left, right }: SheetTable, row: number): boolean => {
  for (let col = left; col <= right; col++) {
    if (isTyped(row, col)) return true;
  }
  return false;
};

/** Whether formulas that name the table, or its list of columns, may have to follow what became of it. */
export function isReshaped(change: TableChange): boolean {
  const { known, now } = change;
  return (
    now === null ||
    !sameRange(known, now) ||
    known.header !== now.header ||
    known.totals !== now.totals ||
    (now.header && isTypedIn(change, now, now.top))
  );
}

/** Whether the totals of a table have to be said anew: what is in their cells, the table says too. */
export function hasNewTotals(change: TableChange): boolean {
  const { known, now } = change;
  if (!now?.totals) {
    return false;
  }
  const isMovedWhole =
    known.bottom - known.top === now.bottom - now.top && known.right - known.left === now.right - now.left;
  return !known.totals || !isMovedWhole || (sameRange(known, now) && isTypedIn(change, now, now.bottom));
}

/** Whether a table that is the same one looks different. */
export const isRestyled = ({ known, now }: TableChange): boolean =>
  now !== null &&
  (known.rowBands !== now.rowBands ||
    known.columnBands !== now.columnBands ||
    known.firstColumn !== now.firstColumn ||
    known.lastColumn !== now.lastColumn ||
    !looksEqual(known.look, now.look));

/** Whether the user changed anything of a table. */
export const isChanged = (change: TableChange): boolean =>
  isReshaped(change) || isRestyled(change) || hasNewTotals(change);

/** Whether anything about the tables is to be written. */
export const hasTableNews = ({ changes, added }: TablesEdit): boolean =>
  added.length > 0 || changes.some(isChanged);

/** Whether the filter of the worksheet may belong to another table now, or to none. */
export const refilters = ({ changes, added }: TablesEdit, sheet: Worksheet): boolean =>
  sheet.filter !== null && (added.length > 0 || changes.some(isReshaped));

/** What the format can have of the tables of a worksheet. */
export interface TablesNow extends TablesEdit {
  fits(table: SheetTable, known: SheetTable): boolean;
}

export const tablesNowOn = (sheet: Worksheet, doc: RsfDocument, edit: TablesEdit): TablesNow => ({
  ...edit,
  fits: tableFits(sheet, doc),
});
