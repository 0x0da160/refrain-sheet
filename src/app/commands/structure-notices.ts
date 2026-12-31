// SPDX-License-Identifier: MIT
/**
 * What inserting and deleting rows and columns does to the filter and the
 * sort of a sheet, in words. A filter moves with them; it is cleared only
 * when its header row, or every row or column of it, is deleted, and the
 * criteria of a deleted column go with the column. A sort is dropped.
 */
import { t } from '../i18n';
import type { NotifyPort } from '../ports/ui-port';
import type { Tab } from '../state';

/** Call it before the rows or columns of `tab` change; what it returns says, afterwards, what became of the view. */
export function viewNotices(ui: NotifyPort, tab: Tab): () => void {
  const { filter, sort } = tab.doc;
  const criteria = filter?.columns.length ?? 0;
  return () => {
    const now = tab.doc;
    if (filter && now.filter === null) {
      ui.notify(t('notify.filterClearedByStructure'), 'info');
    } else if (now.filter !== null && now.filter.columns.length < criteria) {
      ui.notify(t('notify.filterCriteriaDeleted'), 'info');
    }
    if (sort && now.sort === null) {
      ui.notify(t('notify.sortClearedByStructure'), 'info');
    }
  };
}
