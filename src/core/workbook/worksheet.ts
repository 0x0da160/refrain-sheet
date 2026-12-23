// SPDX-License-Identifier: MIT
import { deleteRowHeights, insertRowHeights, type RowHeights } from './row-heights';
import { cellStylesEqual, type CellStyle } from './cell-style';
import {
  shiftConditionalFormatsForDelete,
  shiftConditionalFormatsForInsert,
  type CellConditionalFormat,
} from './conditional-format';
import { shiftValidationsForDelete, shiftValidationsForInsert, type CellValidation } from './data-validation';
import { shiftObjectsForDelete, shiftObjectsForInsert, type SheetObject } from './sheet-objects';
import { shiftPrintAreaForDelete, shiftPrintAreaForInsert } from './print-area';
import type { PrintArea } from '../print-layout';
import type { PivotRecord } from '../pivot';
import type { SheetFilter } from './filter';
import { isFormula } from '../formula';
import { type FormulaRunBuilder, FormulaRunIndex } from './formula-runs';
import { insertAll } from './insert-all';
import type { GridLookLayer } from '../grid-look';
import type { SheetSort } from './sort';
import { SparseCellMap } from './sparse-cell-map';

/**
 * What a worksheet's content *is*. `grid` is every worksheet before this
 * field existed and remains the default. `markdown` holds one Markdown
 * document as its sole content (its raw source lives in cell A1 — see
 * {@link Worksheet.markdown}) and is rendered by a docked source/preview
 * surface in the spreadsheet area instead of the grid (see
 * `src/ui/markdown-sheet.ts`); `json` is the same shape (raw source in cell
 * A1, docked source/preview surface — see `src/ui/json-sheet.ts`) holding one
 * JSON document instead, with a syntax-highlighted preview and an explicit
 * "Format" (pretty-print) action; `yaml` is the same shape again (see
 * `src/ui/yaml-sheet.ts`), reusing the same syntax-highlighted-preview +
 * Format pattern; `text` is the same shape holding unstructured plain text,
 * with no preview panel at all (see `src/ui/text-sheet.ts`) since there is
 * nothing to render beyond the source itself. None of `markdown`/`json`/
 * `yaml`/`text` ever carries formulas, styles, a filter, or a sort, and all
 * four are excluded from CSV export (CSV has no analog for a whole-sheet
 * document).
 */
export type WorksheetKind = 'grid' | 'markdown' | 'json' | 'yaml' | 'text';

/** Where the selection sits and how it was made (see AppState.SelectionKind). */
interface WorksheetPoint {
  row: number;
  col: number;
}

/**
 * Rows above / columns left of a split point that stay on screen while the
 * rest of the grid scrolls ("freeze at the selected cell"). `rows` counts
 * display rows from the top, `cols` columns from the left; 0 means none.
 */
export interface FreezePanes {
  rows: number;
  cols: number;
}

/**
 * Session-only view state remembered per worksheet so switching sheets and
 * coming back restores where you were. It is deliberately *not* part of the
 * saved container: only the presentational settings that RSF documents
 * persist (column widths here; zoom and wrap live on the worksheet itself)
 * are written to the file.
 */
export interface WorksheetView {
  selection: WorksheetPoint | null;
  anchor: WorksheetPoint | null;
  selectionKind: 'cell' | 'row' | 'col';
  /** Live per-column widths (px at 100% zoom) while this worksheet is active. */
  colWidths: number[];
  /** Rows/columns frozen at a selected cell while this worksheet is active (null: none). */
  freeze: FreezePanes | null;
}

/**
 * One worksheet of an RSF workbook: its grid data, formula inputs, row/column
 * structure, filter, and presentational settings. A worksheet owns *data*
 * only — it never evaluates formulas, because evaluation may cross worksheet
 * boundaries (`Sheet1!A1`) and therefore belongs to the workbook, which holds
 * the shared memo and in-progress set (see {@link RsfDocument}).
 *
 * The identifier is stable and internal; the name is the mutable display name
 * users see on the worksheet tab and write in cross-sheet formulas. Renaming a
 * worksheet never changes its identifier, so nothing that refers to a
 * worksheet internally can break.
 */
export class Worksheet {
  /** Stable internal identifier; never shown, never changed by a rename. */
  readonly id: string;
  /** Mutable display name (unique per workbook, case-insensitively). */
  name: string;
  /** What this worksheet's content is (see {@link WorksheetKind}); fixed at creation. */
  readonly kind: WorksheetKind;

