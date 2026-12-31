// SPDX-License-Identifier: MIT
/**
 * Closing a file, which asks first about unsaved changes. A file that only a
 * download may hold (`Tab.isUnconfirmed`) closes without a question, as one
 * that came after every download would soon go unread: it stays in memory
 * instead, to be opened again when the download is not there. Only one that
 * cannot stay there asks.
 */
import { isWorkbook } from '../../core/editor-document';
import { t } from '../i18n';
import type { FileDialogsPort, NotifyPort } from '../ports/ui-port';
import type { AppState, Tab } from '../state';

/** The largest file that stays in memory once it is closed. */
const MAX_KEPT_BYTES = 32 * 1024 * 1024;
/** The same for a workbook, whose file is compressed and so does not tell what it takes in memory. */
const MAX_KEPT_CELLS = 500_000;

interface CloseDeps {
  state: AppState;
  ui: NotifyPort & FileDialogsPort;
}

/** Close `tab`. `save` saves it to where it came from, as File > Save does. */
export async function closeFile(
  { state, ui }: CloseDeps,
  tab: Tab,
  save: () => Promise<boolean>,
): Promise<void> {
  const choice = tab.doc.isDirty ? await ui.confirmUnsaved([tab.name]) : null;
  if (choice === 'cancel' || (choice === 'save' && !(await save()))) {
    return;
  }
  const isKept = tab.isUnconfirmed && canBeKept(tab);
  // Who chose to lose the last changes was asked already.
  const asks = tab.isUnconfirmed && !isKept && choice !== 'discard';
  if (asks && !(await confirmUnconfirmed(ui, tab))) {
    return;
  }
  // A save can take long enough for the tab to be closed meanwhile.
  if (!isKept || !state.tabs.includes(tab)) {
    state.closeTab(tab.id);
    return;
  }
  state.closedTab.keep(tab);
  ui.offer(t('notify.closedUnconfirmed', { name: tab.name }), {
    label: t('notify.closedUnconfirmed.reopen'),
    run: () => state.closedTab.restore(tab),
    applies: () => state.closedTab.tab === tab,
  });
}

/** Whether `tab` may stay in memory: it takes little of it, and is not one the user keeps under a password. */
function canBeKept({ doc, fileSize, encryption, xlsx }: Tab): boolean {
  if (encryption || xlsx?.encryption || (fileSize ?? 0) > MAX_KEPT_BYTES) {
    return false;
  }
  const cells = isWorkbook(doc)
    ? doc.sheets.reduce((sum, { rowCount, columnCount }) => sum + rowCount * columnCount, 0)
    : 0;
  return cells <= MAX_KEPT_CELLS;
}

function confirmUnconfirmed(ui: NotifyPort, { name }: Tab): Promise<boolean> {
  return ui.confirm(
    t('dialog.closeUnconfirmed.title', { name }),
    t('dialog.closeUnconfirmed.message'),
    t('dialog.closeUnconfirmed.ok'),
    t('dialog.closeUnconfirmed.cancel'),
  );
}
