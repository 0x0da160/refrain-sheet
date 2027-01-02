// SPDX-License-Identifier: MIT
/**
 * The explicit, confirmed lossy exports of a document: CSV and TSV (with encoding,
 * delimiter, quoting, line-ending and BOM choices), XLSX, JSON and JSONL; and one
 * sheet of a workbook as a file of its own. The
 * source document is never modified.
 */
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import { encodeText, findUnrepresentableChars, isUtf16 } from '../../core/csv/encoding';
import { initCsvEngine } from '../../core/csv/engine';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv, isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import {
  buildCsvExportBytes,
  DEFAULT_CSV_EXPORT_OPTIONS,
  newCsvExportScan,
  scanCsvExportRow,
  type CsvExportOptions,
  type CsvExportScan,
} from '../../core/interchange/csv-export';
import { forEachIndexSliced, type SliceOptions } from '../../core/scheduler';
import { KEEP_SAVE_OPTIONS, type NcrCellReport } from '../../core/csv/serializer';
import { buildXlsxExport, exportWorkbook, type XlsxExport } from '../../core/interchange/xlsx/export';
import { buildJsonExport } from '../../core/interchange/json-export';
import { buildJsonlExport, jsonlToJson, jsonToJsonl } from '../../core/interchange/jsonl-export';
import { usedRows } from '../../core/interchange/convert';
import { textFileBaseName, type TextFileKind } from '../../core/interchange/text-file';
import { extensionOf, type SheetFileForm } from '../../core/workbook/sheet/file-form';
import { tableFileBaseName, workbookFileBaseName } from '../../core/interchange/open-kind';
import type { Tab } from '../state';
import { currentTable } from '../state/after-save';
import type { SavePickerKind } from '../file-access';
import { getLocale, t } from '../i18n';
import { readUnchanged } from './long-read';
import { LARGE_OP_CELLS, showProgress, withBusyIfLarge } from './shared';
import { serializeTable } from './table-encoding';
import { writeCopy } from './write-file';
import { xlsxFont, xlsxSheetLook } from './xlsx-look';
import { exportLossReport } from './xlsx-report';

import type { FileIoCommands } from './file-io';

const SHEET_EXPORTED = ['notify.exportedSheetText', 'notify.exportedSheetTextDownload'] as const;

/** A sheet's name as that of a file, without the extension it may have been given. */
const baseOf = (name: string): string => textFileBaseName(tableFileBaseName(name));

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

/** A table as it is now. */
interface TableNow {
  rowCount: number;
  columnCount: number;
  getValue: (row: number, col: number) => string;
}

/** What a one-table export writes. */
interface ExportTable {
  /** The exported file's name, without its extension. */
  base: string;
  /** Whether the empty rows and columns after its content are left out. */
  isTrimmed?: boolean;
  /** The table as the tab holds it when asked, after a save too. Null once it is gone from there. */
  now: () => TableNow | null;
}

const tableNow = (
  { rowCount, columnCount }: Pick<TableNow, 'rowCount' | 'columnCount'>,
  getValue: TableNow['getValue'],
): TableNow => ({ rowCount, columnCount, getValue });

const isLarge = ({ rowCount, columnCount }: TableNow): boolean => rowCount * columnCount > LARGE_OP_CELLS;