  private data: string[][];
  private cols: number;
  /** Local mutation counter, used only to invalidate the formula-count cache. */
  private revision = 0;

  /**
   * The worksheet's filter state, persisted in the container and restored —
   * fully validated — on load. Filtering only ever *hides* rows visually; it
   * never deletes, reorders, or rewrites cell data, and formula evaluation is
   * completely unaffected. Mutated through the history layer.
   */
  filter: SheetFilter | null = null;
  /** True when a loaded filter failed validation and was ignored (warned once). */
  filterDropped = false;

  /**
   * The worksheet's sort state: session-only view state, like the current
   * selection — it is **not** persisted in the RSF container and never
   * reaches the codec. Sorting only ever reorders how rows *display*; it
   * never deletes, reorders, or rewrites cell data, and formula evaluation is
   * completely unaffected. Mutated directly (not through the history layer),
   * and reset whenever the worksheet's row/column structure changes.
   */
  sort: SheetSort | null = null;

  /**
   * Data-validation rules restricting which values cells accept (a fixed
   * list, or a numeric range). Persisted in the RSF container
   * (`validations`), changed only through undoable history entries, and
   * shifted with row/column insertion and deletion like a formula's range
   * (see `data-validation.ts`). Treat the array and its rules as immutable:
   * a change replaces the whole list.
   */
  validations: CellValidation[] = [];

  /**
   * Shapes over the grid, bottom to top (see `sheet-objects.ts`). Persisted
   * in the RSF container (`objects`), changed only through undoable history
   * entries, and moved with row/column insertion and deletion. Treat the
   * array and its objects as immutable: a change replaces the whole list.
   */
  objects: SheetObject[] = [];

  /**
   * The block of cells File > Print… prints for this worksheet when "Print
   * area" is chosen (`print-area.ts`), or null for none. Persisted in the
   * RSF container (`printArea`), changed only through undoable history
   * entries, and moved with row/column insertion and deletion.
   */
  printArea: PrintArea | null = null;

  /**
   * Conditional-formatting rules that color a cell's background/text from its
   * computed value (a comparison, duplicate highlighting, or a color scale),
   * in the order they were applied. Persisted in the RSF container
   * (`conditionalFormats`), changed only through undoable history entries,
   * and shifted with row/column insertion and deletion like
   * {@link validations}. Applying, editing, or clearing a rule never touches
   * cell data. Treat the array and its rules as immutable: a change replaces
   * the whole list.
   */
  conditionalFormats: CellConditionalFormat[] = [];

  /**
   * Persisted display settings for this worksheet (zoom percent, overridden
   * column widths, sparse, px at 100% zoom). Purely presentational: they never
   * affect cell data, evaluation, or export.
   */
  displayZoom: number | undefined;
  displayColWidths: number[] = [];
  /** Row heights a person set (`row-heights.ts`); follows inserted, deleted and moved rows. */
  rowHeights: RowHeights = new Map();
  /**
   * Whether long cells wrap onto several visual lines on this worksheet.
   * `undefined` means "not stored" (the application-level preference applies).
   * Enabled automatically when a committed cell value contains a line break —
   * multi-line content is unreadable clipped to one line. Presentational only:
   * it never changes cell data, evaluation, export, or the dirty state.
   */
  displayWrap: boolean | undefined;
  /**
   * This worksheet's spreadsheet font id, or `undefined` when it sets none
   * (the file's or this browser's applies). Presentational only.
   */
  displayFont: string | undefined;
  /**
   * This worksheet's own grid look (bands, gridlines, row/column highlight);
   * a missing key defers to the file's or this browser's. Presentational only.
   */
  displayLook: GridLookLayer = {};

  /**
   * Whether this worksheet is locked against editing (Sheet ▸ Lock Sheet, or
   * its tab context menu). A plain, non-cryptographic protection flag — no
   * password — that blocks this worksheet's own cell edits and structural
   * changes (see `AppState`'s `refuseLockedSheetWrite`); every other
   * worksheet in the workbook stays editable. Persisted in the RSF container
   * (body version 13+, see `src/core/workbook/rsf-codec.ts`).
   */
  locked = false;

  /**
   * The color of this worksheet's tab in the worksheet strip, lowercase
   * `#rrggbb`, or `undefined` for none (Sheet ▸ Tab Color…). Purely
   * presentational; persisted in the RSF container as `tabColor`.
   */
  tabColor: string | undefined = undefined;

