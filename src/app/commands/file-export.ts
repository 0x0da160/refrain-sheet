// SPDX-License-Identifier: MIT
/**
 * The explicit, confirmed lossy exports of a document: CSV and TSV (with encoding,
 * delimiter, quoting, line-ending and BOM choices), XLSX, JSON and JSONL; and the
 * text of one Markdown, JSON, YAML or text sheet as a file of its own. The
 * source document is never modified.
 */
import { initCsvEngine } from '../../core/csv/engine';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv, isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import {
  buildCsvExportBytes,
  newCsvExportScan,
  scanCsvExportRow,
  type CsvExportScan,
} from '../../core/interchange/csv-export';
import { forEachIndexSliced, type SliceOptions } from '../../core/scheduler';
import { KEEP_SAVE_OPTIONS, type NcrCellReport } from '../../core/csv/serializer';
import { buildXlsxExport, exportWorkbook, type XlsxExport } from '../../core/interchange/xlsx/export';
import { buildJsonExport } from '../../core/interchange/json-export';
import { buildJsonlExport, jsonlToJson, jsonToJsonl } from '../../core/interchange/jsonl-export';
import { tableFileBaseName, workbookFileBaseName } from '../../core/interchange/open-kind';
import type { Tab } from '../state';
import { saveBytesAs, type SavePickerKind } from '../file-access';
import { getLocale, t } from '../i18n';
import { LARGE_OP_CELLS, pct, withBusyIfLarge } from './shared';
import { serializeTable } from './table-encoding';
import { xlsxFont, xlsxSheetLook } from './xlsx-look';
import { exportLossReport } from './xlsx-report';

import type { FileIoCommands } from './file-io';

/** A text sheet's file extension and save-picker kind, by sheet kind. */
const TEXT_SHEET_FILES: Partial<Record<string, { ext: string; kind: SavePickerKind }>> = {
  markdown: { ext: 'md', kind: 'markdown' },
  json: { ext: 'json', kind: 'json' },
  yaml: { ext: 'yaml', kind: 'yaml' },
  text: { ext: 'txt', kind: 'text' },
};

/** A CSV tab as a file of one worksheet; null when `slices` ended it early. */
async function exportTable(
  doc: LosslessDocument,
  name: string,
  tab: Tab,
  slices: SliceOptions,
): Promise<XlsxExport | null> {
  const rows: string[][] = [];
  /** Reading the rows is the first half of the work, and writing them the second. */
  const half = (index: 0 | 1): SliceOptions => ({
    ...slices,
    onProgress: (done, total) => slices.onProgress?.(index * total + done, 2 * total),
  });
  const completed = await forEachIndexSliced(
    doc.rowCount,
    (r) => rows.push(Array.from({ length: doc.columnCount }, (_, c) => doc.getDisplayValue(r, c))),
    half(0),
  );
  return completed
    ? buildXlsxExport(
        [{ name, rows, colWidths: tab.colWidths }],
        { font: xlsxFont(doc), language: getLocale(), wrap: tab.wrapCells },
        half(1),
      )
    : null;
}

/** The table a one-table export writes. */
interface ExportTable {
  rowCount: number;
  columnCount: number;
  getValue: (row: number, col: number) => string;
  /** The exported file's name, without its extension. */
  base: string;
}

export class FileExporting {
  constructor(private readonly core: FileIoCommands) {}

  /**
   * Explicit, confirmed lossy CSV export of a workbook or a TSV file. The options
   * dialog (encoding, line endings, BOM) doubles as the confirmation; the
   * displayed values are then validated against the chosen encoding in a
   * time-sliced scan behind the progress indicator. Unrepresentable
   * characters cancel the export by default — continuing uses the documented
   * numeric-character-reference replacement and reports the affected cells.
   * Nothing in this flow ever mutates the source document or marks it saved.
   */
  exportCsv(tab: Tab): Promise<boolean> {
    return this.exportSeparated(tab, 'csv');
  }

  /** The CSV export, always separated by tabs and named `.tsv`. */
  exportTsv(tab: Tab): Promise<boolean> {
    return this.exportSeparated(tab, 'tsv');
  }

