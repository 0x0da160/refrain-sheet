// SPDX-License-Identifier: MIT
/**
 * File > New, New CSV, New TSV, New JSONL and New Markdown / JSON / YAML: blank documents in a
 * new active tab; and Help ▸ Open a Sample, a document with something in it
 * for each file format. A part of `FileIoCommands` (`fileIo.creating`).
 */
import { initCsvEngine } from '../../core/csv/engine';
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import { LosslessDocument } from '../../core/csv/lossless-document';
import { isValidSheetName } from '../../core/formula';
import { exportWorkbook } from '../../core/interchange/xlsx/export';
import { RsfDocument, NEW_DOC_ROWS, NEW_DOC_COLS, RSF_EXTENSION } from '../../core/rsf/document';
import type { CellStyle } from '../../core/workbook/cell/style';
import type { AppState, Tab } from '../state';
import { defaultSheetName } from '../state/defaults';
import { getLocale, t } from '../i18n';
import type { TableFormat } from '../table-format';
import type { FileIoCommands } from './file-io';
import { SAMPLE_FORMATS, sampleRows, sampleText, type SampleKind } from './samples';
import { CSV_EXTENSION, JSONL_EXTENSION, TSV_EXTENSION, XLSX_EXTENSION } from './shared';
import { xlsxFont } from './xlsx-look';
import { showXlsx } from './xlsx-open';

/** The kinds of document File > New can create besides RSF and CSV. */
export type NewTextFileKind = 'markdown' | 'json' | 'yaml' | 'text';

const NEW_TEXT_EXTENSIONS: Record<NewTextFileKind, string> = {
  markdown: '.md',
  json: '.json',
  yaml: '.yaml',
  text: '.txt',
};

const NEW_TABLES: Record<TableFormat, { extension: string; delimiter: DelimiterId }> = {
  csv: { extension: CSV_EXTENSION, delimiter: ',' },
  tsv: { extension: TSV_EXTENSION, delimiter: '\t' },
  jsonl: { extension: JSONL_EXTENSION, delimiter: ',' },
};

export class NewDocuments {
  /** Blank-document counter so each File > New tab gets a distinct default name. */
  private newDocCount = 0;
  /** Blank-document counters for File > New CSV, New TSV and New JSONL, so each tab gets a distinct default name. */
  private readonly newTableCounts: Record<TableFormat, number> = { csv: 0, tsv: 0, jsonl: 0 };
  /** Blank-document counters for File > New Markdown / JSON / YAML, one per kind. */
  private readonly newTextDocCounts: Partial<Record<NewTextFileKind, number>> = {};
  /** Counters for Help ▸ Open a Sample, one per sample, so each copy gets a distinct name. */
  private readonly sampleCounts: Partial<Record<SampleKind, number>> = {};

  private readonly state: AppState;

  constructor(private readonly core: FileIoCommands) {
    this.state = core.state;
  }

  /**
   * File > New: create a blank spreadsheet document in a new active tab. New
   * documents are RSF because a blank spreadsheet may gain formulas,
   * structural edits, metadata, and user-defined dimensions that a plain CSV
   * cannot hold. The document starts unsaved (marked dirty) and is saved as
   * `.rsf`; its filename and location are chosen on the first save. Creating
   * it never mutates any other open document.
   */
  newDocument(): Tab {
    this.newDocCount += 1;
    const suffix = this.newDocCount > 1 ? `-${this.newDocCount}` : '';
    const name = `${t('untitled.new')}${suffix}${RSF_EXTENSION}`;
    const doc = RsfDocument.blank(name, NEW_DOC_ROWS, NEW_DOC_COLS, defaultSheetName(), getLocale());
    return this.state.addTab(name, doc, null);
  }

