// SPDX-License-Identifier: MIT
/**
 * What an `.xlsx` file held that the workbook made from it does not, and the
 * other way round for an export, counted by kind with the first place each
 * was met, so the user is told what changed instead of finding out later.
 */
import { cellLabel } from '../../formula';

/** Every kind of loss on import, in the order they are listed to the user: values first, then looks. */
export const XLSX_IMPORT_LOSSES = [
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
  'sheetView',
  'sheetKind',
  'sheetLimit',
  // Looks
  'numberFormat',
  'textLayout',
  'conditionalFormat',
  // Features
  'validation',
  'sparkline',
  'filter',
  'table',
  'pivotTable',
  'hyperlink',
  'definedName',
  'chart',
  'chartDetail',
  'picture',
  'pictureDetail',
  'shape',
  'shapeDetail',
  'control',
  'embedded',
  'background',
  'headerPicture',
  'protection',
  'password',
  'macro',
] as const;
export type XlsxImportLossKind = (typeof XLSX_IMPORT_LOSSES)[number];

/**
 * What the app shows in its own way and saving into the file keeps, but
 * neither an `.rsf` file nor a new `.xlsx` file has: the user is told when the
 * workbook becomes one of these.
 */
export const XLSX_FILE_ONLY = ['chartSheet', 'thread', 'styleName', 'property'] as const;
export type XlsxFileOnlyKind = (typeof XLSX_FILE_ONLY)[number];

/** Every kind of loss on export, in the order they are listed. */
export const XLSX_EXPORT_LOSSES = [
  'formula',
  'definedName',
  'longText',
  'rowLimit',
  'columnLimit',
  'sheetName',
  'textSheet',
  'pivotTable',
  'conditionalFormat',
  'validation',
  'sparkline',
  'filter',
  'table',
  'hyperlink',
  'picture',
  'chart',
  'pageBreaks',
  'controlChoices',
  'ellipsis',
] as const;
export type XlsxExportLossKind = (typeof XLSX_EXPORT_LOSSES)[number];

/** What stands in the way of writing any change. */
const XLSX_EDIT_BLOCKS = [
  'mergedMoved',
  'arrayMoved',
  'tableMoved',
  'pivotMoved',
  'slicerMoved',
  'pushedOut',
] as const;
export type XlsxEditBlockKind = (typeof XLSX_EDIT_BLOCKS)[number];
export const isXlsxEditBlock = (kind: string): boolean =>
  (XLSX_EDIT_BLOCKS as readonly string[]).includes(kind);

/**
 * Every kind of change made in the app that saving into the `.xlsx` file
 * itself cannot write, or writes otherwise than the user sees it, in the
 * order they are listed.
 */
export const XLSX_EDIT_LOSSES = [
  // Rows, columns and worksheets in new places that would take apart what belongs together:
  // nothing is written while there is one.
  ...XLSX_EDIT_BLOCKS,
  // Worksheets
  'sheetName',
  'textSheet',
  'chartSheet',
  // What the changed cells hold
  'formula',
  'definedName',
  'definedNameUsed',
  'longText',
  'earlyDate',
  'arrayPart',
  'tableHeader',
  'pivotTable',
  'outside',
  'merged',
  // Everything beside the cells' contents
  'threadedComment',
  'style',
  'conditionalFormat',
  'validation',
  'sparkline',
  'filter',
  'table',
  'tableMerged',
  'hyperlink',
  'object',
  'background',
  'pageBreaks',
  'lock',
  'folder',
] as const;
export type XlsxEditLossKind = (typeof XLSX_EDIT_LOSSES)[number];

export interface XlsxLoss<K extends string = XlsxImportLossKind> {
  kind: K;
  count: number;
  /** The worksheet of the first one, by its name in the app; null when it belongs to the whole file. */
  sheet: string | null;
  /** The cell of the first one (`B3`), or null when it is not at a cell. */
  cell: string | null;
}

export class LossLog<K extends string = XlsxImportLossKind> {
  private found = new Map<K, { count: number; sheet: string | null; row: number; col: number }>();

  constructor(private readonly order: readonly K[]) {}

  /** Count `count` more of `kind`; the place of the first call is reported, or an earlier cell of its worksheet. */
  add(kind: K, sheet: string | null = null, row = -1, col = -1, count = 1): void {
    if (count <= 0) {
      return;
    }
    const known = this.found.get(kind);
    if (!known) {
      this.found.set(kind, { count, sheet, row, col });
      return;
    }
    known.count += count;
    if (known.sheet === sheet && (row < known.row || (row === known.row && col < known.col))) {
      known.row = row;
      known.col = col;
    }
  }

  /** Remember what was counted so far; the returned function forgets everything counted since. */
  mark(): () => void {
    const before = [...this.found].map(([kind, known]) => [kind, { ...known }] as const);
    return () => {
      this.found = new Map(before);
    };
  }

  /** What was lost, in the order the kinds are listed. */
  list(): XlsxLoss<K>[] {
    return this.order.flatMap((kind) => {
      const known = this.found.get(kind);
      if (!known) {
        return [];
      }
      const { count, sheet, row, col } = known;
      return [{ kind, count, sheet, cell: row >= 0 && col >= 0 ? cellLabel(row, col) : null }];
    });
  }
}
