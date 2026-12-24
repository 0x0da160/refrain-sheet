// SPDX-License-Identifier: MIT
/**
 * The tables of a worksheet of an `.xlsx` file, as the app draws them
 * (`src/core/workbook/sheet/tables.ts`).
 */
import { MAX_TABLE_NAME, type SheetTable, tidyTables } from '../../../workbook/sheet/tables';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, readArea } from '../area';
import type { LossLog } from '../losses';
import type { XlsxPackage } from '../package';
import type { ReadLook } from '../table-styles';
import { boolAttr, child, numAttr, type XmlNode } from '../xml';

/** A table as the file has it. */
export interface ReadTable {
  readonly area: Area;
  readonly table: SheetTable;
  /** Its filter's element, when it has buttons to filter by. */
  readonly filter: XmlNode | undefined;
  /** Whether the app shows all of its look. */
  readonly exact: boolean;
}

/** The tables of the worksheet part at `path`; `lookOf` gives the look of the name a table has for it. */
export const readSheetTables = (
  pack: XlsxPackage,
  path: string,
  lookOf: (name: string) => ReadLook | null,
): ReadTable[] =>
  pack.partsOfType(path, 'table').flatMap((part) => {
    const node = pack.xml(part);
    const area = readArea(node?.attrs.ref);
    if (!node || !area) {
      return [];
    }
    const info = child(node, 'tableStyleInfo');
    const styleName = info?.attrs.name ?? '';
    const read = styleName === '' || styleName.toLowerCase() === 'none' ? NO_LOOK : lookOf(styleName);
    const name = node.attrs.displayName ?? node.attrs.name ?? '';
    const flag = (attribute: string): boolean => boolAttr(info?.attrs[attribute]);
    return [
      {
        area,
        table: {
          ...area,
          ...(name !== '' && name.length <= MAX_TABLE_NAME ? { name } : {}),
          header: (numAttr(node.attrs.headerRowCount) ?? 1) > 0,
          totals: (numAttr(node.attrs.totalsRowCount) ?? 0) > 0,
          rowBands: flag('showRowStripes'),
          columnBands: flag('showColumnStripes'),
          firstColumn: flag('showFirstColumn'),
          lastColumn: flag('showLastColumn'),
          look: read?.look ?? null,
        },
        filter: child(node, 'autoFilter'),
        exact: read?.exact ?? false,
      },
    ];
  });

/** A table without a style looks like any other cells, and shows all there is to show. */
const NO_LOOK = { look: null, exact: true } as const;

/** Give `sheet` the tables of the file, as far as it goes. */
export function addTables(sheet: Worksheet, tables: readonly ReadTable[], losses: LossLog): void {
  sheet.tables = tidyTables(
    tables.map(({ table }) => table),
    sheet.rowCount,
    sheet.columnCount,
  );
  const kept = new Set(sheet.tables.map(({ top, left }) => `${top}:${left}`));
  for (const { area, exact } of tables) {
    if (!exact || !kept.has(`${area.top}:${area.left}`)) {
      losses.add('table', sheet.name, area.top, area.left);
    }
  }
}