  /**
   * The id of the sheet folder this worksheet is in, or `undefined` for the
   * top level (see `sheet-folders.ts`). Persisted as the worksheet's `folder`.
   */
  folderId: string | undefined = undefined;

  /**
   * Set on a grid-paper sheet (see `grid-paper.ts`): the side of one square,
   * in pixels at 100% zoom. Such a sheet is drawn as squares, holds no cell
   * text (its text lives in text boxes) and snaps objects to the squares.
   * Persisted as the worksheet's `paper`.
   */
  paper: number | undefined = undefined;
  /**
   * Set on a pivot table sheet (see `src/core/pivot.ts`): the fields, size and
   * cell fingerprint it was built with. Persisted as the worksheet's `pivot`.
   */
  pivot: PivotRecord | undefined = undefined;

  /** Session-only view state, restored when this worksheet becomes active. */
  readonly view: WorksheetView = {
    selection: null,
    anchor: null,
    selectionKind: 'cell',
    colWidths: [],
    freeze: null,
  };

  /**
   * Sparse cell-level visual formatting (bold/italic/underline, colors,
   * borders — see {@link CellStyle}), keyed row-major so row insert/delete
   * (the common structural edit) only needs to touch the outer map. Purely
   * presentational: it never affects a cell's value, formula evaluation, sort
   * or filter, or CSV export.
   */
  private styles = new SparseCellMap<CellStyle>();

  /**
   * Sparse cell-level annotations (see {@link ../cell-comment}), keyed
   * row-major like `styles`. Persisted in the RSF container (body version
   * 11+, see `src/core/workbook/rsf-codec.ts`) and reindexed on row/column
   * insert/delete the same way `styles` is, so a comment keeps following the
   * cell it was attached to.
   */
  private comments = new SparseCellMap<string>();

  /** The formula cells' parsed forms, shared down each column (see `formula-runs.ts`). */
  readonly formulas = new FormulaRunIndex(this);
  /**
   * Per-row count of formula cells, kept in parallel with `data`. Built lazily
   * and maintained by every mutator so formula enumeration skips formula-free
   * rows entirely.
   */
  private formulaPerRow: number[] | null = null;
  private formulaCountCache: { revision: number; count: number } | null = null;

  constructor(id: string, name: string, data: string[][], columnCount: number, kind: WorksheetKind = 'grid') {
    this.id = id;
    this.name = name;
    this.data = data;
    this.cols = Math.max(1, columnCount);
    this.kind = kind;
  }

  /** An empty worksheet of the given size (at least 1x1). */
  static empty(id: string, name: string, rows = 1, cols = 1, kind: WorksheetKind = 'grid'): Worksheet {
    const columnCount = Math.max(1, cols);
    const data: string[][] = [];
    for (let r = 0; r < Math.max(1, rows); r++) {
      data.push(new Array<string>(columnCount).fill(''));
    }
    return new Worksheet(id, name, data, columnCount, kind);
  }

  /**
   * A worksheet holding one Markdown document as its sole content (see
   * {@link WorksheetKind}). Always exactly 1x1: the whole document lives as
   * plain text in cell A1, so editing it is an ordinary `setCell(0, 0, …)`
   * mutation — the same atomic, undoable history entry a grid cell edit uses
   * — and reading it back is {@link markdownText}.
   */
  static markdown(id: string, name: string, text: string): Worksheet {
    return new Worksheet(id, name, [[text]], 1, 'markdown');
  }

  /** The document's Markdown source (cell A1). Meaningful only when `kind === 'markdown'`. */
  get markdownText(): string {
    return this.getValue(0, 0);
  }

  /**
   * A worksheet holding one JSON document as its sole content (see
   * {@link WorksheetKind}). Always exactly 1x1, the same shape and
   * atomic/undoable edit path as {@link markdown}; reading it back is
   * {@link jsonText}.
   */
  static json(id: string, name: string, text: string): Worksheet {
    return new Worksheet(id, name, [[text]], 1, 'json');
  }

  /** The document's JSON source (cell A1). Meaningful only when `kind === 'json'`. */
  get jsonText(): string {
    return this.getValue(0, 0);
  }

