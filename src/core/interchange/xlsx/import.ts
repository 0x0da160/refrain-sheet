// SPDX-License-Identifier: MIT
/**
 * XLSX (Office Open XML) → workbook import: the counterpart of
 * `export.ts`.
 *
 * An `.xlsx` file is an untrusted ZIP archive of XML parts. Everything the
 * app's own workbook can hold is read: values, formulas, number formats and
 * cell styles, row and column sizes, comments, conditional formats, data
 * validation, filters, pictures, shapes and charts. What it cannot hold is
 * counted ({@link XlsxLoss}) so the user is told. Formulas are checked
 * against the results the file stores, and one the app computes differently
 * is taken over as its value (`xlsx/result-check.ts`).
 *
 * The parts are read by the modules in `xlsx/`; this one puts them together.
 */
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from '../../workbook/display-language';
import { NEW_DOC_COLS, NEW_DOC_ROWS, RsfDocument } from '../../rsf/document';
import { growForSpills } from '../../workbook/spill-growth';
import { yieldToBrowser } from '../../scheduler';
import { ImageStore } from '../../workbook/sheet/images';
import { MAX_SHEET_OBJECTS } from '../../workbook/sheet/objects';
import { MAX_IMPORTED_CELLS } from '../import-limits';
import { addFeatures, addFilters, addMerges, type LoadedSheet, reachOf } from './read/features';
import { type ReadComment, readComments } from './read/comments';
import { readControls } from './read/controls';
import { readDrawing, type ReadObject } from './read/drawing';
import { fileOnly } from './read/file-only';
import { addPivotBlocks } from './read/pivots';
import { asWorksheet } from './patch/chart-sheet';
import type { ObjectPlaces } from './patch/drawing';
import { LossLog, XLSX_IMPORT_LOSSES, type XlsxFileOnlyKind, type XlsxLoss } from './losses';
import { decodeText, XlsxPackage } from './package';
import { checkResults } from './result-check';
import { type BookContext, noTotals, SheetBuilder } from './sheet/build';
import { RichValues } from './read/rich-values';
import { type RawSheet, readSheetPart } from './read/sheet';
import { scanSharedStrings, scanSheetPart } from './sheet/scan';
import { readSharedStrings, type SharedString } from './read/strings';
import { type ReadTable, readSheetTables } from './read/sheet-tables';
import { readStyles } from './read/styles';
import { tableLooks } from './table-styles';
import { type Book, type BookSheet, readBook, relatedXml } from './read/workbook';

export type XlsxImportError =
  | 'not-a-zip'
  /** An older or encrypted file: both are stored in the container `.xls` files use. */
  | 'missing-workbook'
  | 'no-sheets'
  | 'corrupt-entry'
  | 'too-large';

export type XlsxImportResult =
  | {
      ok: true;
      doc: RsfDocument;
      /** What the file holds that the workbook does not. */
      losses: XlsxLoss[];
      /** What only the file itself keeps. */
      fileOnly: XlsxLoss<XlsxFileOnlyKind>[];
      /** The family of the file's default font, or null when it names none. */
      font: string | null;
      /** The size of that font, in points. */
      fontSize: number;
      /** Where the objects of each worksheet are in its drawing. */
      places: ObjectPlaces[];
    }
  | { ok: false; error: XlsxImportError };

/** A worksheet read from its parts, before the workbook exists. */
interface ReadSheet {
  source: BookSheet;
  builder: SheetBuilder;
  comments: ReadComment[];
  objects: ReadObject[];
  tables: ReadTable[];
}

/**
 * Read a `.xlsx` file's bytes into a new workbook named `name`. Never throws
 * for a bad file: a structural problem is reported as a typed error, and
 * nothing is returned in part.
 */
export async function importXlsx(
  bytes: Uint8Array,
  name: string,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): Promise<XlsxImportResult> {
  try {
    return await readWorkbook(bytes, name, language);
  } catch (err) {
    // A text, a list or a map longer than the browser allows, or calls too deep: more than can be held.
    if (err instanceof RangeError) {
      return { ok: false, error: 'too-large' };
    }
    throw err;
  }
}

