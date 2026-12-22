// SPDX-License-Identifier: MIT
/** What an `.xlsx` file could not pass on, in the words the user reads. */
import type { XlsxLoss } from '../../core/interchange/xlsx/losses';
import { quoteSheetName } from '../../core/formula';
import { t } from '../i18n';
import type { LossReport } from '../ui-port';

/** `Sheet1!B3`, the worksheet's name, or the whole file. */
function placeOf({ sheet, cell }: Pick<XlsxLoss, 'sheet' | 'cell'>): string {
  if (sheet === null) {
    return t('lossReport.wholeFile');
  }
  return cell === null ? sheet : `${quoteSheetName(sheet)}!${cell}`;
}

/** The list shown after `name` was imported. */
export function importLossReport(name: string, losses: readonly XlsxLoss[]): LossReport {
  return {
    title: t('dialog.xlsxLosses.title'),
    message: t('dialog.xlsxLosses.message', { name }),
    rows: losses.map((loss) => ({
      what: t(`xlsxLoss.${loss.kind}`),
      count: loss.count,
      where: placeOf(loss),
    })),
  };
}
