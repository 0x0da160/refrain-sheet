// SPDX-License-Identifier: MIT
/** What the app layer asks of the popover that makes, changes or removes a table (Insert > Table…). */
import type { SheetTable, SheetTables } from '../../core/workbook/sheet/tables';

export interface TableDialogInput {
  /** The table as it is, or what a new one would be; that has no look yet. */
  readonly table: SheetTable;
  readonly isNew: boolean;
  /** The other tables of the worksheet, and how far its cells go. */
  readonly others: SheetTables;
  readonly rows: number;
  readonly cols: number;
}

export type TableDialogResult = { action: 'set'; table: SheetTable } | { action: 'remove' };

export interface TableDialogPort {
  /** Ask for the cells and the look of a table. Resolves with the choice, or null when closed (nothing changes). */
  chooseTable(input: TableDialogInput): Promise<TableDialogResult | null>;
}
