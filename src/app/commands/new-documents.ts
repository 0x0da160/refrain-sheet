// SPDX-License-Identifier: MIT
/**
 * File > New: a blank document of each kind in a new active tab; and Help ▸
 * Open a Sample, a document with something in it. A part of `FileIoCommands`
 * (`fileIo.creating`).
 */
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import { LosslessDocument } from '../../core/csv/lossless-document';
import { isValidSheetName } from '../../core/formula';
import { textFileFormat } from '../../core/interchange/text-file';
import { RsfDocument, NEW_DOC_ROWS, NEW_DOC_COLS, RSF_EXTENSION } from '../../core/rsf/document';
import type { CellStyle, NumberFormatKind } from '../../core/workbook/cell/style';
import type { AppState, Tab } from '../state';
import { defaultSheetName } from '../state/defaults';
import { getLocale, t } from '../i18n';
import type { TableFormat } from '../table-format';
import type { FileIoCommands } from './file-io';
import { SAMPLE_FORMATS, sampleRows, sampleText, type SampleKind } from './samples';
import { CSV_EXTENSION, JSONL_EXTENSION, TSV_EXTENSION } from './shared';

/** The kinds of document File > New can create besides RSF and CSV. */
export type NewTextFileKind = 'markdown' | 'json' | 'yaml' | 'text';

const NEW_TEXT_EXTENSIONS: Record<NewTextFileKind, string> = {
  markdown: '.md',
  json: '.json',
  yaml: '.yaml',
  text: '.txt',
};

/** The formats a new table can have; a JSON array is only ever opened as one. */
type NewTableFormat = Exclude<TableFormat, 'json'>;

const NEW_TABLES: Record<NewTableFormat, { extension: string; delimiter: DelimiterId }> = {
  csv: { extension: CSV_EXTENSION, delimiter: ',' },
  tsv: { extension: TSV_EXTENSION, delimiter: '\t' },
  jsonl: { extension: JSONL_EXTENSION, delimiter: ',' },
};

export class NewDocuments {
  /** Blank-document counter so each File > New tab gets a distinct default name. */
  private newDocCount = 0;
  /** Blank-document counters for File > New > CSV, TSV and JSONL, so each tab gets a distinct default name. */
  private readonly newTableCounts: Record<NewTableFormat, number> = { csv: 0, tsv: 0, jsonl: 0 };
  /** Blank-document counters for File > New > Markdown / JSON / YAML / Plain Text, one per kind. */
  private readonly newTextDocCounts: Partial<Record<NewTextFileKind, number>> = {};
  /** Counters for Help ▸ Open a Sample, one per sample, so each copy gets a distinct name. */
  private readonly sampleCounts: Partial<Record<SampleKind, number>> = {};

  private readonly state: AppState;

  constructor(private readonly core: FileIoCommands) {
    this.state = core.state;
  }

  /**
   * File > New > Spreadsheet: create a blank spreadsheet document in a new active tab. New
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
   * File > New > CSV: create a blank, byte-preserving CSV document in a new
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

  /** File > New > TSV: as {@link newCsvDocument}, separated by tabs and saved as `.tsv`. */
  newTsvDocument(): Tab {
    return this.newTable('tsv');
  }

  /**
   * File > New > JSONL: the same blank table, whose first save writes it as
   * JSON Lines (`buildJsonlExport`), with the keys from row 1. From then on
   * the tab holds that file, as one that was opened (`jsonl.ts`).
   */
  newJsonlDocument(): Tab {
    return this.newTable('jsonl');
  }

