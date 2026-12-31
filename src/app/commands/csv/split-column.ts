// SPDX-License-Identifier: MIT
/**
 * Data > Clean Up Values > Split Column…: the values of a column of a CSV
 * file divided at a separator into columns next to it, as one undoable step
 * (`src/core/csv/split-column.ts`). What would become of the values is shown
 * before anything changes.
 */
import {
  likelySeparator,
  outlineSplit,
  splitColumn,
  type SplitOutline,
} from '../../../core/csv/split-column';
import { isCsv } from '../../../core/editor-document';
import { t } from '../../i18n';
import type { Tab } from '../../state';
import { changeCsvColumns, mayChangeColumns, tableColumnsOf, type ColumnsDeps } from './column-change';
import { LatestWork } from './latest-work';

const number = (n: number): string => n.toLocaleString('en-US');

/** Opens the dialog for `tab`'s CSV file and splits the column as the user says. Resolves true when it was split. */
export async function splitCsvColumn(deps: ColumnsDeps, tab: Tab): Promise<boolean> {
  const { state, ui } = deps;
  const { doc } = tab;
  if (!isCsv(doc) || (await mayChangeColumns(deps, tab, false)) === null) {
    return false;
  }
  const revision = doc.revisionCounter;
  const isChanged = (): boolean => tab.doc !== doc || doc.revisionCounter !== revision;
  const columns = tableColumnsOf(doc);
  const outlines = new LatestWork();
  let shown: SplitOutline | null = null;
  const options = await ui.chooseSplitColumn({
    columns,
    column: Math.min(state.selectedRange(tab)?.left ?? 0, columns.length - 1),
    hiddenRows: state.hiddenRows(tab)?.size ?? 0,
    likelySeparator: (column) => likelySeparator(doc, column),
    preview: async (choice) => {
      shown = await outlines.run(outlineSplit(doc, choice, state.hiddenRows(tab)), isChanged);
      return shown;
    },
  });
  outlines.stop();
  if (!options || isChanged()) {
    return false;
  }
  const isSplit = await changeCsvColumns(deps, tab, {
    at: options.column + 1,
    label: 'history.splitColumn',
    make: (table) => splitColumn(table, options, state.hiddenRows(tab)),
  });
  if (isSplit && shown) {
    const { rows, columns: parts } = shown as SplitOutline;
    ui.notify(t('notify.columnSplit', { n: number(rows), columns: parts }), 'info', tab);
  }
  return isSplit;
}