  /**
   * A worksheet holding one YAML document as its sole content (see
   * {@link WorksheetKind}). Always exactly 1x1, the same shape and
   * atomic/undoable edit path as {@link markdown}/{@link json}; reading it
   * back is {@link yamlText}.
   */
  static yaml(id: string, name: string, text: string): Worksheet {
    return new Worksheet(id, name, [[text]], 1, 'yaml');
  }

  /** The document's YAML source (cell A1). Meaningful only when `kind === 'yaml'`. */
  get yamlText(): string {
    return this.getValue(0, 0);
  }

  /**
   * A worksheet holding one plain-text document as its sole content (see
   * {@link WorksheetKind}). Always exactly 1x1, the same shape and
   * atomic/undoable edit path as {@link markdown}/{@link json}/{@link yaml};
   * reading it back is {@link plainText}.
   */
  static text(id: string, name: string, text: string): Worksheet {
    return new Worksheet(id, name, [[text]], 1, 'text');
  }

  /** The document's plain-text content (cell A1). Meaningful only when `kind === 'text'`. */
  get plainText(): string {
    return this.getValue(0, 0);
  }

  /** A worksheet from prebuilt row-major values, padding each row to `columnCount`. */
  static fromValues(id: string, name: string, rows: string[][], columnCount: number): Worksheet {
    const cols = Math.max(1, columnCount);
    const data = rows.map((row) => {
      if (row.length === cols) {
        return row;
      }
      const out = new Array<string>(cols).fill('');
      for (let c = 0; c < Math.min(row.length, cols); c++) {
        out[c] = row[c];
      }
      return out;
    });
    if (data.length === 0) {
      data.push(new Array<string>(cols).fill(''));
    }
    return new Worksheet(id, name, data, cols);
  }

  // ----- Shape and values -----

  get rowCount(): number {
    return this.data.length;
  }

  get columnCount(): number {
    return this.cols;
  }

  fieldCount(row: number): number {
    return row >= 0 && row < this.data.length ? this.cols : 0;
  }

  /** The raw input of a cell (the formula expression for formula cells). */
  getValue(row: number, col: number): string {
    return this.data[row]?.[col] ?? '';
  }

  /** True when the cell holds coordinates inside this worksheet's grid. */
  contains(row: number, col: number): boolean {
    return row >= 0 && row < this.data.length && col >= 0 && col < this.cols;
  }

  /** A markdown/json worksheet's cell A1 is its document text, never a formula, no matter what it starts with. */
  isFormulaCell(row: number, col: number): boolean {
    return this.kind === 'grid' && isFormula(this.getValue(row, col));
  }

  // ----- Formula index -----

  private countRowFormulas(row: string[]): number {
    // A markdown/json worksheet's cell A1 is document text, never a formula
    // (see isFormulaCell) — never tokenize its (potentially large) content as one.
    if (this.kind !== 'grid') {
      return 0;
    }
    let n = 0;
    for (let c = 0; c < row.length; c++) {
      if (isFormula(row[c])) n += 1;
    }
    return n;
  }

  /** The number of formula cells in each row. */
  formulaRowCounts(): number[] {
    this.formulaPerRow ??= this.data.map((row) => this.countRowFormulas(row));
    return this.formulaPerRow;
  }

  /** Count of formula cells (cached per local revision). */
  countFormulaCells(): number {
    if (this.formulaCountCache?.revision === this.revision) {
      return this.formulaCountCache.count;
    }
    let count = 0;
    for (const n of this.formulaRowCounts()) {
      count += n;
    }
    this.formulaCountCache = { revision: this.revision, count };
    return count;
  }

  /** Iterate all formula cells as [row, col, source]. Skips formula-free rows. */
  listFormulaCells(): Array<{ row: number; col: number; src: string }> {
    const index = this.formulaRowCounts();
    const out: Array<{ row: number; col: number; src: string }> = [];
    for (let r = 0; r < this.data.length; r++) {
      if (index[r] === 0) {
        continue;
      }
      const row = this.data[r];
      for (let c = 0; c < this.cols; c++) {
        if (isFormula(row[c])) {
          out.push({ row: r, col: c, src: row[c] });
        }
      }
    }
    return out;
  }

  // ----- Cell styles -----

  /** The style of one cell, or `null` when it carries none. */
  getStyle(row: number, col: number): CellStyle | null {
    return this.styles.get(row, col);
  }

  /** The styles of a row's cells by column, or undefined when none has one. */
  rowStyles(row: number): ReadonlyMap<number, CellStyle> | undefined {
    return this.styles.row(row);
  }