/** The values of one worksheet, as shown. */
function sheetTable(tab: Tab, doc: RsfDocument, sheet: Worksheet): ExportTable {
  const base = workbookFileBaseName(tab.name);
  return {
    base: doc.sheetCount > 1 ? `${base}-${sheet.name}` : base,
    now: () => {
      const isThere = tab.doc === doc && doc.sheetById(sheet.id) !== null;
      return isThere ? tableNow(sheet, (row, col) => doc.getSheetDisplayValue(sheet.id, row, col)) : null;
    },
  };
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
    const table = await this.chooseTable(tab);
    if (!table) {
      return false;
    }
    const { delimiter } = tab.doc;
    const options =
      format === 'tsv'
        ? await this.core.ui.chooseExportTsv(tab.name)
        : await this.core.ui.chooseExportCsv(tab.name, delimiter);
    return !!options && this.writeSeparated(tab, table, format, { ...options, documentDelimiter: delimiter });
  }

  /** Write `table` as a CSV or TSV file, asking first when its characters do not all fit the encoding. */
  private async writeSeparated(
    tab: Tab,
    table: ExportTable,
    format: 'csv' | 'tsv',
    options: CsvExportOptions & { documentDelimiter: DelimiterId; extension?: string },
  ): Promise<boolean> {
    const chosen = table.now();
    if (!chosen) {
      return false;
    }
    const name = `${table.base}.${options.extension ?? format}`;
    const label = t('loading.exporting', { name });
    const large = isLarge(chosen);
    const scanValues = (allowNcr: boolean): Promise<CsvExportScan | null> =>
      this.readRows(tab, table, label, newCsvExportScan, (scan, r, values) =>
        scanCsvExportRow(scan, r, values, options.encoding, allowNcr),
      );

    let scan = await scanValues(false);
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
      scan = await scanValues(true);
      if (!scan) {
        return false;
      }
      ncrReports = scan.ncrReplacements;
    }
    const rows = table.isTrimmed ? usedRows(scan.rows) : scan.rows;
    const bytes = await withBusyIfLarge(large, this.core.ui, label, () =>
      buildCsvExportBytes(rows, options.documentDelimiter, options),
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
    const before = tab.doc;
    const choice = await this.core.ui.chooseExportXlsx(tab.name, isWorkbook(before));
    const doc = currentTable(tab, before);
    if (!choice || !doc) {
      return false;
    }
    const base = tableFileBaseName(workbookFileBaseName(tab.name));
    const name = `${base}.xlsx`;
    const label = t('loading.exporting', { name });
    const cells = isWorkbook(doc)
      ? doc.sheets.reduce((sum, sheet) => sum + sheet.rowCount * sheet.columnCount, 0)
      : doc.rowCount * doc.columnCount;
    const made = await withBusyIfLarge(cells > LARGE_OP_CELLS, this.core.ui, label, async () => {
      await initCsvEngine(); // compression runs in the WASM codec when available
      return readUnchanged(tab, async (isChanged) => {
        const now = currentTable(tab, doc);
        const slices: SliceOptions = {
          onProgress: (done, total) => showProgress(this.core.ui, label, done, total),
          shouldStop: isChanged,
        };
        if (!now || !isWorkbook(now)) {
          return now && exportTable(now, base, tab, slices);
        }
        return exportWorkbook(now, {
          font: xlsxFont(now),
          values: choice.values,
          look: (sheet) => xlsxSheetLook(tab, now, sheet),
          toPng: this.core.toPng,
          ...slices,
        });
      });
    });
    if (!made) {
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
    const notCarried = tab.xlsx?.notCarried ?? [];
    if (made.losses.length + notCarried.length > 0) {
      await this.core.ui.showLossReport(exportLossReport(name, made.losses, notCarried));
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
    const table = await this.chooseTable(tab);
    if (!table) {
      return false;
    }

    const confirmed = await (format === 'json'
      ? this.core.ui.confirmExportJson(tab.name)
      : this.core.ui.confirmExportJsonl(tab.name));
    const chosen = table.now();
    if (!confirmed || !chosen) {
      return false;
    }

    const name = `${table.base}.${format}`;
    const label = t('loading.exporting', { name });
    const { doc } = tab;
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
      const rows = await this.readAllRows(tab, table, label);
      if (!rows) {
        return false;
      }
      build = () => (format === 'json' ? buildJsonExport(rows) : buildJsonlExport(rows).bytes);
    }
    const bytes = await withBusyIfLarge(isLarge(chosen), this.core.ui, label, build);
    return this.saveExport(name, bytes, format, ['notify.exportedJson', 'notify.exportedJsonDownload']);
  }

  /**
   * Read the displayed (calculated) values of `table` in slices into what `start` makes, a row at a time with `add`,
   * and again from the start when they are edited or saved meanwhile. Null when the table is gone.
   */
  private async readRows<T>(
    tab: Tab,
    table: ExportTable,
    label: string,
    start: () => T,
    add: (into: T, row: number, values: string[]) => void,
  ): Promise<T | null> {
    const first = table.now();
    return withBusyIfLarge(first !== null && isLarge(first), this.core.ui, label, () =>
      readUnchanged(tab, async (isChanged) => {
        const now = table.now();
        if (!now) {
          return null;
        }
        const { rowCount, columnCount, getValue } = now;
        const into = start();
        const completed = await forEachIndexSliced(
          rowCount,
          (row) => {
            const values: string[] = [];
            for (let col = 0; col < columnCount; col++) {
              values.push(getValue(row, col));
            }
            add(into, row, values);
          },
          {
            onProgress: (done, total) => showProgress(this.core.ui, label, done, total),
            shouldStop: isChanged,
          },
        );
        return completed ? into : null;
      }),
    );
  }

  private readAllRows(tab: Tab, table: ExportTable, label: string): Promise<string[][] | null> {
    return this.readRows(
      tab,
      table,
      label,
      (): string[][] => [],
      (all, _row, values) => all.push(values),
    );
  }

  /** The values of the table in front as shown, for Sheet > Convert; null when it is not one, or is gone. */
  async readActiveTable(tab: Tab): Promise<string[][] | null> {
    const { doc } = tab;
    const table = isWorkbook(doc) ? sheetTable(tab, doc, doc.activeSheet) : await this.chooseTable(tab);
    return table && this.readAllRows(tab, table, t('loading.exporting', { name: tab.name }));
  }

  /**
   * The active sheet as a file of its own, named after it, whatever the other
   * sheets of the workbook are: in the format it was taken from
   * (`Worksheet.file`), with the same encoding, line endings and delimiter.
   * A text sheet made here is UTF-8 without a BOM, exactly as the sheet holds
   * it; a sheet of cells made here asks how to write its CSV file. The
   * workbook is not changed, and stays the file that is open.
   */
  async exportSheet(tab: Tab): Promise<boolean> {
    const { doc } = tab;
    if (!isWorkbook(doc)) {
      return false;
    }
    const sheet = doc.activeSheet;
    const form = sheet.file;
    if (sheet.kind !== 'grid') {
      return this.exportTextSheet(sheet, form?.format === sheet.kind ? form : undefined);
    }
    const table: ExportTable = { ...sheetTable(tab, doc, sheet), base: baseOf(sheet.name), isTrimmed: true };
    if (form?.format === 'json' || form?.format === 'jsonl') {
      const name = `${table.base}.${extensionOf(form)}`;
      const rows = await this.readAllRows(tab, table, t('loading.exporting', { name }));
      if (!rows) {
        return false;
      }
      const used = usedRows(rows);
      const bytes = form.format === 'json' ? buildJsonExport(used) : buildJsonlExport(used).bytes;
      return this.saveExport(name, bytes, form.format, SHEET_EXPORTED);
    }
    const documentDelimiter = form?.format === 'tsv' ? '\t' : ',';
    if (form?.format === 'csv' || form?.format === 'tsv') {
      return this.writeSeparated(tab, table, form.format, {
        ...DEFAULT_CSV_EXPORT_OPTIONS,
        encoding: form.encoding,
        bom: form.bom,
        lineEnding: form.lineEnding,
        delimiter: form.delimiter ?? 'keep',
        documentDelimiter,
        extension: extensionOf(form),
      });
    }
    const options = await this.core.ui.chooseExportCsv(sheet.name, documentDelimiter);
    return !!options && this.writeSeparated(tab, table, 'csv', { ...options, documentDelimiter });
  }

  private exportTextSheet(sheet: Worksheet, form: SheetFileForm | undefined): Promise<boolean> {
    const kind = sheet.kind as TextFileKind;
    const held = sheet.getValue(0, 0);
    const eol = form && { lf: '\n', crlf: '\r\n', cr: '\r' }[form.lineEnding];
    const text = eol === undefined ? held : held.replace(/\r\n|\r|\n/g, eol);
    const encoding = form?.encoding ?? 'utf-8';
    const bom = isUtf16(encoding) || (form?.bom === true && encoding === 'utf-8') ? '\ufeff' : '';
    // What the file's own encoding has no character for is written as UTF-8 rather than lost.
    const isHeld = encoding === 'utf-8' || findUnrepresentableChars(text, encoding).length === 0;
    const bytes = encodeText(bom + text, isHeld ? encoding : 'utf-8');
    if (!isHeld) {
      this.core.ui.notify(t('notify.sheetAsUtf8', { encoding: t(`encoding.${encoding}`) }), 'warn');
    }
    const extension = extensionOf(form ?? { format: kind, encoding: 'utf-8', bom: false, lineEnding: 'lf' });
    return this.saveExport(`${baseOf(sheet.name)}.${extension}`, bytes, kind, SHEET_EXPORTED);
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
        base: tableFileBaseName(tab.name),
        now: () => {
          const now = currentTable(tab, doc);
          return now && tableNow(now, (row, col) => now.getDisplayValue(row, col));
        },
      };
    }
    const sheet = await this.chooseGridSheet(tab, doc);
    if (!sheet) {
      return null;
    }
    return sheetTable(tab, doc, sheet);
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
   * Write an export's bytes to a file the user picks and say where they went:
   * `saved` when the file was written, `downloaded` when the browser was given
   * them to download. False when nothing was written, which the user knows:
   * they cancelled, or were asked what to do when it failed.
   */
  private async saveExport(
    name: string,
    bytes: Uint8Array,
    kind: SavePickerKind,
    [saved, downloaded]: readonly [string, string],
  ): Promise<boolean> {
    const written = await writeCopy(this.core, { name, bytes, of: 'export' }, kind);
    if (!written) {
      return false;
    }
    this.core.ui.notify(t(written.mode === 'overwrite' ? saved : downloaded, { name: written.name }), 'info');
    return true;
  }
}
