// SPDX-License-Identifier: MIT
/**
 * Asked before a CSV file is opened that takes much of the memory of the
 * device: how much, and what is lost if there is not enough of it. The files
 * with changes can be saved first.
 */
import type { LargeOpen } from '../../app/ports/ui-port';
import { t } from '../../app/i18n';
import { tFormattedParagraph } from '../formatted-text';
import { atStart, dialogButton, openDialog } from './shared';

export function confirmLargeOpen(file: LargeOpen): Promise<'open' | 'saveAndOpen' | 'cancel'> {
  const { name, size, memory, unsaved } = file;
  return openDialog<'open' | 'saveAndOpen' | 'cancel'>(
    t('dialog.largeOpen.title', { name }),
    'cancel',
    (body, buttons, close) => {
      body.append(
        tFormattedParagraph('dialog.largeOpen.memory', { size: size.toLocaleString('en-US'), memory }),
        tFormattedParagraph(`dialog.largeOpen.${unsaved > 0 ? 'unsaved' : 'closed'}`, { n: unsaved }),
      );
      const cancel = dialogButton(t('dialog.largeOpen.cancel'), false, false, () => close('cancel'));
      if (unsaved === 0) {
        buttons.append(
          cancel,
          dialogButton(t('dialog.largeOpen.open'), true, true, () => close('open')),
        );
        return;
      }
      buttons.append(
        atStart(dialogButton(t('dialog.largeOpen.openWithoutSaving'), false, false, () => close('open'))),
        cancel,
        dialogButton(t('dialog.largeOpen.saveAndOpen'), true, true, () => close('saveAndOpen')),
      );
    },
    // Three buttons do not fit one row of a small dialog (D-50).
    unsaved > 0 ? 'md' : 'sm',
  );
}