  private async exportSeparated(tab: Tab, format: 'csv' | 'tsv'): Promise<boolean> {
    const doc = tab.doc;
    const table = await this.chooseTable(tab);
    if (!table) {
      return false;
    }
    const options =
      format === 'tsv'
        ? await this.core.ui.chooseExportTsv(tab.name)
        : await this.core.ui.chooseExportCsv(tab.name, doc.delimiter);
    if (!options || tab.doc !== doc) {
      return false;
    }
    const name = `${table.base}.${format}`;
    const label = t('loading.exporting', { name });
    const large = table.rowCount * table.columnCount > LARGE_OP_CELLS;

    // Sliced, read-only scan of the chosen worksheet's displayed (calculated)
    // values. Aborts — producing nothing — if the tab's document changes.
    const scanValues = async (allowNcr: boolean): Promise<CsvExportScan | null> => {
      const scan = newCsvExportScan();
      const completed = await forEachIndexSliced(
        table.rowCount,
        (r) => {
          const values: string[] = [];
          for (let c = 0; c < table.columnCount; c++) {
            values.push(table.getValue(r, c));
          }
          scanCsvExportRow(scan, r, values, options.encoding, allowNcr);
        },
        {
          onProgress: (done, total) =>
            this.core.ui.setBusy(`${label} (${pct(done, total)}%)`, pct(done, total)),
          shouldStop: () => tab.doc !== doc,
        },
      );
      return completed && tab.doc === doc ? scan : null;
    };

    let scan = await withBusyIfLarge(large, this.core.ui, label, () => scanValues(false));
    if (!scan) {
      return false;
    }
    let ncrReports: NcrCellReport[] = [];
    if (scan.unrepresentable.length > 0) {
      const proceed = await this.core.ui.confirmUnrepresentable(
        t(`encoding.${options.encoding}`),
        scan.unrepresentable,
      );
      if (!proceed) {
        return false; // cancel by default; the document is untouched
      }
      scan = await withBusyIfLarge(large, this.core.ui, label, () => scanValues(true));
      if (!scan) {
        return false;
      }
      ncrReports = scan.ncrReplacements;
    }
    const rows = scan.rows;
    const bytes = await withBusyIfLarge(large, this.core.ui, label, () =>
      buildCsvExportBytes(rows, doc.delimiter, options),
    );
    if (!(await this.saveExport(name, bytes, format, ['notify.exportedCsv', 'notify.exportedCsvDownload']))) {
      return false;
    }
    if (ncrReports.length > 0) {
      await this.core.ui.notifyNcr(ncrReports);
    }
    return true;
  }

  /**
   * Explicit, confirmed XLSX export. XLSX holds several worksheets, so a
   * workbook is written whole, in tab order, with its formulas, looks and
   * objects as far as the format has them; what it cannot hold is listed
   * once the file is saved. The dialog can ask for results instead of
   * formulas. A CSV tab becomes a one-worksheet file of its text and
   * numbers. Nothing in this flow ever mutates the source document or marks
   * it saved.
   */
  async exportXlsx(tab: Tab): Promise<boolean> {
    const doc = tab.doc;
    const choice = await this.core.ui.chooseExportXlsx(tab.name, isWorkbook(doc));
    if (!choice || tab.doc !== doc) {
      return false;
    }
    const base = tableFileBaseName(workbookFileBaseName(tab.name));
    const name = `${base}.xlsx`;
    const label = t('loading.exporting', { name });
    const cells = isWorkbook(doc)
      ? doc.sheets.reduce((sum, sheet) => sum + sheet.rowCount * sheet.columnCount, 0)
      : doc.rowCount * doc.columnCount;
    const slices: SliceOptions = {
      onProgress: (done, total) => this.core.ui.setBusy(`${label} (${pct(done, total)}%)`, pct(done, total)),
      shouldStop: () => tab.doc !== doc,
    };
    const made = await withBusyIfLarge(cells > LARGE_OP_CELLS, this.core.ui, label, async () => {
      await initCsvEngine(); // compression runs in the WASM codec when available
      return isWorkbook(doc)
        ? exportWorkbook(doc, {
            font: xlsxFont(doc),
            values: choice.values,
            look: (sheet) => xlsxSheetLook(tab, doc, sheet),
            toPng: this.core.toPng,
            ...slices,
          })
        : exportTable(doc, base, tab, slices);
    });
    if (!made || tab.doc !== doc) {
      return false;
    }
    if (
      !(await this.saveExport(name, made.bytes, 'xlsx', [
        'notify.exportedXlsx',
        'notify.exportedXlsxDownload',
      ]))
    ) {
      return false;
    }
    const before = tab.xlsx?.notCarried ?? [];
    if (made.losses.length + before.length > 0) {
      await this.core.ui.showLossReport(exportLossReport(name, made.losses, before));
    }
    return true;
  }

