// SPDX-License-Identifier: MIT
/**
 * Workbook → `.xlsx` (Office Open XML) export.
 *
 * A workbook is written with its formulas, looks and objects, as far as the
 * format has them; what it cannot hold is counted by kind, so the user is
 * told ({@link exportWorkbook}). A plain table is written as text and numbers
 * ({@link buildXlsxExport}). The source document is never changed.
 *
 * Every timestamp in the file is fixed, so the same input always gives the
 * same bytes.
 */
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from '../workbook/display-language';
import type { RsfDocument } from '../workbook/rsf-document';
import type { SheetImage } from '../workbook/sheet-images';
import type { Worksheet } from '../workbook/worksheet';
import type { SliceOptions } from '../scheduler';
import { type GridWriteContext, writeGrid } from './xlsx/grid-write';
import { LossLog, XLSX_EXPORT_LOSSES, type XlsxExportLossKind, type XlsxLoss } from './xlsx/losses';
import type { SheetLook } from './xlsx/sheet-frame';
import { TableNames } from './xlsx/sheet-tables-write';
import { writeTable } from './xlsx/table-write';
import { fileSheetNames, WorkbookWriter } from './xlsx/workbook-write';

export { isCanonicalNumber } from './xlsx/cell-input';

export interface XlsxSheetInput {
  /** Display name for the worksheet tab; sanitized and de-duplicated on write. */
  name: string;
  /** Display values, row-major. Rows may be ragged; missing cells are blank. */
  rows: string[][];
  /** The width of each column, px (sparse). */
  colWidths?: readonly number[];
}

export interface XlsxTableOptions {
  /** The font of the cells. */
  font?: string;
  language?: DisplayLanguageId;
  /** Long text wraps onto several lines. */
  wrap?: boolean;
}

export interface XlsxExport {
  bytes: Uint8Array;
  /** What the file does not hold, or holds changed. */
  losses: XlsxLoss<XlsxExportLossKind>[];
}

/** The font of a file whose maker does not name one: on every Windows and Mac. */
const DEFAULT_FONT = 'Arial';

/**
 * An `.xlsx` file of already-scanned display values: canonical numbers as
 * numbers, the rest as text. Null when `slices` ended it early.
 */
export async function buildXlsxExport(
  sheets: readonly XlsxSheetInput[],
  options: XlsxTableOptions = {},
  slices: SliceOptions = {},
): Promise<XlsxExport | null> {
  const { font = DEFAULT_FONT, language = DEFAULT_DISPLAY_LANGUAGE, wrap = false } = options;
  const book = new WorkbookWriter(fileSheetNames(sheets.map((sheet) => sheet.name)), font, language);
  const losses = new LossLog<XlsxExportLossKind>(XLSX_EXPORT_LOSSES);
  try {
    for (const [i, { rows, colWidths }] of sheets.entries()) {
      const look = { colWidths, wrap, gridlines: true, font: null };
      if (!(await writeTable(book, i, rows, look, i === 0, losses, slices))) {
        return null;
      }
    }
    return { bytes: await book.finish(0), losses: losses.list() };
  } finally {
    book.dispose();
  }
}

export interface XlsxExportOptions {
  /** The name of the font the workbook's cells show in. */
  font: string;
  /** Write the result of each formula instead of the formula. */
  values: boolean;
  /** How a worksheet is shown. */
  look: (sheet: Worksheet) => SheetLook;
  /** Draws a picture of a type the format does not have as PNG; null when it cannot. */
  toPng?: (image: SheetImage) => Promise<Uint8Array | null>;
  /** Called between slices with the rows written so far. */
  onProgress?: (done: number, total: number) => void;
  /** Checked between slices; true abandons the export. */
  shouldStop?: () => boolean;
}

/** `doc` as an `.xlsx` file, or null when `shouldStop` ended it early. */
export async function exportWorkbook(
  doc: RsfDocument,
  options: XlsxExportOptions,
): Promise<XlsxExport | null> {
  const losses = new LossLog<XlsxExportLossKind>(XLSX_EXPORT_LOSSES);
  const names = fileSheetNames(doc.sheets.map((sheet) => sheet.name));
  doc.sheets.forEach((sheet, i) => {
    if (sheet.name !== names[i]) {
      losses.add('sheetName', names[i]);
    }
  });
  const ctx: GridWriteContext = {
    doc,
    book: new WorkbookWriter(names, options.font, doc.displayLanguage),
    losses,
    active: doc.shownFrom(doc.activeSheetId) ?? doc.activeSheetId,
    values: options.values,
    toPng: options.toPng ?? (() => Promise.resolve(null)),
    pictures: new Map(),
    counts: { drawing: 0, chart: 0, comments: 0, table: 0 },
    tableNames: new TableNames(),
  };
  try {
    return (await writeSheets(ctx, options))
      ? {
          bytes: await ctx.book.finish(
            doc.sheetIndex(ctx.active),
            doc.sheets.map(({ hidden }) => hidden),
          ),
          losses: losses.list(),
        }
      : null;
  } finally {
    ctx.book.dispose();
  }
}

/** Write every worksheet; false when `shouldStop` ended it early. */
async function writeSheets(
  ctx: GridWriteContext,
  { look: lookOf, onProgress, shouldStop }: XlsxExportOptions,
): Promise<boolean> {
  const { doc, losses } = ctx;
  const total = doc.sheets.reduce((sum, sheet) => sum + sheet.rowCount, 0);
  let done = 0;
  for (const [i, sheet] of doc.sheets.entries()) {
    const look = lookOf(sheet);
    if (sheet.kind !== 'grid') {
      losses.add('textSheet', sheet.name);
      const lines = sheet.getValue(0, 0).split(/\r\n|\r|\n/);
      const shown = { ...look, colWidths: [TEXT_WIDTH], text: true };
      const selected = sheet.id === ctx.active;
      await writeTable(
        ctx.book,
        i,
        lines.map((line) => [line]),
        shown,
        selected,
        losses,
      );
      continue;
    }
    const before = done;
    const slices = { shouldStop, onProgress: (rows: number) => onProgress?.(before + rows, total) };
    if (!(await writeGrid(ctx, sheet, i, look, slices))) {
      return false;
    }
    done += sheet.rowCount;
  }
  return true;
}

/** The width of the one column a worksheet of text is written in, px. */
const TEXT_WIDTH = 720;