  private newTable(format: NewTableFormat): Tab {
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
   * File > New > Markdown / JSON / YAML / Plain Text (and the
   * home screen's buttons):
   * create an empty document of that kind in a new active tab — the same
   * one-worksheet editor a `.md` / `.json` / `.yaml` file opens in. It has
   * no file yet, so the first save opens the Save dialog, where the file is
   * named (a browser without one downloads it), as UTF-8 with LF line
   * endings; the tab then keeps that file and later saves overwrite it.
   * Like File > New > CSV, an untouched new document closes without asking.
   */
  newTextDocument(kind: NewTextFileKind): Tab {
    const count = (this.newTextDocCounts[kind] ?? 0) + 1;
    this.newTextDocCounts[kind] = count;
    const base = `${t('untitled.new')}${count > 1 ? `-${count}` : ''}`;
    return this.textTab(base, kind, '');
  }

  /**
   * Help ▸ Open a Sample (and the home screen's Try a sample): the sample
   * `kind` (`samples.ts`) in a new active tab, ready to change. Like
   * File > New > CSV, it has no file yet and nothing to lose, so an untouched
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
        const tab = this.state.addTab(name, salesWorkbook(name), null);
        await this.core.opening.autoFitOnOpen(tab);
        // The empty columns stay as wide as in a new sheet.
        tab.colWidths = tab.colWidths.slice(0, SALES_LOOKS.length);
        this.state.emit('view');
        return tab;
      }
      case 'csv':
      case 'tsv':
      case 'jsonl': {
        const { extension, delimiter } = NEW_TABLES[format];
        const bytes = new TextEncoder().encode(sampleText(kind));
        const tab = this.tableTab(
          `${base}${extension}`,
          format === 'jsonl' ? jsonlTable(bytes) : LosslessDocument.fromBytes(bytes, { delimiter }),
          kind === 'regulars' ? { wrapCells: true } : {}, // a note of two lines, shown whole
        );
        await this.core.opening.autoFitOnOpen(tab);
        return tab;
      }
      default:
        return this.textTab(base, format, sampleText(kind));
    }
  }

  /** A new tab editing `text` as a `kind` document named `base` plus its extension, as yet unsaved anywhere. */
  private textTab(base: string, kind: NewTextFileKind, text: string): Tab {
    const name = `${base}${NEW_TEXT_EXTENSIONS[kind]}`;
    const sheetName = isValidSheetName(base) ? base : defaultSheetName();
    return this.showText(name, kind, RsfDocument.fromSourceText(name, kind, text, sheetName, getLocale()));
  }

  /** A new tab for the `kind` document `doc`, which is in no file yet, to be saved as such a file. */
  showText(name: string, kind: NewTextFileKind, doc: RsfDocument): Tab {
    const tab = this.state.addTab(name, doc, null);
    tab.textFile = textFileFormat(kind, 'utf-8', new TextEncoder().encode(doc.getValue(0, 0)));
    this.state.emit('tabs');
    return tab;
  }
}

/** The sales sample as a workbook as big as File > New's, so there is room to add to it. */
function salesWorkbook(name: string): RsfDocument {
  const rows = sampleRows('sales');
  const monthly = rows.findIndex((row) => row.length === 1 && row[0] === '');
  const dailyGoal = rows.length - 1;
  while (rows.length < NEW_DOC_ROWS) {
    rows.push([]);
  }
  const doc = RsfDocument.fromValues(name, ',', rows, NEW_DOC_COLS, t('sample.sales.sheet'), getLocale());
  styleSales(doc, monthly);
  styleDailySales(doc, monthly + 1, dailyGoal);
  return doc;
}

/** What each column of the sales sample holds: a name, an amount of money, a count, a share, or words. */
const SALES_LOOKS = ['text', 'amount', 'amount', 'count', 'amount', 'amount', 'share', 'text'] as const;

/**
 * The looks of the sales sample: headings and the total in bold, amounts with
 * the decimals of the language's currency, shares in percent, and numbers and
 * their headings on the right. The last three of its `used` rows are the total,
 * the goal, and how much of it is reached.
 */
function styleSales(doc: RsfDocument, used: number): void {
  const sheet = doc.activeSheet;
  const number = (kind: NumberFormatKind, decimals: number): CellStyle => ({
    horizontalAlign: 'right',
    numberFormat: { kind, decimals, thousands: kind === 'number' },
  });
  const looks: Record<(typeof SALES_LOOKS)[number], CellStyle | null> = {
    text: null,
    amount: number('number', Number(t('sample.sales.decimals'))),
    count: number('number', 0),
    share: number('percent', 0),
  };
  const total = used - 3;
  for (const [col, kind] of SALES_LOOKS.entries()) {
    for (let row = 0; row < used - 1; row++) {
      sheet.setStyle(row, col, row === 0 || row === total ? { ...looks[kind], bold: true } : looks[kind]);
    }
  }
  sheet.setStyle(used - 1, SALES_LOOKS.indexOf('count') + 1, number('percent', 1));
}

/** The daily extract follows a blank line. Its last row holds the editable goal. */
function styleDailySales(doc: RsfDocument, header: number, goal: number): void {
  const decimals = Number(t('sample.sales.decimals'));
  const money: CellStyle = {
    horizontalAlign: 'right',
    numberFormat: { kind: 'currency', decimals, thousands: true, currencySymbol: t('sample.sales.symbol') },
  };
  const date = (dateFormat: string): CellStyle => ({
    horizontalAlign: 'right',
    numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat },
  });
  const styles: CellStyle[] = [
    date('yyyy-mm-dd'),
    date('hh:mm'),
    { horizontalAlign: 'right' },
    money,
    money,
    money,
    { horizontalAlign: 'right', numberFormat: { kind: 'percent', decimals: 1, thousands: false } },
    {},
  ];
  for (const [col, style] of styles.entries()) {
    doc.activeSheet.setStyle(header, col, { bold: true, horizontalAlign: style.horizontalAlign });
    for (let row = header + 1; row < goal; row++) {
      doc.activeSheet.setStyle(row, col, style);
    }
  }
  doc.activeSheet.setStyle(goal, 0, { bold: true });
  doc.activeSheet.setStyle(goal, 3, { ...money, bold: true, underline: true });
}

/** The JSON Lines sample as a table. */
function jsonlTable(bytes: Uint8Array): LosslessDocument {
  const read = LosslessDocument.fromRecords(bytes, 'jsonl');
  if (!read.ok) {
    throw new Error(`the sample JSONL file does not read (${read.problem.kind})`);
  }
  return read.doc;
}