  /**
   * Explicit, confirmed lossy JSON export. Unlike XLSX (which natively holds
   * every worksheet), a plain JSON document has no worksheet concept, so —
   * like CSV export — an RSF workbook with more than one worksheet requires
   * an explicit choice (`chooseExportSheet`) rather than exporting every
   * worksheet. The chosen worksheet's first row supplies the JSON object
   * field names; every following row becomes one record (see
   * `buildJsonExport`). Cells carry only their calculated/display values. A
   * JSONL file, or a JSON array opened as a table, has every value's type
   * already, so its own records are written.
   * Nothing in this flow ever mutates the source document or marks it saved.
   */
  exportJson(tab: Tab): Promise<boolean> {
    return this.exportRecords(tab, 'json');
  }

  /** The JSON export, with one object on each line instead of one array (see `buildJsonlExport`). */
  exportJsonl(tab: Tab): Promise<boolean> {
    return this.exportRecords(tab, 'jsonl');
  }

  private async exportRecords(tab: Tab, format: 'json' | 'jsonl'): Promise<boolean> {
    const doc = tab.doc;
    const table = await this.chooseTable(tab);
    if (!table) {
      return false;
    }
    const { rowCount, columnCount, getValue } = table;

    const confirmed = await (format === 'json'
      ? this.core.ui.confirmExportJson(tab.name)
      : this.core.ui.confirmExportJsonl(tab.name));
    if (!confirmed || tab.doc !== doc) {
      return false;
    }

    const name = `${table.base}.${format}`;
    const label = t('loading.exporting', { name });
    const large = rowCount * columnCount > LARGE_OP_CELLS;

    // Sliced, read-only scan of the chosen worksheet's displayed (calculated)
    // values. Aborts — producing nothing — if the tab's document changes.
    const scanRows = async (): Promise<string[][] | null> => {
      const rows: string[][] = [];
      const completed = await forEachIndexSliced(
        rowCount,
        (r) => {
          const values: string[] = [];
          for (let c = 0; c < columnCount; c++) {
            values.push(getValue(r, c));
          }
          rows.push(values);
        },
        {
          onProgress: (done, total) =>
            this.core.ui.setBusy(`${label} (${pct(done, total)}%)`, pct(done, total)),
          shouldStop: () => tab.doc !== doc,
        },
      );
      return completed && tab.doc === doc ? rows : null;
    };

    let build: () => Uint8Array;
    if (isCsv(doc) && doc.jsonl !== null) {
      const file = serializeTable(this.core.ui, tab, doc, KEEP_SAVE_OPTIONS, false);
      if (!file?.ok) {
        return false;
      }
      const from = doc.jsonl.format;
      build = () =>
        from === format ? file.bytes : from === 'json' ? jsonToJsonl(file.bytes) : jsonlToJson(file.bytes);
    } else {
      const rows = await withBusyIfLarge(large, this.core.ui, label, scanRows);
      if (!rows) {
        return false;
      }
      build = () => (format === 'json' ? buildJsonExport(rows) : buildJsonlExport(rows).bytes);
    }
    const bytes = await withBusyIfLarge(large, this.core.ui, label, build);
    return this.saveExport(name, bytes, format, ['notify.exportedJson', 'notify.exportedJsonDownload']);
  }

