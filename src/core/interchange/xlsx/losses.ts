// SPDX-License-Identifier: MIT
/**
 * What an `.xlsx` file held that the workbook made from it does not, counted
 * by kind with the first place each was met, so the user is told what
 * changed instead of finding out later.
 */
import { cellLabel } from '../../formula';

/** Every kind of loss, in the order they are listed to the user: values first, then looks. */
export const XLSX_LOSS_KINDS = [
  // Formulas
  'formulaDifferent',
  'formulaUnsupported',
  'formulaExternal',
  'formulaUncomputed',
  'formulaUnchecked',
  // Cells and worksheets
  'textNumber',
  'comment',
  'mergedCells',
  'hiddenSheet',
  'hiddenRow',
  'hiddenColumn',
  'outline',
  'sheetKind',
  'sheetLimit',
  // Looks
  'numberFormat',
  'textLayout',
  'strike',
  'fillPattern',
  'diagonalBorder',
  'conditionalFormat',
  // Features
  'validation',
  'filter',
  'table',
  'pivotTable',
  'hyperlink',
  'definedName',
  'chart',
  'chartDetail',
  'picture',
  'shape',
  'macro',
] as const;
export type XlsxLossKind = (typeof XLSX_LOSS_KINDS)[number];

export interface XlsxLoss {
  kind: XlsxLossKind;
  count: number;
  /** The worksheet of the first one, by its name in the app; null when it belongs to the whole file. */
  sheet: string | null;
  /** The cell of the first one (`B3`), or null when it is not at a cell. */
  cell: string | null;
}

export class LossLog {
  private readonly found = new Map<XlsxLossKind, XlsxLoss>();

  /** Count `count` more of `kind`; the first call's place is the one reported. */
  add(kind: XlsxLossKind, sheet: string | null = null, row = -1, col = -1, count = 1): void {
    const known = this.found.get(kind);
    if (known) {
      known.count += count;
    } else if (count > 0) {
      this.found.set(kind, { kind, count, sheet, cell: row >= 0 && col >= 0 ? cellLabel(row, col) : null });
    }
  }

  /** What was lost, in {@link XLSX_LOSS_KINDS} order. */
  list(): XlsxLoss[] {
    return XLSX_LOSS_KINDS.flatMap((kind) => this.found.get(kind) ?? []);
  }
}
