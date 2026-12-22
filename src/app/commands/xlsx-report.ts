// SPDX-License-Identifier: MIT
/** What an `.xlsx` file could not pass on or take, in the words the user reads. */
import type { XlsxExportLossKind, XlsxLoss } from '../../core/interchange/xlsx/losses';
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

/** `labels` is where the catalog keeps the words of each kind. */
const rowsOf = (losses: readonly XlsxLoss<string>[], labels: string): LossReport['rows'] =>
  losses.map((loss) => ({ what: t(`${labels}.${loss.kind}`), count: loss.count, where: placeOf(loss) }));

/** The list shown after `name` was imported. */
export function importLossReport(name: string, losses: readonly XlsxLoss[]): LossReport {
  return {
    title: t('dialog.xlsxLosses.title'),
    message: t('dialog.xlsxLosses.message', { name }),
    rows: rowsOf(losses, 'xlsxLoss'),
  };
}

/** The list shown after `name` was written. */
export function exportLossReport(name: string, losses: readonly XlsxLoss<XlsxExportLossKind>[]): LossReport {
  return {
    title: t('dialog.xlsxExportLosses.title'),
    message: t('dialog.xlsxExportLosses.message', { name }),
    rows: rowsOf(losses, 'xlsxExportLoss'),
  };
}
