// SPDX-License-Identifier: MIT
/**
 * Adding a document tab to a workbook as a sheet. A CSV table becomes a grid
 * sheet; a Markdown, JSON, YAML or plain-text document becomes a sheet of its
 * kind. A tab dropped on the worksheet strip of a workbook is added this way
 * (see `src/ui/sheet-bar/drop.ts`).
 */
import { bomOf } from '../../core/csv/file-of-rows';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv, isWorkbook, type EditorDocument } from '../../core/editor-document';
import { isValidSheetName } from '../../core/formula';
import { tableFileBaseName } from '../../core/interchange/open-kind';
import { textFileBaseName, type TextFileFormat, type TextFileKind } from '../../core/interchange/text-file';
import { tableInput } from '../../core/interchange/xlsx/cell-input';
import { MAX_WORKSHEETS } from '../../core/rsf/document';
import { keptExtension, type SheetFileForm } from '../../core/workbook/sheet/file-form';
import type { AppState, Tab } from '../state';
import { defaultSheetName } from '../state/defaults';
import { t } from '../i18n';
import type { NotifyPort, UiPort } from '../ports/ui-port';

/** The rows of a CSV table as text, row by row: the form a new sheet takes (see `RsfDocument.fromLossless`). */
export function csvRows(csv: LosslessDocument): string[][] {
  const rows: string[][] = [];
  for (let r = 0; r < csv.rowCount; r++) {
    const row: string[] = [];
    for (let c = 0; c < csv.fieldCount(r); c++) {
      row.push(csv.getValue(r, c));
    }
    rows.push(row);
  }
  return rows;
}

/**
 * A file's name as a sheet's name: the name without the extension its kind
 * gives it (`.md`, `.json`, `.csv`, …).
 */
export function sheetNameBase(fileName: string): string {
  return tableFileBaseName(textFileBaseName(fileName)).trim();
}

/** What a document contributes to a workbook as a sheet: a grid of rows, or one text document of a kind. */
type SheetContent = { kind: 'grid'; rows: string[][] } | { kind: TextFileKind; text: string };

/** A document to take as a sheet: a tab, or a file that was read for it. */
export interface SheetSource {
  name: string;
  doc: EditorDocument;
  textFile: TextFileFormat | null;
  /** How its table is shown, when it is in a tab. */
  view?: Pick<Tab, 'colWidths' | 'wrapCells'>;
}

/**
 * The content a document adds to a workbook as a sheet, or null for a
 * spreadsheet file. A CSV table is a grid; a Markdown, JSON, YAML or plain-text
 * document, whether opened from its file or made as a single text sheet, is
 * its text.
 */
function sheetContentOf(doc: EditorDocument): SheetContent | null {
  if (isCsv(doc)) {
    return { kind: 'grid', rows: csvRows(doc).map((row) => row.map(tableInput)) };
  }
  if (isWorkbook(doc) && doc.sheetCount === 1) {
    const sheet = doc.sheets[0];
    if (sheet.kind !== 'grid') {
      return { kind: sheet.kind, text: sheet.getValue(0, 0) };
    }
  }
  return null;
}

/** How the file of `source` is written, for the sheet to be saved as the same kind of file again. */
function fileFormOf({ name, doc, textFile }: SheetSource): SheetFileForm | undefined {
  const extension = keptExtension(name);
  if (!isCsv(doc)) {
    return (
      (textFile && {
        format: textFile.kind,
        encoding: textFile.encoding,
        bom: textFile.bom,
        lineEnding: textFile.lineEnding,
        ...(extension && { extension }),
      }) ??
      undefined
    );
  }
  const { crlf, lf, cr } = doc.lineEndings;
  const format = doc.jsonl?.format ?? (doc.delimiter === '\t' ? 'tsv' : 'csv');
  return {
    format,
    encoding: doc.encoding,
    bom: bomOf(doc).length > 0,
    lineEnding: crlf > lf && crlf >= cr ? 'crlf' : cr > lf ? 'cr' : 'lf',
    ...(format === 'csv' && doc.delimiter !== ',' && { delimiter: doc.delimiter }),
    ...(extension && { extension }),
  };
}

/**
 * Add the content of `source` to the workbook `target` as a new sheet named
 * after its file, as one undoable step, with its widths and how its file is
 * written. `source` is never written. A spreadsheet file is not added: its
 * sheets refer to one another by name, which the workbook it joins would not
 * keep. Returns the sheet's name, or null when none was added.
 */
export function addAsSheet(state: AppState, ui: NotifyPort, target: Tab, source: SheetSource): string | null {
  const doc = target.doc;
  if (!isWorkbook(doc)) {
    return null;
  }
  if (doc.sheetCount >= MAX_WORKSHEETS) {
    ui.notify(t('notify.sheetLimit', { max: MAX_WORKSHEETS }), 'warn');
    return null;
  }
  const content = sheetContentOf(source.doc);
  if (content === null) {
    ui.notify(t('notify.tabNotSheet', { name: source.name }), 'warn');
    return null;
  }
  const base = sheetNameBase(source.name);
  const name = doc.uniqueSheetName(base && isValidSheetName(base) ? base : defaultSheetName());
  const file = fileFormOf(source);
  // A protected or locked-out target refuses the step itself (see `AppState.pushEntry`).
  if (content.kind !== 'grid') {
    const sheet = state.addDocumentSheet(target, content.kind, name, content.text);
    if (sheet) {
      sheet.file = file;
    }
    return sheet?.name ?? null;
  }
  const sheet = state.addSheetFromValues(target, name, content.rows, (added) => {
    added.file = file;
    if (source.view) {
      added.displayColWidths = source.view.colWidths.slice();
      added.displayWrap = source.view.wrapCells;
    }
    return [];
  });
  return sheet?.name ?? null;
}

/** Add the document tab `source`, which stays open, to the workbook `target` as a sheet. True when one was added. */
export function addSheetFromTab(state: AppState, ui: UiPort, target: Tab, source: Tab): boolean {
  if (source === target) {
    return false;
  }
  const { name, doc, textFile } = source;
  const added = addAsSheet(state, ui, target, { name, doc, textFile, view: source });
  if (added === null) {
    return false;
  }
  ui.notify(t('notify.tabAddedAsSheet', { name: added, file: name }), 'info');
  return true;
}
