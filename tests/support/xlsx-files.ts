// SPDX-License-Identifier: MIT
/** Small `.xlsx` files written part by part, for tests of what the app reads from other producers' files. */
import { expect, vi } from 'vitest';
import { getCsvEngine, initCsvEngine, setCsvEngineForTesting } from '../../src/core/csv/engine';
import { cellLabel, isFormula } from '../../src/core/formula';
import { templateSource } from '../../src/core/formula/template';
import { exportWorkbook, type XlsxExport } from '../../src/core/interchange/xlsx/export';
import { importXlsx, type XlsxImportResult } from '../../src/core/interchange/xlsx/import';
import { buildZip, ZipArchive } from '../../src/core/interchange/xlsx/zip';
import type { DisplayLanguageId } from '../../src/core/workbook/display-language';
import type { RsfDocument } from '../../src/core/rsf/document';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import { XlsxSheetReader, XlsxStringsReader } from '../../src/generated/refrain_csv_core';

export const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_NS = 'http://schemas.openxmlformats.org/package/2006';

/** The part that lists what kinds of parts a file has, which a file needs to be given new ones. */
export const TYPES = '[Content_Types].xml';
export const WORKSHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';

/** {@link TYPES} for a file with this many worksheets, and `others` by path. */
export function typesXml(sheets: number, others: Readonly<Record<string, string>> = {}): string {
  const own = Array.from({ length: sheets }, (_, i) => [`/xl/worksheets/sheet${i + 1}.xml`, WORKSHEET_TYPE]);
  const list = [...own, ...Object.entries(others)].map(
    ([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`,
  );
  return `<Types xmlns="${PACKAGE_NS}/content-types"><Default Extension="xml" ContentType="application/xml"/>${list.join('')}</Types>`;
}

export interface TestSheet {
  name: string;
  /** What is inside `<worksheet>`: `<sheetData>` and everything around it. */
  xml: string;
  state?: string;
  /** Relationships of the worksheet: id, the end of the type, target. */
  rels?: Array<[id: string, type: string, target: string, external?: boolean]>;
}

export interface TestBook {
  sheets: TestSheet[];
  /** What is inside `<styleSheet>`. */
  styles?: string;
  /** The `<si>` elements. */
  strings?: string;
  /** Elements of the workbook part before and after `<sheets>`. */
  before?: string;
  after?: string;
  /** Any other parts, or those of the above to replace, by path. */
  parts?: Record<string, string | Uint8Array>;
}

/** `<sheetData>` from rows of `<c>` elements without their references. */
export function rowsXml(rows: ReadonlyArray<ReadonlyArray<string>>): string {
  const body = rows.map((cells, r) => {
    const list = cells.map((cell, c) => cell.replace('<c', `<c r="${cellLabel(r, c)}"`));
    return `<row r="${r + 1}">${list.join('')}</row>`;
  });
  return `<sheetData>${body.join('')}</sheetData>`;
}

export function relsXml(rels: NonNullable<TestSheet['rels']>): string {
  const list = rels.map(
    ([id, type, target, external]) =>
      `<Relationship Id="${id}" Type="${REL_NS}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`,
  );
  return `<Relationships xmlns="${PACKAGE_NS}/relationships">${list.join('')}</Relationships>`;
}

export function xlsxFile(book: TestBook): Promise<Uint8Array> {
  const parts: Record<string, string | Uint8Array> = {
    '_rels/.rels': relsXml([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml':
      `<workbook xmlns="${SHEET_NS}" xmlns:r="${REL_NS}">${book.before ?? ''}<sheets>` +
      book.sheets
        .map(
          (s, i) =>
            `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`,
        )
        .join('') +
      `</sheets>${book.after ?? ''}</workbook>`,
    'xl/_rels/workbook.xml.rels': relsXml([
      ...book.sheets.map((_, i): [string, string, string] => [
        `rId${i + 1}`,
        'worksheet',
        `worksheets/sheet${i + 1}.xml`,
      ]),
      ['rId98', 'sharedStrings', 'sharedStrings.xml'],
      ['rId99', 'styles', 'styles.xml'],
    ]),
    'xl/styles.xml': `<styleSheet xmlns="${SHEET_NS}">${book.styles ?? ''}</styleSheet>`,
    'xl/sharedStrings.xml': `<sst xmlns="${SHEET_NS}">${book.strings ?? ''}</sst>`,
  };
  book.sheets.forEach((sheet, i) => {
    parts[`xl/worksheets/sheet${i + 1}.xml`] =
      `<worksheet xmlns="${SHEET_NS}" xmlns:r="${REL_NS}">${sheet.xml}</worksheet>`;
    if (sheet.rels) {
      parts[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relsXml(sheet.rels);
    }
  });
  Object.assign(parts, book.parts);
  const encoder = new TextEncoder();
  return buildZip(
    Object.entries(parts).map(([name, content]) => ({
      name,
      data: typeof content === 'string' ? encoder.encode(content) : content,
    })),
  );
}

export interface ReadBook {
  doc: RsfDocument;
  first: Worksheet;
  /** What was reported, as `kind: count at place`. */
  losses: string[];
  font: string | null;
  /** The text a cell of the first worksheet shows (`B2`). */
  shown(cell: string): string;
  /** The input of a cell of the first worksheet. */
  input(cell: string): string;
}

const at = (cell: string): [row: number, col: number] => {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(cell)!;
  const col = [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [Number(digits) - 1, col];
};

export function opened(result: XlsxImportResult): ReadBook {
  if (!result.ok) {
    throw new Error(`the file was refused: ${result.error}`);
  }
  const { doc, losses, font } = result;
  const first = doc.sheets[0];
  return {
    doc,
    first,
    font,
    losses: losses.map(
      ({ kind, count, sheet, cell }) =>
        `${kind}: ${count}${sheet === null ? '' : ` at ${sheet}${cell === null ? '' : `!${cell}`}`}`,
    ),
    shown: (cell) => doc.getSheetDisplayValue(first.id, ...at(cell)),
    input: (cell) => first.getValue(...at(cell)),
  };
}

/** Everything an import gives, to compare it with another. */
function contents(result: XlsxImportResult): unknown {
  if (!result.ok) {
    return result;
  }
  const { doc, losses, font } = result;
  const sheets = doc.sheets.map((sheet) => {
    // What the reader said of the formulas is what the cells hold.
    const cells = sheet.formulas
      .runs()
      .flatMap((runs) =>
        runs.flatMap(({ col, start, end, baseRow, template }) =>
          Array.from({ length: end - start + 1 }, (_, i) => [
            templateSource(template, start + i - baseRow),
            sheet.getValue(start + i, col),
          ]),
        ),
      );
    expect(cells.map(([formula]) => formula)).toEqual(cells.map(([, input]) => input));
    const counts = Array.from(
      { length: sheet.rowCount },
      (_, r) =>
        Array.from({ length: sheet.columnCount }, (_, c) => sheet.getValue(r, c)).filter(isFormula).length,
    );
    expect(sheet.formulaRowCounts()).toEqual(counts);
    expect(cells).toHaveLength(sheet.countFormulaCells());
    return {
      ...sheet,
      id: null,
      formulas: null,
      styles: sheet.collectStyles(),
      comments: sheet.collectComments(),
    };
  });
  return { sheets, active: doc.sheets.findIndex(({ id }) => id === doc.activeSheet.id), losses, font };
}

/** What a step of the Rust readers says when a part is not one for them (`wasm/src/xlsx_read.rs`). */
const LEAVE = 3;

/** Leave the cells of `.xlsx` files to the TypeScript readers until the returned function is called. */
export function readCellsInScript(): () => void {
  const refusals = [XlsxSheetReader, XlsxStringsReader].map((reader) =>
    vi.spyOn(reader.prototype, 'step').mockReturnValue(LEAVE),
  );
  return () => refusals.forEach((spy) => spy.mockRestore());
}

/**
 * Import a file with the Rust core reading its cells and again with
 * TypeScript doing it, which have to come to the same.
 */
export async function importBothWays(
  bytes: Uint8Array,
  name = 'book.rsf',
  language?: DisplayLanguageId,
): Promise<XlsxImportResult> {
  const before = getCsvEngine().name;
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
  const byCore = await importXlsx(bytes, name, language);
  const restore = readCellsInScript();
  const byScript = await importXlsx(bytes, name, language);
  restore();
  setCsvEngineForTesting(before);
  expect(contents(byCore)).toEqual(contents(byScript));
  return byCore;
}

/** The parts of a file as text, by path. */
function partsOf(bytes: Uint8Array): Record<string, string> {
  const archive = ZipArchive.open(bytes)!;
  return Object.fromEntries(
    [...archive.names()].map((name) => {
      const part = archive.read(name);
      return [name, part.ok ? new TextDecoder().decode(part.bytes) : part.error];
    }),
  );
}

/**
 * Write a file with the Rust core and again with TypeScript alone, which
 * have to give the same parts, and report the same.
 */
export async function exportBothWays(write: () => Promise<XlsxExport | null>): Promise<XlsxExport | null> {
  const before = getCsvEngine().name;
  await initCsvEngine();
  setCsvEngineForTesting('js');
  const byScript = await write();
  setCsvEngineForTesting('wasm');
  const byCore = await write();
  if (byCore && byScript) {
    expect(partsOf(byCore.bytes)).toEqual(partsOf(byScript.bytes));
  }
  setCsvEngineForTesting(before);
  expect(byCore?.losses).toEqual(byScript?.losses);
  return byCore;
}

/** `doc` in a new file, by both ways of writing cells, as the app writes it when nothing is set for its view. */
export async function writtenAnew(doc: RsfDocument): Promise<XlsxExport> {
  const look: Parameters<typeof exportWorkbook>[1]['look'] = () => ({
    ...{ wrap: false, gridlines: true, zeros: true, zoom: 100, font: null, colWidths: [] },
    freeze: { rows: 0, cols: 0 },
  });
  const made = await exportBothWays(() => exportWorkbook(doc, { font: 'Arial', values: false, look }));
  if (!made) {
    throw new Error('nothing was written');
  }
  return made;
}

/** Import a file made of `book`, in Japanese unless told otherwise. */
export async function readBook(book: TestBook, language: DisplayLanguageId = 'ja'): Promise<ReadBook> {
  return opened(await importBothWays(await xlsxFile(book), 'book.rsf', language));
}
