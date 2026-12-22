// SPDX-License-Identifier: MIT
/**
 * The explicit, confirmed lossy exports of a document: CSV (with encoding,
 * delimiter, quoting, line-ending and BOM choices), XLSX, and JSON; and the
 * text of one Markdown, JSON, YAML or text sheet as a file of its own. The
 * source document is never modified.
 */
import { initCsvEngine } from '../../core/csv/csv-engine';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/workbook/rsf-document';
import type { Worksheet } from '../../core/workbook/worksheet';
import {
  buildCsvExportBytes,
  newCsvExportScan,
  scanCsvExportRow,
  type CsvExportScan,
} from '../../core/interchange/csv-export';
import { forEachIndexSliced, type SliceOptions } from '../../core/scheduler';
import type { NcrCellReport } from '../../core/csv/serializer';
import {
  buildXlsxExport,
  exportWorkbook,
  type XlsxExport,
  type XlsxExportOptions,
} from '../../core/interchange/xlsx-export';
import { buildJsonExport } from '../../core/interchange/json-export';
import type { Tab } from '../state';
import { saveBytesAs, type SavePickerKind } from '../file-access';
import { getLocale, t } from '../i18n';
import { LARGE_OP_CELLS, pct, withBusyIfLarge } from './shared';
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

export class FileExporting {
  constructor(private readonly core: FileIoCommands) {}

  /**
   * Explicit, confirmed lossy CSV export of an RSF document. The options
   * dialog (encoding, line endings, BOM) doubles as the confirmation; the
   * displayed values are then validated against the chosen encoding in a
   * time-sliced scan behind the progress indicator. Unrepresentable
   * characters cancel the export by default — continuing uses the documented
   * numeric-character-reference replacement and reports the affected cells.
   * Nothing in this flow ever mutates the source document or marks it saved.
   */
  async exportCsv(tab: Tab): Promise<boolean> {
    if (!isWorkbook(tab.doc)) {
      return false;
    }
    const doc = tab.doc;
    const sheet = await this.chooseGridSheet(tab, doc);
    if (!sheet) {
      return false;
    }
    const sheetId = sheet.id;
    const options = await this.core.ui.chooseExportCsv(tab.name, doc.delimiter);
    if (!options || tab.doc !== doc) {
      return false;
    }
    const base = tab.name.replace(/\.(rsf|rcsv)$/i, '');
    // A multi-worksheet workbook names the exported worksheet in the file name
    // so several exports from one workbook do not collide.
    const name = (doc.sheetCount > 1 ? `${base}-${sheet.name}` : base) + '.csv';
    const label = t('loading.exporting', { name });
    const large = sheet.rowCount * sheet.columnCount > LARGE_OP_CELLS;

    // Sliced, read-only scan of the chosen worksheet's displayed (calculated)
    // values. Aborts — producing nothing — if the tab's document changes.
    const scanValues = async (allowNcr: boolean): Promise<CsvExportScan | null> => {
      const scan = newCsvExportScan();
      const completed = await forEachIndexSliced(
        sheet.rowCount,
        (r) => {
          const values: string[] = [];
          for (let c = 0; c < sheet.columnCount; c++) {
            values.push(doc.getSheetDisplayValue(sheetId, r, c));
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
    if (!(await this.saveExport(name, bytes, 'csv', ['notify.exportedCsv', 'notify.exportedCsvDownload']))) {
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
   * numbers. `toPng` draws a picture of a type the format does not have.
   * Nothing in this flow ever mutates the source document or marks it saved.
   */
  async exportXlsx(tab: Tab, toPng: XlsxExportOptions['toPng']): Promise<boolean> {
    const doc = tab.doc;
    const choice = await this.core.ui.chooseExportXlsx(tab.name, isWorkbook(doc));
    if (!choice || tab.doc !== doc) {
      return false;
    }
    const base = tab.name.replace(/\.(rsf|rcsv|csv|tsv|txt)$/i, '');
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
            toPng,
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
    if (made.losses.length > 0) {
      await this.core.ui.showLossReport(exportLossReport(name, made.losses));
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
   * `buildJsonExport`). Cells carry only their calculated/display values.
   * Nothing in this flow ever mutates the source document or marks it saved.
   */
  async exportJson(tab: Tab): Promise<boolean> {
    const doc = tab.doc;
    let rowCount: number;
    let columnCount: number;
    let getValue: (r: number, c: number) => string;
    let base: string;

    if (isWorkbook(doc)) {
      const sheet = await this.chooseGridSheet(tab, doc);
      if (!sheet) {
        return false;
      }
      const sheetId = sheet.id;
      rowCount = sheet.rowCount;
      columnCount = sheet.columnCount;
      getValue = (r, c) => doc.getSheetDisplayValue(sheetId, r, c);
      base = tab.name.replace(/\.(rsf|rcsv)$/i, '') + (doc.sheetCount > 1 ? `-${sheet.name}` : '');
    } else {
      rowCount = doc.rowCount;
      columnCount = doc.columnCount;
      getValue = (r, c) => doc.getDisplayValue(r, c);
      base = tab.name.replace(/\.(rsf|rcsv|csv|tsv|txt)$/i, '');
    }

    const confirmed = await this.core.ui.confirmExportJson(tab.name);
    if (!confirmed || tab.doc !== doc) {
      return false;
    }

    const name = `${base}.json`;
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

    const rows = await withBusyIfLarge(large, this.core.ui, label, scanRows);
    if (!rows) {
      return false;
    }
    const bytes = await withBusyIfLarge(large, this.core.ui, label, () => buildJsonExport(rows));
    return this.saveExport(name, bytes, 'json', ['notify.exportedJson', 'notify.exportedJsonDownload']);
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
   * The grid worksheet a one-worksheet export (CSV, JSON) writes. A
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