  /**
   * The active Markdown, JSON, YAML or text sheet's text as a file of its
   * own (`<sheet name>.md` / `.json` / `.yaml` / `.txt`), UTF-8 without a
   * BOM, exactly as the sheet holds it. Nothing is lost, so there is no
   * confirmation; the picker opens straight from the menu click.
   */
  async exportSheetText(tab: Tab): Promise<boolean> {
    if (!isWorkbook(tab.doc)) {
      return false;
    }
    const sheet = tab.doc.activeSheet;
    const file = TEXT_SHEET_FILES[sheet.kind];
    if (!file) {
      return false;
    }
    const base = sheet.name.replace(/\.(md|markdown|json|ya?ml|txt)$/i, '');
    const name = `${base}.${file.ext}`;
    const bytes = new TextEncoder().encode(sheet.getValue(0, 0));
    return this.saveExport(name, bytes, file.kind, [
      'notify.exportedSheetText',
      'notify.exportedSheetTextDownload',
    ]);
  }

  /**
   * The table a one-table export (CSV, TSV, JSON, JSONL) writes: a CSV-kind tab's
   * own, or one worksheet of a workbook (`chooseGridSheet`), with the values
   * as shown and the exported file's name without its extension. A workbook
   * of several worksheets has the exported one in that name, so exports from
   * one workbook do not collide. Null when the export stops.
   */
  private async chooseTable(tab: Tab): Promise<ExportTable | null> {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return {
        rowCount: doc.rowCount,
        columnCount: doc.columnCount,
        getValue: (row, col) => doc.getDisplayValue(row, col),
        base: tableFileBaseName(tab.name),
      };
    }
    const sheet = await this.chooseGridSheet(tab, doc);
    if (!sheet) {
      return null;
    }
    const base = workbookFileBaseName(tab.name);
    return {
      rowCount: sheet.rowCount,
      columnCount: sheet.columnCount,
      getValue: (row, col) => doc.getSheetDisplayValue(sheet.id, row, col),
      base: doc.sheetCount > 1 ? `${base}-${sheet.name}` : base,
    };
  }

  /**
   * The grid worksheet a one-worksheet export (CSV, TSV, JSON, JSONL) writes. A
   * multi-worksheet workbook requires an explicit choice
   * (`chooseExportSheet`) — the export never silently takes the active
   * worksheet — and the dialog states that only that worksheet is written
   * and that formulas become their calculated values. A Markdown, JSON, YAML
   * or text worksheet has no grid to write, so it is left out of the choice
   * entirely. Null when the export stops: no grid worksheet (after a
   * warning), the choice cancelled, or the tab's document replaced meanwhile.
   */
  private async chooseGridSheet(tab: Tab, doc: RsfDocument): Promise<Worksheet | null> {
    const exportable = doc.sheets.filter((s) => s.kind === 'grid');
    if (exportable.length === 0) {
      this.core.ui.notify(t('notify.noExportableSheet'), 'warn');
      return null;
    }
    let sheetId = exportable.some((s) => s.id === doc.activeSheetId) ? doc.activeSheetId : exportable[0].id;
    if (exportable.length > 1) {
      const chosen = await this.core.ui.chooseExportSheet(
        exportable.map((s) => ({ id: s.id, name: s.name })),
        sheetId,
      );
      if (chosen === null || tab.doc !== doc) {
        return null;
      }
      sheetId = chosen;
    }
    return doc.sheetById(sheetId);
  }

  /**
   * Write an export's bytes as `name` and say where they went: `saved` when
   * the file was written in place, `downloaded` (with the download's name)
   * when it went to the browser's downloads. False when the write failed or
   * was cancelled.
   */
  private async saveExport(
    name: string,
    bytes: Uint8Array,
    kind: SavePickerKind,
    [saved, downloaded]: readonly [string, string],
  ): Promise<boolean> {
    const written = await this.core.runSaveStep(name, () => saveBytesAs(this.core.dom, name, bytes, kind));
    if (!written.ok) {
      return false;
    }
    const outcome = written.value;
    this.core.ui.notify(
      outcome.mode === 'overwrite'
        ? t(saved, { name })
        : t(downloaded, { name: outcome.downloadName ?? name }),
      'info',
    );
    return true;
  }
}
