// SPDX-License-Identifier: MIT
/**
 * Saving a workbook back into the `.xlsx` file it was opened from.
 *
 * Unlike the export, which builds a new file from what the app knows, this
 * writes the values and formulas of the changed cells into the file itself
 * and keeps every other byte of it: merged cells, tables, pivot tables,
 * macros, hyperlinks and whatever else the app does not show stay as they
 * were. Beside the cells, only the stored results of formulas that read them
 * change, and the workbook asks to be recalculated when it is opened.
 *
 * Changes a file cannot be given this way are listed before anything is
 * written ({@link XlsxEdit.losses}).
 */
import type { HistoryEntry } from '../workbook/history';
import type { RsfDocument } from '../workbook/rsf-document';
import type { Worksheet } from '../workbook/worksheet';
import { type BaseSheet, type CellMap, collectEdits, movesParts, setCell } from './xlsx/edit-collect';
import { EditWriter, type HeldCells } from './xlsx/edit-write';
import {
  LossLog,
  XLSX_EDIT_LOSSES,
  XLSX_IMPORT_LOSSES,
  type XlsxEditLossKind,
  type XlsxLoss,
} from './xlsx/losses';
import { XlsxPackage } from './xlsx/package';
import { readBook } from './xlsx/workbook-read';
import { canPatchZip } from './xlsx/zip-patch';

/** The file a workbook was opened from or last saved into. */
export interface XlsxOriginal {
  readonly bytes: Uint8Array;
  /** The worksheets as the file has them, in order. */
  readonly sheets: readonly BaseSheet[];
  /** Whether the file has formulas, those the app shows only the results of included. */
  readonly formulas: boolean;
  readonly held: HeldCells;
}

/** What saving would do. */
export interface XlsxEdit {
  /** Changes that would not be written, or not as the app shows them. */
  losses: XlsxLoss<XlsxEditLossKind>[];
  /** False when a change stands in the way of writing any (a row inserted, a worksheet added). */
  possible: boolean;
  /** The file with the changes, to be saved and then changed again; null when it cannot be written. */
  write(): Promise<XlsxOriginal | null>;
}

const baseOf = (doc: RsfDocument): BaseSheet[] =>
  doc.sheets.map(({ id, name, rowCount, columnCount, locked }) => ({
    id,
    name,
    rows: rowCount,
    cols: columnCount,
    locked,
  }));

const hasFormulas = (doc: RsfDocument): boolean => doc.countWorkbookFormulaCells() > 0;

/**
 * `bytes` as the file `doc`, just read from it, can be saved back into, or
 * null when only a new file can be made of it: one that counts dates from
 * 1904 (the app does not), one with a digital signature (any change breaks
 * it), and an archive that cannot be changed in parts. `losses` are the ones
 * the import reported.
 */
export function editableXlsx(
  bytes: Uint8Array,
  doc: RsfDocument,
  losses: readonly XlsxLoss[],
): XlsxOriginal | null {
  const pack = canPatchZip(bytes) ? XlsxPackage.open(bytes) : null;
  const book = pack && readBook(pack, new LossLog(XLSX_IMPORT_LOSSES));
  if (
    !pack ||
    !book ||
    typeof book === 'string' ||
    book.date1904 ||
    book.sheets.length !== doc.sheets.length ||
    pack.hasUnder('_xmlsignatures/')
  ) {
    return null;
  }
  const formulas = hasFormulas(doc) || losses.some(({ kind }) => kind.startsWith('formula'));
  return { bytes, sheets: baseOf(doc), formulas, held: new Map() };
}

/** Whether nothing can be saved into `original` while the change `entry` stands. */
export function blocksXlsxEdit(original: XlsxOriginal, entry: HistoryEntry): boolean {
  return entry.ops.some((op) => movesParts(op, original.sheets));
}

/**
 * Work out how `doc` is saved into `original`. `entries` are the changes made
 * since, from the undo history. Null when the file cannot be written.
 */
export async function planXlsxEdit(
  original: XlsxOriginal,
  doc: RsfDocument,
  entries: readonly HistoryEntry[],
): Promise<XlsxEdit | null> {
  const log = new LossLog(XLSX_EDIT_LOSSES);
  const edits = collectEdits(doc, original.sheets, entries, log);
  if (log.list().some(({ kind }) => kind === 'sheets' || kind === 'rows' || kind === 'columns')) {
    return { losses: log.list(), possible: false, write: () => Promise.resolve(null) };
  }
  const formulas = original.formulas || hasFormulas(doc);
  const saved = (bytes: Uint8Array, held: HeldCells): XlsxOriginal => ({
    bytes,
    sheets: baseOf(doc),
    formulas,
    held,
  });
  if (edits.size === 0) {
    const same = saved(original.bytes, original.held);
    return { losses: log.list(), possible: true, write: () => Promise.resolve(same) };
  }
  addHeld(edits, doc, original.held);
  const writer = EditWriter.open(original.bytes, doc, log, formulas, original.held);
  if (!writer || !(await writer.plan(edits))) {
    return null;
  }
  return {
    losses: log.list(),
    possible: true,
    write: async () => {
      const bytes = await writer.write();
      return bytes && saved(bytes, writer.held);
    },
  };
}

/** Any change may give the formulas the file has only the results of another one: they are written again. */
function addHeld(edits: Map<Worksheet, CellMap<string>>, doc: RsfDocument, held: HeldCells): void {
  for (const sheet of doc.sheets) {
    const cells = edits.get(sheet) ?? new Map<number, Map<number, string>>();
    for (const [row, line] of held.get(sheet.id) ?? []) {
      for (const [col, input] of line) {
        if (sheet.getValue(row, col) === input) {
          setCell(cells, row, col, input);
        }
      }
    }
    if (cells.size > 0) {
      edits.set(sheet, cells);
    }
  }
}
