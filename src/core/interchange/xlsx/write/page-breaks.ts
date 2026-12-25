// SPDX-License-Identifier: MIT
/** The rows a printed page starts with, as an `.xlsx` file lists them. */
import { rowsStartingPages } from '../../../print-layout';
import type { RsfDocument } from '../../../rsf/document';
import { spanAt } from '../../../workbook/hidden-lines';
import type { PageSetup } from '../../../workbook/page-setup';
import { printExtent } from '../../../workbook/print-extent';
import type { Worksheet } from '../../../workbook/worksheet';
import { MAX_FILE_BREAKS } from '../sheet/page-setup';
import { filteredRows } from './filter';

/**
 * The breaks of `setup`, and those that keep its number of rows on a page,
 * which the format has no setting for: they are where the rows that print now
 * need them. `lose` is told of the first row whose break the format has no
 * room for.
 */
export function rowBreaksInFile(
  doc: RsfDocument,
  sheet: Worksheet,
  setup: PageSetup,
  lose: (row: number) => void,
): readonly number[] {
  const own = setup.rowsPerPage ? countedBreaks(doc, sheet, setup) : (setup.rowBreaks ?? []);
  if (own.length > MAX_FILE_BREAKS) {
    lose(own[MAX_FILE_BREAKS]);
  }
  return own.slice(0, MAX_FILE_BREAKS);
}

function countedBreaks(doc: RsfDocument, sheet: Worksheet, setup: PageSetup): number[] {
  const { top, bottom } = sheet.printArea ?? { top: 0, bottom: printExtent(sheet).rows - 1 };
  const filtered = filteredRows(doc, sheet);
  const rows: number[] = [];
  for (let row = top; row <= Math.min(bottom, sheet.rowCount - 1); row++) {
    if (!filtered.has(row) && !spanAt(sheet.hiddenRows, row)) {
      rows.push(row);
    }
  }
  return rowsStartingPages(rows, setup);
}