async function readWorkbook(
  bytes: Uint8Array,
  name: string,
  language: DisplayLanguageId,
): Promise<XlsxImportResult> {
  const fail = (error: XlsxImportError): XlsxImportResult => ({ ok: false, error });
  const pack = XlsxPackage.open(bytes);
  if (!pack) {
    return fail('not-a-zip');
  }
  const losses = new LossLog(XLSX_IMPORT_LOSSES);
  const book = readBook(pack, losses);
  if (typeof book === 'string') {
    return fail(book);
  }
  const strings = await sharedStrings(pack, book);
  if (!strings) {
    return fail('corrupt-entry');
  }
  const stylesXml = relatedXml(pack, book, 'styles');
  const styles = readStyles(stylesXml, relatedXml(pack, book, 'theme'), language);
  const lookOf = tableLooks(stylesXml, styles.palette);
  const pictures: BookContext['pictures'] = new Map();
  const context: BookContext = {
    styles,
    language,
    date1904: book.date1904,
    staleResults: book.staleResults,
    losses,
    pictures,
    rich: new RichValues(pack, book.path, pictures),
    cellImages: new ImageStore(),
    totals: noTotals(),
  };
  const read: ReadSheet[] = [];
  for (const source of book.sheets) {
    await yieldToBrowser();
    const sheet = await readSheet(pack, source, context, strings);
    if (typeof sheet === 'string') {
      return fail(sheet);
    }
    read.push({ ...sheet, tables: readSheetTables(pack, source.path, lookOf) });
  }

  const values = sizeSheets(read);
  if (!values) {
    return fail('too-large');
  }
  const doc = RsfDocument.fromSheetValues(name, values, language);
  doc.images.load(context.cellImages.entries());
  const idAt = new Map(book.sheets.map(({ index }, i) => [index, doc.sheets[i].id]));
  doc.names.replace(
    book.names.map(({ sheet, ...name }) => ({ ...name, sheetId: sheet === null ? null : idAt.get(sheet)! })),
  );
  const sheets = read.map((sheet, i): LoadedSheet => ({ ...sheet, sheet: doc.sheets[i], places: new Map() }));
  for (const loaded of sheets) {
    await yieldToBrowser();
    addMerges(loaded, losses);
    addPivotBlocks(pack, loaded);
    loaded.builder.decorate(loaded.sheet);
  }
  addFilters(doc, losses, sheets, book.date1904);
  await checkResults(doc, sheets, {
    stale: book.staleResults,
    zeros: context.totals.results > 0,
    date1904: book.date1904,
    iterative: book.iterative,
    losses,
  });
  addFeatures({ pack, book, doc, styles, losses, pictures }, sheets);
  if (pack.has('xl/vbaProject.bin')) {
    losses.add('macro');
  }
  if (sheets.some(({ builder }) => builder.hasUncomputedArrays)) {
    growForSpills(doc);
  }
  doc.setActiveSheetId(doc.sheets[book.active].id);
  // Its cells say one by one whether they wrap, so none does for a setting of this browser.
  doc.fileWrap = false;
  return {
    ok: true,
    doc,
    losses: losses.list(),
    fileOnly: fileOnly(pack, book, styles),
    font: context.styles.defaultFont.family,
    fontSize: context.styles.defaultFont.size,
    places: sheets.map(({ places }) => places),
  };
}

/** The strings part, empty when the file has none; null when it cannot be read. */
async function sharedStrings(pack: XlsxPackage, book: Book): Promise<SharedString[] | null> {
  const path = pack.partOfType(book.path, 'sharedstrings') ?? 'xl/sharedStrings.xml';
  if (!pack.has(path)) {
    return [];
  }
  const data = pack.data(path);
  const scanned = data && (await scanSharedStrings(data));
  if (scanned) {
    return scanned;
  }
  const xml = pack.text(path);
  return xml === null ? null : readSharedStrings(xml);
}

/** A worksheet's cells and everything beside them, by the Rust core where it can and in TypeScript otherwise. */
async function readCells(
  pack: XlsxPackage,
  source: BookSheet,
  context: BookContext,
  strings: readonly SharedString[],
): Promise<{ builder: SheetBuilder; raw: RawSheet } | XlsxImportError> {
  const newBuilder = (): SheetBuilder => new SheetBuilder(context, source.scope, source.name);
  const data = source.isChart ? null : pack.data(source.path);
  if (data) {
    const builder = newBuilder();
    const forget = context.losses.mark();
    const totals = { ...context.totals };
    const raw = await scanSheetPart(data, strings, context.date1904, builder);
    if (raw !== 'leave') {
      return typeof raw === 'string' ? raw : { builder, raw };
    }
    forget();
    context.totals = totals;
  }
  const part = pack.read(source.path);
  if (!part.ok) {
    return part.error === 'too-large' ? 'too-large' : 'corrupt-entry';
  }
  const xml = decodeText(part.bytes);
  if (xml === null) {
    return 'too-large'; // longer than a string can be
  }
  const builder = newBuilder();
  const cells = source.isChart ? asWorksheet(xml) : xml;
  const raw = await readSheetPart(cells, strings, context.date1904, builder);
  return typeof raw === 'string' ? raw : { builder, raw };
}

async function readSheet(
  pack: XlsxPackage,
  source: BookSheet,
  context: BookContext,
  strings: readonly SharedString[],
): Promise<Omit<ReadSheet, 'tables'> | XlsxImportError> {
  const { losses, styles } = context;
  const cells = await readCells(pack, source, context, strings);
  if (typeof cells === 'string') {
    return cells;
  }
  const { builder, raw } = cells;
  builder.parts = raw.parts;
  const drawing = pack.partOf(source.path, raw.parts.get('drawing')?.[0]?.attrs.id);
  const { geometry } = builder;
  const objects = drawing
    ? readDrawing({
        ...{ pack, path: drawing, geometry, losses },
        palette: styles.palette,
        scope: source.scope,
        sheet: source.name,
        pictures: context.pictures,
      })
    : [];
  const controls = readControls({
    ...{ pack, path: source.path, parts: raw.parts, sheet: source.name, geometry, losses },
    room: MAX_SHEET_OBJECTS - objects.length,
  });
  return {
    source,
    builder,
    comments: readComments(pack, source.path, source.name, losses),
    objects: [...objects, ...controls],
  };
}

/** Every worksheet's inputs at its final size, or null when they are too many. */
function sizeSheets(
  sheets: readonly ReadSheet[],
): Array<{ name: string; rows: string[][]; columnCount: number }> | null {
  const sizes = sheets.map((sheet) => {
    const { rows, cols } = reachOf(sheet);
    // One without a cell, also one that has only a button or a picture, is as large as a new one.
    return sheet.builder.size(
      sheet.builder.isEmpty && (rows === 0 || sheet.objects.length > 0)
        ? { rows: Math.max(NEW_DOC_ROWS, rows), cols: Math.max(NEW_DOC_COLS, cols) }
        : { rows, cols },
    );
  });
  if (sizes.reduce((sum, { rows, cols }) => sum + rows * cols, 0) > MAX_IMPORTED_CELLS) {
    return null;
  }
  return sheets.map(({ builder }, i) => ({
    name: builder.name,
    rows: builder.rows(sizes[i]),
    columnCount: sizes[i].cols,
  }));
}
