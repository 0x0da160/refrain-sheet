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
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from '../../workbook/display-language';
import type { RsfDocument } from '../../rsf/document';
import { StoredNames } from './write/names';
import type { SheetImage } from '../../workbook/sheet/images';
import type { Worksheet } from '../../workbook/worksheet';
import type { SliceOptions } from '../../scheduler';
import { cellPictureIds } from '../../workbook/cell-pictures';
import { type GridWriteContext, writeGrid } from './write/grid';
import { WrittenPictures } from './write/pictures';
import { LossLog, XLSX_EXPORT_LOSSES, type XlsxExportLossKind, type XlsxLoss } from './losses';
import type { SheetLook } from './sheet/frame';
import { TableNames } from './write/sheet-tables';
import { writeTable } from './write/plain-sheet';
import { fileSheetNames, WorkbookWriter } from './write/workbook';

export { isCanonicalNumber } from './cell-input';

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
  const book = new WorkbookWriter(names, options.font, doc.displayLanguage);
  const fileNames = new Map(doc.sheets.map((sheet, i) => [sheet.name.trim().toLowerCase(), names[i]]));
  const toPng = options.toPng ?? (() => Promise.resolve(null));
  const ctx: GridWriteContext = {
    doc,
    book,
    losses,
    active: doc.shownFrom(doc.activeSheetId) ?? doc.activeSheetId,
    values: options.values,
    pictures: new WrittenPictures(doc.images, book.pack, toPng),
    counts: { drawing: 0, chart: 0, comments: 0, table: 0 },
    names: new StoredNames(doc.names, (name) => fileNames.get(name.trim().toLowerCase()) ?? null),
    tableNames: new TableNames(doc.names.list.map(({ name }) => name)),
  };
  writeNames(ctx);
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

/** Write the defined names the file can have. */
function writeNames({ doc, book, names, losses }: GridWriteContext): void {
  for (const own of doc.names.list) {
    const formula = names.textOf(own);
    if (formula === null) {
      losses.add('definedName');
    } else {
      const { name, sheetId, comment, hidden } = own;
      book.define({
        name,
        sheet: sheetId === null ? null : doc.sheetIndex(sheetId),
        formula,
        comment,
        hidden,
      });
    }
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
  // Before any cell: a formula may show the picture of a cell further on.
  const inCells = doc.images.size > 0 ? doc.sheets.flatMap((sheet) => [...cellPictureIds(sheet)]) : [];
  for (const id of new Set(inCells)) {
    const part = await ctx.pictures.of(id);
    if (part) ctx.book.cellPictures.add(id, part.bitmap);
  }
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
