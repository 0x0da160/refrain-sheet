// SPDX-License-Identifier: MIT
/**
 * File > New, New CSV, New TSV, New JSONL and New Markdown / JSON / YAML: blank documents in a
 * new active tab; and Help ▸ Open a Sample, the same with something in it.
 * A part of `FileIoCommands` (`fileIo.creating`).
 */
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import { LosslessDocument } from '../../core/csv/lossless-document';
import { isValidSheetName } from '../../core/formula';
import { RsfDocument, NEW_DOC_ROWS, NEW_DOC_COLS, RSF_EXTENSION } from '../../core/workbook/rsf-document';
import type { AppState, Tab } from '../state';
import { defaultSheetName } from '../state/defaults';
import { getLocale, t } from '../i18n';
import { sampleBudgetRows, sampleNotesText, type SampleKind } from './samples';
import type { TableFormat } from '../table-format';
import { CSV_EXTENSION, JSONL_EXTENSION, TSV_EXTENSION } from './shared';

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

  constructor(private readonly state: AppState) {}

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
    const doc = LosslessDocument.fromBytes(new TextEncoder().encode('\n'), { delimiter });
    const tab = this.state.addTab(name, doc, null);
    // Until the first save there is no on-disk byte layout to protect, so
    // row/column structural edits are allowed directly on this CSV document
    // (#479) — see `Tab.neverSaved` and `StructuralOpsState`.
    tab.neverSaved = true;
    return tab;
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
   * Help ▸ Open a Sample (and the home screen's Try a sample): the budget
   * spreadsheet or the Markdown notes (`samples.ts`) in a new active tab,
   * ready to change. Like File > New CSV, it has no file yet and nothing to
   * lose, so an untouched sample closes without asking, and the first save
   * opens the Save dialog.
   */
  openSample(kind: SampleKind): Tab {
    const count = (this.sampleCounts[kind] ?? 0) + 1;
    this.sampleCounts[kind] = count;
    const base = `${t(`sample.${kind}.name`)}${count > 1 ? `-${count}` : ''}`;
    if (kind === 'notes') {
      return this.textTab(base, 'markdown', sampleNotesText());
    }
    const name = `${base}${RSF_EXTENSION}`;
    const rows = sampleBudgetRows();
    // As big as File > New's sheet, so there is room to add to it.
    const columns = Math.max(NEW_DOC_COLS, ...rows.map((row) => row.length));
    while (rows.length < NEW_DOC_ROWS) {
      rows.push([]);
    }
    const sheet = t('sample.budget.sheet');
    const sheetName = isValidSheetName(sheet) ? sheet : defaultSheetName();
    const doc = RsfDocument.fromValues(name, ',', rows, columns, sheetName, getLocale());
    return this.state.addTab(name, doc, null);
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
