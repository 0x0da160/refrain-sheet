// SPDX-License-Identifier: MIT
/** What an `.xlsx` file could not pass on or take, in the words the user reads. */
import {
  isXlsxEditBlock,
  type XlsxEditLossKind,
  type XlsxExportLossKind,
  type XlsxLoss,
} from '../../core/interchange/xlsx/losses';
import { quoteSheetName } from '../../core/formula';
import { t } from '../i18n';
import type { LossReport } from '../ports/ui-port';
import type { XlsxLink } from '../state';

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

/**
 * The list shown after `name` was opened: to be saved into (`linked`), or as
 * a new file made from it, which is also what it becomes when it is converted.
 */
export function importLossReport(name: string, losses: XlsxLink['notCarried'], linked: boolean): LossReport {
  return {
    title: t('dialog.xlsxLosses.title'),
    message: t(linked ? 'dialog.xlsxLosses.linked' : 'dialog.xlsxLosses.message', { name }),
    rows: rowsOf(losses, 'xlsxLoss'),
  };
}

/** The list shown after `name` was written; `before` is what was not carried over from the file it was opened from. */
export function exportLossReport(
  name: string,
  losses: readonly XlsxLoss<XlsxExportLossKind>[],
  before: XlsxLink['notCarried'] = [],
): LossReport {
  return {
    title: t('dialog.xlsxExportLosses.title'),
    message: t('dialog.xlsxExportLosses.message', { name }),
    rows: [...rowsOf(losses, 'xlsxExportLoss'), ...rowsOf(before, 'xlsxLoss')],
  };
}

/** What saving into the `.xlsx` file would leave out. */
export const editLossRows = (losses: readonly XlsxLoss<XlsxEditLossKind>[]): LossReport['rows'] =>
  rowsOf(losses, 'xlsxEditLoss');

/** The changes that keep everything else from being saved into the `.xlsx` file too. */
export const movedLossRows = (losses: readonly XlsxLoss<XlsxEditLossKind>[]): LossReport['rows'] =>
  editLossRows(losses.filter(({ kind }) => isXlsxEditBlock(kind)));