  /**
   * File > New CSV: create a blank, byte-preserving CSV document in a new
   * active tab (#396) — the CSV counterpart of `newDocument`'s blank RSF
   * spreadsheet. The starting content is a single blank line (one empty
   * row/column) rather than zero bytes: a genuinely empty (0-row) document
   * renders no selectable cell at all (see `Grid.refresh`'s `grid.empty`
   * state), which would leave a freshly created tab with no way to select a
   * cell, paste, or insert a row — a dead end for a command whose whole
   * point is to start editing. Unlike `newDocument`'s RSF workbook, the tab
   * is not force-marked dirty: `LosslessDocument.isDirty` tracks actual
   * edits, so an untouched new CSV closes silently, exactly like opening a
   * real file and not touching it. Its filename and location are chosen in
   * the browser's Save dialog on the first save (as `.csv`; a browser without
   * one downloads it), and later saves overwrite the file picked there.
   * Creating it never mutates any other open document.
   */
  newCsvDocument(): Tab {
    return this.newTable('csv');
  }

  /** File > New TSV: as {@link newCsvDocument}, separated by tabs and saved as `.tsv`. */
  newTsvDocument(): Tab {
    return this.newTable('tsv');
  }

  /**
   * File > New JSONL: the same blank table, whose first save writes it as
   * JSON Lines (`buildJsonlExport`), with the keys from row 1. From then on
   * the tab holds that file, as one that was opened (`jsonl.ts`).
   */
  newJsonlDocument(): Tab {
    return this.newTable('jsonl');
  }

  private newTable(format: TableFormat): Tab {
    const count = (this.newTableCounts[format] += 1);
    const { extension, delimiter } = NEW_TABLES[format];
    const name = `${t('untitled.new')}${count > 1 ? `-${count}` : ''}${extension}`;
    return this.tableTab(name, LosslessDocument.fromBytes(new TextEncoder().encode('\n'), { delimiter }));
  }

  /** A new tab holding the table `doc`, as yet unsaved anywhere. */
  private tableTab(name: string, doc: LosslessDocument, more: Partial<Tab> = {}): Tab {
    // Until the first save there is no on-disk byte layout to protect, so
    // row/column structural edits are allowed directly on this CSV document
    // (#479) — see `Tab.neverSaved` and `StructuralOpsState`.
    return this.state.addTab(name, doc, null, false, { neverSaved: true, ...more });
  }

  /**
   * File > New TSV, JSONL or Text File > Markdown / JSON / YAML / Plain Text (and the
   * home screen's buttons):
   * create an empty document of that kind in a new active tab — the same
   * one-worksheet editor a `.md` / `.json` / `.yaml` file opens in. It has
   * no file yet, so the first save opens the Save dialog, where the file is
   * named (a browser without one downloads it), as UTF-8 with LF line
   * endings; the tab then keeps that file and later saves overwrite it.
   * Like File > New CSV, an untouched new document closes without asking.
   */
  newTextDocument(kind: NewTextFileKind): Tab {
    const count = (this.newTextDocCounts[kind] ?? 0) + 1;
    this.newTextDocCounts[kind] = count;
    const base = `${t('untitled.new')}${count > 1 ? `-${count}` : ''}`;
    return this.textTab(base, kind, '');
  }

  /**
   * Help ▸ Open a Sample (and the home screen's Try a sample): the sample of
   * one file format (`samples.ts`) in a new active tab, ready to change. Like
   * File > New CSV, it has no file yet and nothing to lose, so an untouched
   * sample closes without asking, and the first save opens the Save dialog.
   */
  async openSample(kind: SampleKind): Promise<Tab> {
    const count = (this.sampleCounts[kind] ?? 0) + 1;
    this.sampleCounts[kind] = count;
    const base = `${t(`sample.${kind}.name`)}${count > 1 ? `-${count}` : ''}`;
    const format = SAMPLE_FORMATS[kind];
    switch (format) {
      case 'rsf': {
        const name = `${base}${RSF_EXTENSION}`;
        // As big as File > New's sheet, so there is room to add to it.
        return this.state.addTab(name, sampleWorkbook(name, kind, NEW_DOC_ROWS, NEW_DOC_COLS), null);
      }
      case 'xlsx':
        return this.xlsxSample(`${base}${XLSX_EXTENSION}`, kind);
      case 'csv':
      case 'tsv':
      case 'jsonl': {
        const { extension, delimiter } = NEW_TABLES[format];
        const bytes = new TextEncoder().encode(sampleText(kind));
        const tab = this.tableTab(
          `${base}${extension}`,
          format === 'jsonl' ? jsonlTable(bytes) : LosslessDocument.fromBytes(bytes, { delimiter }),
          kind === 'contacts' ? { wrapCells: true } : {}, // a note of two lines, shown whole
        );
        await this.core.opening.autoFitOnOpen(tab);
        return tab;
      }
      default:
        return this.textTab(base, format, sampleText(kind));
    }
  }