  /** Set (or clear, with `null`) one cell's style. Returns true when it changed. */
  setStyle(row: number, col: number, style: CellStyle | null): boolean {
    if (!this.contains(row, col) || cellStylesEqual(this.getStyle(row, col), style)) {
      return false;
    }
    this.styles.put(row, col, style);
    return true;
  }

  /** Give a new worksheet all its styles at once, by row and column; every cell has to be inside it. */
  adoptStyles(rows: Map<number, Map<number, CellStyle>>): void {
    this.styles.adopt(rows);
  }

  /** Take what a reader of this new worksheet's cells found out about its formulas (`FormulaRunBuilder`). */
  adoptFormulas({ runs, counts }: NonNullable<ReturnType<FormulaRunBuilder['finish']>>): void {
    this.formulas.adopt(runs);
    this.formulaPerRow = counts;
  }

  /** Every styled cell as [row, col, style] triples (sparse). */
  collectStyles(): Array<[number, number, CellStyle]> {
    return this.styles.collect();
  }

  get styledCellCount(): number {
    return this.styles.cellCount;
  }

  // ----- Cell comments (see cell-comment.ts) -----

  /** The comment on one cell, or `null` when it carries none. */
  getComment(row: number, col: number): string | null {
    return this.comments.get(row, col);
  }

  /** Set (or clear, with `null`) one cell's comment. Returns true when it changed. */
  setComment(row: number, col: number, text: string | null): boolean {
    if (!this.contains(row, col) || this.getComment(row, col) === text) {
      return false;
    }
    this.comments.put(row, col, text);
    return true;
  }

  /** The comments of a row's cells by column, or undefined when none has one. */
  rowComments(row: number): ReadonlyMap<number, string> | undefined {
    return this.comments.row(row);
  }

  get commentedCellCount(): number {
    return this.comments.cellCount;
  }

  /** Every commented cell as [row, col, text] triples (sparse). */
  collectComments(): Array<[number, number, string]> {
    return this.comments.collect();
  }

  /**
   * Reindex styles and comments after a row insert/delete, so they follow the
   * data they were applied to. Rows removed by a delete lose their styles and
   * comments along with their values; the history entry clears them first
   * (`clearedLooks`), so undoing the delete puts them back.
   */
  private shiftAnnotationRows(mapRow: (row: number) => number | null): void {
    this.styles.shiftRows(mapRow);
    this.comments.shiftRows(mapRow);
  }

  /** Reindex styles and comments after a column insert/delete. */
  private shiftAnnotationCols(mapCol: (col: number) => number | null): void {
    this.styles.shiftCols(mapCol);
    this.comments.shiftCols(mapCol);
  }

