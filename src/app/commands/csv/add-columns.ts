// SPDX-License-Identifier: MIT
/**
 * Insert > Rows & Columns > Add Columns from Another CSV…: columns of a file
 * the user picks, looked up by a column both files have and added to the open
 * CSV file as one undoable step (`src/core/csv/column-lookup.ts`). The other
 * file is only read, and is let go of when the dialog closes. How many rows
 * find their values, and which do not, is shown before anything changes.
 */
import {
  addLookedUpColumns,
  lookupTable,
  outlineLookup,
  type LookupOptions,
  type LookupOutline,
  type LookupTable,
} from '../../../core/csv/column-lookup';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import { isCsv } from '../../../core/editor-document';
import { asPart, type PacedWork } from '../../../core/paced-work';
import type { OpenedFile } from '../../file-access';
import { t } from '../../i18n';
import type { TableColumn } from '../../ports/ui-port';
import type { Tab } from '../../state';
import type { FileIoCommands } from '../file-io';
import { pickToOpen } from '../shared';
import { changeCsvColumns, mayChangeColumns, tableColumnsOf, type ColumnsDeps } from './column-change';
import { mayOpenCsv } from './large-open';
import { LatestWork } from './latest-work';
import { CSV_FILE_TYPES, readCsvFile } from './read-file';

const number = (n: number): string => n.toLocaleString('en-US');

/** The table in `file`, or null when it is not read or its columns are not certain; the user is told why. */
async function readTableIn(io: FileIoCommands, file: OpenedFile): Promise<LosslessDocument | null> {
  if ((await io.opening.refuseTooLarge(file)) || !(await mayOpenCsv(io, file))) {
    return null;
  }
  const doc = (await readCsvFile(io.ui, file))?.doc;
  if (!doc) {
    return null;
  }
  const problems = doc.diagnostics.filter(({ row }) => row > doc.leadingNoteRows);
  if (problems.length > 0) {
    io.ui.notify(t('notify.otherCsvUnsound', { name: file.name, row: problems[0].row }), 'warn');
    return null;
  }
  return doc;
}

/** The first column of each file that has the same heading, or the first column of both. */
function sameHeading(columns: readonly TableColumn[], others: readonly TableColumn[]): [number, number] {
  for (const [col, { heading }] of columns.entries()) {
    const other = heading === '' ? -1 : others.findIndex((column) => column.heading === heading);
    if (other >= 0) {
      return [col, other];
    }
  }
  return [0, 0];
}

/** Asks for the other file and what to add from it, and adds it. Resolves true when columns were added. */
export async function addCsvColumnsFromFile(
  deps: ColumnsDeps,
  io: FileIoCommands,
  tab: Tab,
): Promise<boolean> {
  const { ui } = deps;
  const { doc } = tab;
  if (!isCsv(doc) || (await mayChangeColumns(deps, tab, false)) === null) {
    return false;
  }
  const [file] = await pickToOpen(io.dom, ui, CSV_FILE_TYPES);
  const other = file ? await readTableIn(io, file) : null;
  if (!other || tab.doc !== doc) {
    return false;
  }
  const revision = doc.revisionCounter;
  const isChanged = (): boolean => tab.doc !== doc || doc.revisionCounter !== revision;

  // Looking the rows of the other file up takes a pass over it, which only another key needs again.
  let table: { by: string; found: LookupTable } | null = null;
  function* tableFor(options: LookupOptions): PacedWork<LookupTable> {
    const by = `${options.otherKey} ${options.headerRow}`;
    if (table?.by !== by) {
      table = { by, found: yield* lookupTable(other!, options) };
    }
    return table.found;
  }
  function* outline(options: LookupOptions): PacedWork<LookupOutline> {
    const found = yield* asPart(tableFor(options), 0, 0.5);
    return yield* asPart(outlineLookup(doc as LosslessDocument, found, options), 0.5, 1);
  }

  const columns = tableColumnsOf(doc);
  const otherColumns = tableColumnsOf(other);
  const [key, otherKey] = sameHeading(columns, otherColumns);
  const outlines = new LatestWork();
  let matched = 0;
  const options = await ui.chooseAddColumns({
    name: file.name,
    columns,
    otherColumns,
    key,
    otherKey,
    preview: async (choice) => {
      const shown = await outlines.run(outline(choice), isChanged);
      matched = shown?.matched ?? matched;
      return shown;
    },
  });
  outlines.stop();
  if (!options || isChanged()) {
    return false;
  }
  const isAdded = await changeCsvColumns(deps, tab, {
    at: columns.length,
    label: 'history.addColumns',
    *make(open) {
      const found = yield* asPart(tableFor(options), 0, 0.2);
      return yield* asPart(addLookedUpColumns(open, found, options), 0.2, 1);
    },
  });
  if (isAdded) {
    ui.notify(
      t('notify.columnsAddedFromFile', { n: options.columns.length, rows: number(matched), name: file.name }),
      'info',
      tab,
    );
  }
  return isAdded;
}