  /**
   * The workbook sample as an `.xlsx` file: written as one and opened like
   * one, so that saving it goes the way of every `.xlsx` file.
   */
  private async xlsxSample(name: string, kind: SampleKind): Promise<Tab> {
    await initCsvEngine(); // compressing the file needs the WASM codec
    const doc = sampleWorkbook(name, kind);
    styleSales(doc);
    const made = await exportWorkbook(doc, {
      font: xlsxFont(doc),
      values: false,
      look: () => ({ wrap: false, gridlines: true, font: null }),
    });
    const tab = made && (await showXlsx(this.core, { name, bytes: made.bytes, handle: null }, true));
    if (!tab) {
      throw new Error('the sample .xlsx file does not read back');
    }
    return tab;
  }

  /** A new tab editing `text` as a `kind` document named `base` plus its extension, as yet unsaved anywhere. */
  private textTab(base: string, kind: NewTextFileKind, text: string): Tab {
    const name = `${base}${NEW_TEXT_EXTENSIONS[kind]}`;
    const sheetName = isValidSheetName(base) ? base : defaultSheetName();
    const doc = RsfDocument.fromSourceText(name, kind, text, sheetName, getLocale());
    const tab = this.state.addTab(name, doc, null);
    tab.textFile = {
      kind,
      encoding: 'utf-8',
      bom: false,
      lineEnding: 'lf',
      savedText: text,
      savedBytes: new TextEncoder().encode(text),
    };
    this.state.emit('tabs');
    return tab;
  }
}

/** A workbook sample as a document, at least `minRows` by `minCols` cells big. */
function sampleWorkbook(name: string, kind: SampleKind, minRows = 0, minCols = 0): RsfDocument {
  const rows = sampleRows(kind);
  const columns = Math.max(minCols, ...rows.map((row) => row.length));
  while (rows.length < minRows) {
    rows.push([]);
  }
  const sheet = t(`sample.${kind}.sheet`);
  const sheetName = isValidSheetName(sheet) ? sheet : defaultSheetName();
  return RsfDocument.fromValues(name, ',', rows, columns, sheetName, getLocale());
}

/** The looks of the sales sample (`sample.sales.rows`): headings and total in bold, amounts and shares as such. */
function styleSales(doc: RsfDocument): void {
  const sheet = doc.activeSheet;
  const amount: CellStyle = { numberFormat: { kind: 'number', decimals: 0, thousands: true } };
  const share: CellStyle = { numberFormat: { kind: 'percent', decimals: 0, thousands: false } };
  const total = sheet.rowCount - 1;
  for (const [col, look] of [null, amount, amount, amount, share].entries()) {
    sheet.setStyle(0, col, { bold: true });
    for (let row = 1; row < total; row++) {
      sheet.setStyle(row, col, look);
    }
    sheet.setStyle(total, col, { ...look, bold: true });
  }
}

/** The JSON Lines sample as a table. */
function jsonlTable(bytes: Uint8Array): LosslessDocument {
  const read = LosslessDocument.fromJsonl(bytes);
  if (!read.ok) {
    throw new Error(`the sample JSONL file does not read (${read.problem.kind})`);
  }
  return read.doc;
}
