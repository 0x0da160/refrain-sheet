// SPDX-License-Identifier: MIT
/**
 * Asked before a save into an `.xlsx` file that would leave changes out: which
 * ones, and whether to save the values and formulas alone or everything as an
 * `.rsf` file.
 */
import type { XlsxSaveQuestion } from '../../app/ui-port';
import { t } from '../../app/i18n';
import { callout } from '../callout';
import { el } from '../dom';
import { tFormatted, tFormattedParagraph } from '../formatted-text';
import { lossTable } from './loss-report';
import { atStart, dialogButton, openDialog } from './shared';

export function chooseXlsxSave({ name, reason, rows }: XlsxSaveQuestion): Promise<'xlsx' | 'rsf' | null> {
  const title = t(`dialog.xlsxSave.title.${reason}`);
  return openDialog<'xlsx' | 'rsf' | null>(
    title,
    null,
    (body, buttons, close) => {
      body.append(tFormattedParagraph(`dialog.xlsxSave.message.${reason}`, { name }));
      if (rows.length > 0) {
        body.append(lossTable(title, rows));
      }
      body.append(callout('impact', tFormatted('dialog.xlsxSave.rsfNote', { name })));
      if (reason === 'part') {
        buttons.append(atStart(dialogButton(t('dialog.xlsxSave.xlsx'), false, false, () => close('xlsx'))));
      }
      // Kept together: on a narrow screen the long label before them takes a row of its own.
      const actions = el('div', { className: 'dialog-buttons-actions' });
      actions.append(
        dialogButton(t('dialog.xlsxSave.cancel'), false, true, () => close(null)),
        dialogButton(t('dialog.xlsxSave.rsf'), true, false, () => close('rsf')),
      );
      buttons.append(actions);
    },
    rows.length > 0 ? 'lg' : 'md',
  );
}
