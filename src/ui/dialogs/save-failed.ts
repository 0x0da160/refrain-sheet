// SPDX-License-Identifier: MIT
/**
 * Asked when a save could not write its file: why, what became of the file
 * that was to be overwritten, and what to do next. The changes stay in the tab
 * whatever is answered. A download is offered apart from the buttons, since it
 * leaves the changes unsaved.
 */
import type { AfterFailedSave, FailedSave } from '../../app/ports/ui-port';
import { t } from '../../app/i18n';
import { textButton } from '../components/button';
import { el } from '../dom';
import { tFormattedParagraph } from '../formatted-text';
import { atStart, dialogButton, openDialog } from './shared';

export function chooseAfterFailedSave({
  name,
  reason,
  details,
  original,
  next: [first, second],
}: FailedSave): Promise<AfterFailedSave> {
  return openDialog<AfterFailedSave>(
    t(`dialog.saveFailed.title.${original ? 'overwrite' : 'save'}`, { name }),
    'keep',
    (body, buttons, close) => {
      body.append(
        tFormattedParagraph(`dialog.saveFailed.reason.${reason}`, { details }),
        tFormattedParagraph(`dialog.saveFailed.${original === 'unchanged' ? 'unchanged' : 'kept'}`),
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
        dialogButton(t('dialog.saveFailed.keep'), false, false, () => close('keep')),
        dialogButton(t(`dialog.saveFailed.${first}`), true, true, () => close(first)),
      );
    },
    // Three buttons do not fit one row of a small dialog (D-50).
    'md',
  );
}