  /** True when any cell in the worksheet holds a value (used for delete confirmation). */
  hasAnyContent(): boolean {
    for (const row of this.data) {
      for (let c = 0; c < this.cols; c++) {
        if (row[c] !== '') {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * One past the last row/column holding a non-empty raw value anywhere in
   * the worksheet — `{ rows: 0, cols: 0 }` for a worksheet with no content at
   * all. Distinct from {@link rowCount}/{@link columnCount}, which report the
   * fully allocated grid (e.g. a new worksheet is 100x26 regardless of how
   * much of it has ever been written to). Used to trim reads — SQL queries,
   * the diff tool — to real content instead of blank padding. Checked against
   * the raw input rather than the computed display value, so it never needs a
   * formula evaluation pass just to find the boundary.
   */
  usedExtent(): { rows: number; cols: number } {
    let maxRow = -1;
    let maxCol = -1;
    for (let r = 0; r < this.data.length; r++) {
      const row = this.data[r];
      for (let c = 0; c < this.cols; c++) {
        if (row[c] !== '') {
          if (r > maxRow) maxRow = r;
          if (c > maxCol) maxCol = c;
        }
      }
    }
    return { rows: maxRow + 1, cols: maxCol + 1 };
  }

  // ----- Mutators (driven by the workbook, which invalidates evaluation) -----

  /** Returns true when the write actually changed the cell. */
  setCell(row: number, col: number, input: string): boolean {
    if (!this.contains(row, col) || this.data[row][col] === input) {
      return false;
    }
    const was = isFormula(this.data[row][col]);
    const now = isFormula(input);
    if (this.formulaPerRow && was !== now) {
      this.formulaPerRow[row] += now ? 1 : -1;
    }
    this.data[row][col] = input;
    this.formulas.cellChanged(row, col, input, was, now);
    this.revision += 1;
    return true;
  }

  insertRows(index: number, rows: string[][], heights?: readonly number[]): void {
    const at = Math.max(0, Math.min(this.data.length, index));
    const prepared = rows.map((row) => {
      const out = new Array<string>(this.cols).fill('');
      for (let c = 0; c < Math.min(row.length, this.cols); c++) {
        out[c] = row[c];
      }
      return out;
    });
    const count = prepared.length;
    insertAll(this.data, at, prepared);
    this.formulas.reset();
    if (this.formulaPerRow) {
      const formulas = prepared.map((row) => this.countRowFormulas(row));
      insertAll(this.formulaPerRow, at, formulas);
    }
    this.rowHeights = insertRowHeights(this.rowHeights, at, count, heights);
    this.shiftAnnotationRows((row) => (row >= at ? row + count : row));
    this.validations = shiftValidationsForInsert(this.validations, 'row', at, count);
    this.conditionalFormats = shiftConditionalFormatsForInsert(this.conditionalFormats, 'row', at, count);
    this.printArea = shiftPrintAreaForInsert(this.printArea, 'row', at, count);
    this.objects = shiftObjectsForInsert(this.objects, 'row', at, count);
    this.revision += 1;
    // The sort's stored range would otherwise silently drift against the
    // shifted rows; since sort is session-only view state (not undo-tracked),
    // it is simply dropped rather than bundled into the structural entry.
    this.sort = null;
  }

  /** Remove rows and return their data (for undo; their cells' styles and comments are not in it). */
  deleteRows(index: number, count: number): string[][] {
    const removed = this.data.splice(index, count);
    this.formulas.reset();
    this.formulaPerRow?.splice(index, count);
    if (this.data.length === 0) {
      this.data.push(new Array<string>(this.cols).fill(''));
      this.formulaPerRow?.push(0);
    }
    this.shiftAnnotationRows((row) => (row < index ? row : row < index + count ? null : row - count));
    this.rowHeights = deleteRowHeights(this.rowHeights, index, count);
    this.validations = shiftValidationsForDelete(this.validations, 'row', index, count);
    this.conditionalFormats = shiftConditionalFormatsForDelete(this.conditionalFormats, 'row', index, count);
    this.printArea = shiftPrintAreaForDelete(this.printArea, 'row', index, count);
    this.objects = shiftObjectsForDelete(this.objects, 'row', index, count, this.data.length);
    this.revision += 1;
    this.sort = null;
    return removed;
  }

  insertCols(index: number, colsData: string[][]): void {
    const count = colsData.length;
    const at = Math.max(0, Math.min(this.cols, index));
    this.formulas.reset();
    for (let r = 0; r < this.data.length; r++) {
      const inserts = colsData.map((col) => col[r] ?? '');
      this.data[r].splice(at, 0, ...inserts);
      if (this.formulaPerRow) {
        this.formulaPerRow[r] += this.countRowFormulas(inserts);
      }
    }
    this.shiftAnnotationCols((col) => (col >= at ? col + count : col));
    this.validations = shiftValidationsForInsert(this.validations, 'col', at, count);
    this.conditionalFormats = shiftConditionalFormatsForInsert(this.conditionalFormats, 'col', at, count);
    this.printArea = shiftPrintAreaForInsert(this.printArea, 'col', at, count);
    this.objects = shiftObjectsForInsert(this.objects, 'col', at, count);
    this.cols += count;
    this.revision += 1;
    this.sort = null;
  }

  /** Remove columns and return their data as column-major arrays (for undo; see {@link deleteRows}). */
  deleteCols(index: number, count: number): string[][] {
    const removed: string[][] = Array.from({ length: count }, () => []);
    this.formulas.reset();
    for (let r = 0; r < this.data.length; r++) {
      const cut = this.data[r].splice(index, count);
      if (this.formulaPerRow) {
        this.formulaPerRow[r] -= this.countRowFormulas(cut);
      }
      for (let c = 0; c < count; c++) {
        removed[c].push(cut[c] ?? '');
      }
    }
    this.shiftAnnotationCols((col) => (col < index ? col : col < index + count ? null : col - count));
    this.validations = shiftValidationsForDelete(this.validations, 'col', index, count);
    this.conditionalFormats = shiftConditionalFormatsForDelete(this.conditionalFormats, 'col', index, count);
    this.printArea = shiftPrintAreaForDelete(this.printArea, 'col', index, count);
    this.cols -= count;
    if (this.cols === 0) {
      this.cols = 1;
      for (const row of this.data) {
        row.push('');
      }
    }
    this.objects = shiftObjectsForDelete(this.objects, 'col', index, count, this.cols);
    this.revision += 1;
    this.sort = null;
    return removed;
  }

  /** Grow the worksheet to at least the given size (used by paste expansion). */
  ensureSize(rows: number, cols: number): boolean {
    let changed = false;
    if (cols > this.cols) {
      for (const row of this.data) {
        while (row.length < cols) {
          row.push('');
        }
      }
      this.cols = cols;
      changed = true;
    }
    while (this.data.length < rows) {
      this.data.push(new Array<string>(this.cols).fill(''));
      this.formulaPerRow?.push(0);
      changed = true;
    }
    if (changed) {
      this.revision += 1;
    }
    return changed;
  }

  // ----- Serialization support -----

  /** Append row `r`'s non-empty cells to `cells` (sparse container encoding). */
  collectRowCells(r: number, cells: Array<[number, number, string]>): void {
    const row = this.data[r];
    if (!row) {
      return;
    }
    for (let c = 0; c < this.cols; c++) {
      if (row[c] !== '') {
        cells.push([r, c, row[c]]);
      }
    }
  }

  /** Every non-empty cell of the worksheet as [row, col, input] triples. */
  collectCells(): Array<[number, number, string]> {
    const cells: Array<[number, number, string]> = [];
    for (let r = 0; r < this.data.length; r++) {
      this.collectRowCells(r, cells);
    }
    return cells;
  }

  /**
   * A deep copy under a new identifier and name. Cell inputs are copied
   * verbatim — including formulas, whose worksheet-qualified references keep
   * pointing at the worksheets they named (the documented duplication policy;
   * see knowledge/formats/rsf/index.md) — along with the filter, display settings, lock
   * state, tab color, and every cell's style.
   */
  clone(id: string, name: string): Worksheet {
    const copy = new Worksheet(
      id,
      name,
      this.data.map((row) => row.slice()),
      this.cols,
      this.kind,
    );
    this.copySettingsInto(copy);
    copy.styles = this.styles.clone();
    copy.comments = this.comments.clone();
    return copy;
  }

  /**
   * An empty worksheet with this one's shape, filter, and display settings —
   * the target of a *sliced* duplication, whose rows are then filled in by
   * {@link copyRowInto}. Building the copy separately is what makes a large
   * duplication cancellable: an abandoned copy is simply never inserted, so
   * the workbook is left exactly as it was.
   */
  cloneShell(id: string, name: string): Worksheet {
    const copy = Worksheet.empty(id, name, this.data.length, this.cols, this.kind);
    this.copySettingsInto(copy);
    return copy;
  }

  /**
   * Everything a copy shares with this worksheet but its cells, their styles
   * and comments: the filter, display settings, lock state, tab color,
   * folder, paper, pivot, validations, conditional formats, print area and objects. One list for
   * {@link clone} and {@link cloneShell}, so the two copies never drift.
   */
  private copySettingsInto(copy: Worksheet): void {
    copy.filter = this.filter;
    copy.displayZoom = this.displayZoom;
    copy.displayColWidths = this.displayColWidths.slice();
    copy.rowHeights = this.rowHeights;
    copy.displayWrap = this.displayWrap;
    copy.displayFont = this.displayFont;
    copy.displayLook = { ...this.displayLook };
    copy.locked = this.locked;
    copy.tabColor = this.tabColor;
    copy.folderId = this.folderId;
    copy.paper = this.paper;
    copy.pivot = this.pivot;
    copy.validations = this.validations.slice();
    copy.conditionalFormats = this.conditionalFormats.slice();
    copy.printArea = this.printArea;
    copy.objects = this.objects.slice();
  }

  /** Copy one row (including its cells' styles) into a shell produced by {@link cloneShell}. */
  copyRowInto(row: number, target: Worksheet): void {
    const source = this.data[row];
    if (source) {
      target.data[row] = source.slice();
      target.formulas.reset();
    }
    this.styles.copyRowInto(row, target.styles);
    this.comments.copyRowInto(row, target.comments);
  }
}
