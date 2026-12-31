// SPDX-License-Identifier: MIT
/**
 * Asked when a save or an export could not write its file: why, what became of
 * the file that was to be overwritten, and what to do next. The changes stay in
 * the tab whatever is answered. A download is offered apart from the buttons,
 * since it leaves the changes unsaved.
 */
import type { AfterFailedSave, FailedSave } from '../../app/ports/ui-port';
import { t } from '../../app/i18n';
import { textButton } from '../components/button';
import { el } from '../dom';
import { tFormattedParagraph } from '../formatted-text';
import { atStart, dialogButton, openDialog } from './shared';

/** What could not be done, in the words of the command that was given. */
function titleKey({ original, of }: FailedSave): string {
  return `dialog.saveFailed.title.${original ? 'overwrite' : of === 'export' ? 'export' : 'save'}`;
}

export function chooseAfterFailedSave(failed: FailedSave): Promise<AfterFailedSave> {
  const {
    name,
    reason,
    details,
    original,
    next: [first, second],
  } = failed;
  // Only the file of a tab has changes that wait for it.
  const isTab = failed.of === 'tab';
  const again = failed.of === 'export' ? 'retry.export' : 'retry';
  return openDialog<AfterFailedSave>(
    t(titleKey(failed), { name }),
    'keep',
    (body, buttons, close) => {
      body.append(
        tFormattedParagraph(`dialog.saveFailed.reason.${reason}`, { details }),
        ...(isTab
          ? [tFormattedParagraph(`dialog.saveFailed.${original === 'unchanged' ? 'unchanged' : 'kept'}`)]
          : []),
        el('p', { className: 'dialog-note', text: t('dialog.saveFailed.downloadNote') }),
        el('div', { className: 'button-row' }, [
          textButton({ label: t('dialog.saveFailed.download'), onClick: () => close('download') }),
        ]),
      );
      if (second) {
        const other = dialogButton(t(`dialog.saveFailed.${second}`), false, false, () => close(second));
        buttons.append(atStart(other));
      }
      buttons.append(
        dialogButton(t(`dialog.saveFailed.${isTab ? 'keep' : 'cancel'}`), false, false, () => close('keep')),
        dialogButton(t(`dialog.saveFailed.${first === 'retry' ? again : first}`), true, true, () =>
          close(first),
        ),
      );
    },
    // Three buttons do not fit one row of a small dialog (D-50).
    'md',
  );
}
