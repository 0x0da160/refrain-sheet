// SPDX-License-Identifier: MIT
/**
 * The changes of a workbook written into its `.xlsx` file: first planned,
 * worksheet by worksheet, so the user can be told what will not come out as
 * the app shows it, and then written.
 */
import { EMPTY_VALUE, type FormulaValue, isFormula } from '../../../formula';
import { pictureOfInput } from '../../../formula/picture-value';
import { sliceTimer } from '../../../scheduler';
import { dateTextSerial, readsOtherwise } from '../../../workbook/cell/number-format';
import { hiddenLines, spanAt } from '../../../workbook/hidden-lines';
import { runsEqual, runsForText } from '../../../workbook/rich-text';
import { readingForText, readingsEqual } from '../../../formula/text-reading';
import { DEFAULT_ROW_HEIGHT } from '../../../workbook/row-heights';
import type { RsfDocument } from '../../../rsf/document';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, clipArea, contains, LAST_ROW, overlaps } from '../area';
import { arrayBlock } from '../array-block';
import { literalFormulaValue } from '../cell-input';
import { refreshCharts } from '../chart/cache';
import { changesResults, formulasReached } from '../changed-results';
import { showsDay } from '../days-1904';
import {
  type CellMap,
  cellsEdit,
  setCell,
  type SheetEdit,
  type ShownChange,
  type StyleEdit,
} from '../edit-collect';
import { giveContent, type SheetPlan, textCell, type Write } from '../edit-plan';
import { calculatedFormulas } from '../patch/calculated';
import { FiledPictures } from '../patch/cell-pictures';
import { type FeatureEdit, patchFeatures } from '../patch/features';
import { FormatChanges, WRAPPED } from '../format-change';
import { formulaAt, StoredFormulas } from '../formula-copies';
import { translatePlain } from '../formula-fill';
import { type FormulaTranslation, parseTranslated, translateFormula } from '../read/formula';
import { STORED_ERRORS } from './formula';
import { type NameInFile, StoredNames } from './names';
import { type HiddenChange, rowVisibility } from '../hidden-change';
import { LossLog, XLSX_IMPORT_LOSSES, type XlsxEditLossKind } from '../losses';
import type { ReadNumberFormat } from '../number-format';
import type { XlsxPackage } from '../package';
import type { ObjectPlaces } from '../patch/drawing';
import { type DrawPng, followCharts, PictureParts } from '../patch/object-list';
import { PackagePatch } from '../patch/package';
import type { Rearranged } from '../rearrange';
import { heightNeeded } from '../row-fit';
import { cutText, typedCell } from './typed-cell';
import { APP_COL_WIDTH, points } from '../sheet/frame';
import { type ArrayRange, readLayout, type SheetLayout } from '../sheet/layout';
import { changedNames, usesDeleted } from '../patch/names';
import { PivotSources } from '../patch/pivot-sources';
import { AppScopes } from '../patch/scopes';
import { type CellEdit, patchSheetPart } from '../patch/sheet';
import { readGeometry } from '../sheet/geometry';
import { MAX_COL_INDEX } from '../read/sheet';
import { digitWidth, EXTRA_PADDING, pixelsToWidth } from '../sizes';
import { RichValues } from '../read/rich-values';
import { richStrings } from '../read/strings';
import { StylePatcher } from '../patch/style';
import { readStyles, type StyleSheet } from '../read/styles';
import { TableParts } from '../patch/tables';
import {
  recalculatedOnOpening,
  unselected,
  withHiddenSheets,
  withNames,
  withWindow,
} from '../patch/workbook';
import { asWorksheet, needsCells, patchChartSheet, WORKSHEET_TYPE } from '../patch/chart-sheet';
import { type Book, type BookSheet, readBook, relatedXml } from '../read/workbook';
import { SplicedPart } from '../patch/spliced-part';
import { patchZip } from '../patch/zip';

/**
 * Formulas the file could not be given, so that it has their results only, by
 * worksheet id. The results are written again with every save.
 */
export type HeldCells = Map<string, CellMap<string>>;

export class EditWriter {
  /** The formulas the file only gets the results of. */
  readonly held: HeldCells = new Map();
  /** Where the objects are in the drawings that change. */
  readonly places = new Map<Worksheet, ObjectPlaces>();
  private readonly pictures: PictureParts;
  private readonly cellPictures: FiledPictures;
  private readonly tables: TableParts;
  private readonly plans = new Map<Worksheet, SheetPlan>();
  private readonly stylesPath: string;
  private readonly read: StyleSheet;
  /** The styles part, once a cell needs a format the file does not have; null when it cannot have one. */
  private styles: StylePatcher | null | undefined;
  private readonly changes = new FormatChanges();
  /** The shared strings made of parts, once a cell with one gets another font. */
  private rich: ReadonlySet<number> | null = null;
  /** The names that stand for something else now, those the format reserves among them. */
  private readonly names: NameInFile[] = [];
  /** The defined names of the app as formulas of the file use them. */
  private readonly storedNames: StoredNames;
  private readonly scopes: AppScopes;
  /** Whether a cell gets another content, which formulas may read. */
  private retyped = false;
  /** Whether a defined name stands for something else, so that any formula may. */
  private renamed = false;
  private readonly pause = sliceTimer();
  private readonly fileNames: ReadonlyMap<string, string>;
  /** The worksheets of the file as it is rearranged, by the app's. */
  private readonly inFile: ReadonlyMap<Worksheet, BookSheet>;

  private constructor(
    private readonly bytes: Uint8Array,
    private readonly patch: PackagePatch,
    private readonly pack: XlsxPackage,
    private readonly book: Book,
    private readonly doc: RsfDocument,
    /** The worksheets that are in the file, in its order. */
    private readonly sheets: readonly Worksheet[],
    private readonly losses: LossLog<XlsxEditLossKind>,
    /** Whether the file has formulas, or gets one. */
    private readonly hasFormulas: boolean,
    private readonly heldBefore: HeldCells,
    /** What new places of rows, columns and worksheets ask for, null when nothing moved. */
    private readonly moved: Rearranged | null,
    toPng: DrawPng,
  ) {
    this.stylesPath = pack.partOfType(book.path, 'styles') ?? 'xl/styles.xml';
    this.read = readStyles(pack.xml(this.stylesPath), relatedXml(pack, book, 'theme'), doc.displayLanguage);
    this.inFile = new Map(sheets.map((sheet, i) => [sheet, book.sheets[i]]));
    const parts = book.sheets.map(({ path }) => path);
    this.pictures = new PictureParts(doc.images, parts, toPng);
    this.cellPictures = new FiledPictures(new RichValues(pack, book.path, new Map()), doc.images);
    this.tables = new TableParts(patch, book);
    this.fileNames = new Map(
      sheets.map((sheet, i) => [sheet.name.trim().toLowerCase(), book.sheets[i].fileName]),
    );
    this.scopes = new AppScopes(doc, book, sheets);
    this.storedNames = new StoredNames(
      doc.names,
      (name) => this.fileNames.get(name.trim().toLowerCase()) ?? null,
      doc.sheets.some(({ pivotBlocks }) => pivotBlocks.length > 0),
    );
  }

  /** A writer into `bytes` with the changes `patch` already holds, or null when it is not the file it seemed. */
  static open(
    bytes: Uint8Array,
    patch: PackagePatch,
    doc: RsfDocument,
    sheets: readonly Worksheet[],
    losses: LossLog<XlsxEditLossKind>,
    hasFormulas: boolean,
    held: HeldCells,
    moved: Rearranged | null,
    toPng: DrawPng,
  ): EditWriter | null {
    const pack = patch.view();
    const book = readBook(pack, new LossLog(XLSX_IMPORT_LOSSES));
    return typeof book !== 'string' && book.sheets.length === sheets.length
      ? new EditWriter(bytes, patch, pack, book, doc, sheets, losses, hasFormulas, held, moved, toPng)
      : null;
  }

  // ----- Planning -----

  /** Work out what is written; false when a part of the file cannot be read as text. */
  async plan(edits: Map<Worksheet, SheetEdit>): Promise<boolean> {
    this.addIndirect(edits);
    this.planNames();
    this.retyped = this.moved !== null || this.renamed || changesResults(this.doc, edits);
    for (const [sheet, { cells, styles, now, shown, features }] of edits) {
      const plan = await this.planOf(sheet);
      if (!plan) {
        return false;
      }
      plan.now = now;
      if (shown) {
        this.planShown(plan, shown);
      }
      if (features) {
        // First, since it says which cells are merged now.
        await this.planFeatures(plan, features, shown?.hiddenRows ?? null);
      } else {
        plan.rows = rowVisibility(this.doc, sheet, shown?.hiddenRows ?? null, null);
      }
      plan.calculated = calculatedFormulas(this.pack, plan.path, this.scopes.on(sheet), cells);
      for (const [row, line] of cells) {
        await this.pause();
        this.planRow(plan, row, line, cells);
      }
      this.clearArrays(plan, cells);
      for (const [row, line] of styles) {
        await this.pause();
        for (const [col, style] of line) {
          this.planLook(plan, row, col, style, now?.wrap ?? false);
        }
      }
    }
    if (!(await this.planHeaders()) || this.patch.failed) {
      return false;
    }
    for (const plan of this.plans.values()) {
      if (plan.isChart && needsCells(plan)) this.losses.add('chartSheet', plan.sheet.name);
    }
    return this.planResults(edits);
  }

  /**
   * Add the formulas whose names or tables stand for other cells now than in
   * the app: there they were replaced by the cells, which went their own way.
   * One the app has no result for stays as the file has it, and so does one
   * that went along with its table there and in the app.
   */
  private addIndirect(edits: Map<Worksheet, SheetEdit>): void {
    for (const [place, lines] of this.moved?.indirect ?? []) {
      const sheet = this.sheets[place];
      const scope = this.scopes.on(sheet);
      const known = edits.get(sheet);
      const cells = known?.cells ?? new Map<number, Map<number, string>>();
      for (const [row, line] of lines) {
        for (const [col, stored] of line) {
          const input = sheet.getValue(row, col);
          const isRead = isFormula(input) && parseTranslated(input, scope).ok;
          const isKept = (read: FormulaTranslation): boolean => read.ok && read.src === input;
          const kept =
            isRead &&
            (isKept(translatePlain(stored, scope, row, col)) ||
              isKept(translateFormula(stored, scope, row, col))); // an array formula
          if (kept) {
            cells.get(row)?.delete(col);
          } else if (isRead && !cells.get(row)?.has(col)) {
            setCell(cells, row, col, input);
          }
        }
      }
      if (!known && cells.size > 0) {
        edits.set(sheet, cellsEdit(cells));
      }
    }
  }

  /** Find the defined names that are not in the file as the app has them. */
  private planNames(): void {
    const { doc, patch, book, sheets, scopes, inFile, storedNames: stored, losses } = this;
    const placeOf = (id: string): number | null => inFile.get(doc.sheetById(id)!)?.index ?? null;
    const pack = patch.view();
    const changed = changedNames({ doc, pack, book, sheets, scopes, placeOf, stored, losses });
    this.names.push(...changed);
    this.renamed = changed.length > 0;
  }

  /**
   * Give the header cells of table columns that are new, or called something
   * else, the names the table has for them: a text no other column has, and no
   * formula.
   */
  private async planHeaders(): Promise<boolean> {
    for (const [place, headers] of this.moved?.headers ?? []) {
      const plan = headers.length > 0 ? await this.planOf(this.sheets[place]) : null;
      if (headers.length > 0 && !plan) {
        return false;
      }
      for (const { row, col, name, isNew } of headers) {
        const { sheet } = plan!;
        const input = sheet.getValue(row, col);
        const literal = literalFormulaValue(input);
        const text = literal?.type === 'string' ? literal.value : input;
        if (isFormula(text)) {
          this.losses.add('formula', sheet.name, row, col);
        } else if (text !== name && !(isNew && text === '')) {
          this.losses.add('tableHeader', sheet.name, row, col);
        }
        setCell(plan!.writes, row, col, { ...plan!.writes.get(row)?.get(col), content: textCell(name) });
      }
    }
    return true;
  }

  /** Whether the cell is the header of a table column that takes its name from it (`planHeaders`). */
  private isNamed(sheet: Worksheet, row: number, col: number): boolean {
    const headers = this.moved?.headers.get(this.sheets.indexOf(sheet)) ?? [];
    return headers.some((header) => header.row === row && header.col === col);
  }

  /** The styles part to add formats to, or null when the file has none that could take them. */
  private patchedStyles(): StylePatcher | null {
    if (this.styles === undefined) {
      const src = this.pack.source(this.stylesPath);
      this.styles = src === null ? null : StylePatcher.open(src, this.read, this.doc.displayLanguage);
    }
    return this.styles;
  }

  private numberOf(format: number): ReadNumberFormat | undefined {
    return this.styles ? this.styles.number(format) : this.read.formats[format]?.number;
  }

  /** Plan another look for a cell; its text goes with it where the look is a part of the text. */
  private planLook(
    { sheet, writes }: SheetPlan,
    row: number,
    col: number,
    { before, after, added }: StyleEdit,
    wrap: boolean,
  ): void {
    if (row > LAST_ROW || col > MAX_COL_INDEX) {
      this.losses.add('outside', sheet.name, row, col);
      return;
    }
    if (!this.patchedStyles()) {
      this.losses.add('style', sheet.name, row, col);
      return;
    }
    const edit: CellEdit = writes.get(row)?.get(col) ?? {};
    const change = this.changes.between(before, after, wrap, added);
    if (change) {
      edit.change = edit.change ? this.changes.wrapped(change) : change;
    }
    const input = sheet.getValue(row, col);
    if (!edit.content && input !== '' && !isFormula(input)) {
      const runs = runsForText(after?.runs, input);
      const [was, is] = [before, after].map((style) => readingForText(style?.reading, input) ?? undefined);
      if (!runsEqual(before?.runs, after?.runs) || !readingsEqual(was, is) || (runs && change?.font)) {
        edit.content = this.typed(sheet, row, col, input);
      } else if (
        change?.number !== undefined &&
        (dateTextSerial(input) !== null || readsOtherwise(input, before?.numberFormat, after?.numberFormat))
      ) {
        edit.content = this.typed(sheet, row, col, input); // a date is a number only in a date format
      } else if (change?.font) {
        edit.retext = this.typed(sheet, row, col, input);
      }
    }
    setCell(writes, row, col, edit);
  }

  private planShown(plan: SheetPlan, { widths, heights, hiddenRows: _, ...head }: ShownChange): void {
    const { family, size } = this.read.defaultFont;
    const digit = digitWidth(family, size);
    const inFile = <T>(sizes: ReadonlyMap<number, number | null>, last: number, unit: (px: number) => T) =>
      new Map([...sizes].flatMap(([at, px]) => (at > last ? [] : [[at, px === null ? null : unit(px)]])));
    plan.heights = inFile(heights, LAST_ROW, points);
    plan.head = {
      ...head,
      widths: inFile(widths, MAX_COL_INDEX, (px) => pixelsToWidth(Math.max(0, px - EXTRA_PADDING), digit)),
    };
  }

  private async planFeatures(plan: SheetPlan, edit: FeatureEdit, hidden: HiddenChange | null): Promise<void> {
    const { sheet, xml, now } = plan;
    const { hiddenCols } = plan.head;
    const [rows, cols] = [hiddenLines(sheet.hiddenRows), hiddenLines(sheet.hiddenCols)];
    const { family, size } = this.read.defaultFont;
    const { tail, filter, fitted, names, merged, places, tables } = await patchFeatures(edit, {
      patch: this.patch,
      doc: this.doc,
      sheet,
      inFile: this.inFile.get(sheet)!,
      scope: this.scopes.on(sheet),
      date1904: this.book.date1904,
      xml,
      read: this.read,
      styles: edit.conditionalFormats || edit.tables ? this.patchedStyles() : null,
      geometry: (filtered) =>
        readGeometry(xml, digitWidth(family, size), {
          ...{ widths: plan.head.widths, heights: plan.heights, hiddenCols },
          rows: rowVisibility(this.doc, sheet, hidden, filtered),
        }),
      shown: {
        colWidth: (col) => (cols.has(col) ? 0 : (sheet.paper ?? (now?.colWidths[col] || APP_COL_WIDTH))),
        rowHeight: (row) =>
          rows.has(row) ? 0 : (sheet.paper ?? now?.rowHeights.get(row) ?? DEFAULT_ROW_HEIGHT),
      },
      pictures: this.pictures,
      tables: this.tables,
      formulaAt: (row, col) => {
        const stored = plan.formulas.at(row, col, sheet.getValue(row, col));
        return stored && formulaAt(stored, row);
      },
      sheetName: (id) => this.nameInFile(id),
      names: this.storedNames.on(sheet.id),
      lose: (kind, row, col) => this.losses.add(kind, sheet.name, row, col),
    });
    plan.tail = tail;
    plan.rows = rowVisibility(this.doc, sheet, hidden, filter?.rows ?? null);
    plan.head = { ...plan.head, filtered: filter?.filtered, fitted };
    this.names.push(...names);
    for (const { row, col, name } of tables.headers) {
      setCell(plan.writes, row, col, { content: textCell(name) });
      setCell(plan.headers, row, col, name);
    }
    plan.totals = tables.totals;
    if (merged) {
      plan.layout.merged = merged;
    }
    plan.places = places;
    if (places) {
      this.places.set(sheet, places);
    }
  }

  private async planOf(sheet: Worksheet): Promise<SheetPlan | null> {
    const known = this.plans.get(sheet);
    if (known) {
      return known;
    }
    const { path, isChart } = this.inFile.get(sheet)!;
    await this.pause();
    const source = this.pack.source(path);
    if (source === null) {
      return null;
    }
    const xml = isChart ? asWorksheet(source) : source;
    const plan: SheetPlan = {
      sheet,
      path,
      xml,
      isChart,
      places: null,
      layout: readLayout(this.pack, path, xml),
      writes: new Map(),
      heights: new Map(),
      head: {},
      rows: null,
      tail: null,
      now: null,
      stale: [],
      formulas: new StoredFormulas(sheet, this.storedNames.on(sheet.id), true),
      calculated: new Map(),
      headers: new Map(),
      totals: [],
    };
    this.plans.set(sheet, plan);
    return plan;
  }

  /** Plan the changed cells of one row; `cells` are all of the worksheet's. */
  private planRow(
    plan: SheetPlan,
    row: number,
    line: ReadonlyMap<number, string>,
    cells: CellMap<string>,
  ): void {
    const { sheet, layout } = plan;
    const lose = (kind: XlsxEditLossKind, col: number): void => this.losses.add(kind, sheet.name, row, col);
    const here = (areas: readonly Area[]): Area[] => areas.filter((a) => a.top <= row && row <= a.bottom);
    const [heads, pivots, merged] = [layout.tableHeads, layout.pivots, layout.merged].map(here);
    // An array whose own cell is changed is gone; a part of any other is not the user's to change.
    const arrays = here(
      layout.arrays
        .filter(({ kind, area }) => kind === 'dataTable' || !cells.get(area.top)?.has(area.left))
        .map(({ area }) => area),
    );
    for (const [col, input] of line) {
      const inside = (areas: readonly Area[]): boolean => areas.some((area) => contains(area, row, col));
      if (row > LAST_ROW || col > MAX_COL_INDEX) {
        lose('outside', col);
      } else if (inside(arrays)) {
        lose('arrayPart', col);
      } else if (inside(heads)) {
        if (!inside(plan.totals)) {
          if (!this.isNamed(sheet, row, col)) lose('tableHeader', col);
          continue;
        }
        setCell(plan.writes, row, col, { content: this.contentOf(plan, row, col, input) });
      } else if (inside(pivots)) {
        lose('pivotTable', col);
      } else {
        const hides = merged.some((a) => contains(a, row, col) && (a.top !== row || a.left !== col));
        if (hides && input !== '') {
          lose('merged', col);
        }
        const edit: CellEdit = { content: this.contentOf(plan, row, col, input) };
        // A line break shows only in a cell that wraps.
        if (/[\r\n]/.test(input) && !isFormula(input) && this.patchedStyles()) {
          edit.change = WRAPPED;
        }
        setCell(plan.writes, row, col, edit);
      }
    }
  }

  /** What the cell is to hold now that `input` is in it. */
  private contentOf(plan: SheetPlan, row: number, col: number, input: string): Write {
    const { doc } = this;
    const { sheet } = plan;
    if (input === '') {
      return this.filled(sheet, row, col);
    }
    const name = plan.headers.get(row)?.get(col);
    if (name !== undefined) {
      return textCell(name);
    }
    if (!isFormula(input)) {
      return this.typed(sheet, row, col, input);
    }
    const literal = literalFormulaValue(input);
    if (literal) {
      return () => ({ kind: 'value', value: literal });
    }
    const value = cutText(doc.evaluateInSheet(sheet, row, col));
    if (pictureOfInput(input) && this.cellPictures.numberOf(value) !== undefined) {
      return () => ({ kind: 'value', value });
    }
    const stored = plan.calculated.get(row)?.get(col) ?? plan.formulas.at(row, col, input);
    if (stored === null) {
      return this.resultOnly(sheet, row, col, input, value);
    }
    const formula = formulaAt(stored, row);
    const block = arrayBlock(doc, sheet, row, col);
    if (block && (block.bottom > row || block.right > col)) {
      if (!this.canFill(plan.layout, block)) {
        return this.resultOnly(sheet, row, col, input, value);
      }
      this.fill(plan, block);
    }
    return () => ({ kind: 'formula', formula, value, block });
  }

  /** The result of a formula the file cannot be given, which is news only the first time. */
  private resultOnly(sheet: Worksheet, row: number, col: number, input: string, value: FormulaValue): Write {
    if (this.heldBefore.get(sheet.id)?.get(row)?.get(col) !== input) {
      this.losses.add('formula', sheet.name, row, col);
    }
    const cells = this.held.get(sheet.id) ?? new Map<number, Map<number, string>>();
    setCell(cells, row, col, input);
    this.held.set(sheet.id, cells);
    return () => ({ kind: 'value', value });
  }

  /** What the cell is to hold for `input`, which is no formula. */
  private typed(sheet: Worksheet, row: number, col: number, input: string): Write {
    const { doc, losses, book } = this;
    const numberOf = (format: number): ReadNumberFormat | undefined => this.numberOf(format);
    const ctx = { doc, losses, numberOf, styles: () => this.styles, date1904: book.date1904 };
    return typedCell(ctx, sheet, row, col, input);
  }

  /** The value an array formula gives a cell with no input of its own, blank when none does. */
  private filled(sheet: Worksheet, row: number, col: number): Write {
    const value = this.doc.hasSpills(sheet.id)
      ? cutText(this.doc.evaluateInSheet(sheet, row, col))
      : EMPTY_VALUE;
    return () => ({ kind: 'filled', value });
  }

  /** Whether the format allows an array over `block`: not over a table, merged cells, or another array. */
  private canFill({ tables, merged, pivots, arrays }: SheetLayout, block: Area): boolean {
    const others = arrays.flatMap(({ area }) =>
      area.top === block.top && area.left === block.left ? [] : [area],
    );
    return (
      block.bottom <= LAST_ROW &&
      block.right <= MAX_COL_INDEX &&
      ![...tables, ...merged, ...pivots, ...others].some((area) => overlaps(area, block))
    );
  }

  /** Have the cells of `area` that hold nothing of their own store what the array there gives them. */
  private fill({ sheet, writes }: SheetPlan, area: Area): void {
    const within = clipArea(area, sheet.rowCount, sheet.columnCount);
    for (let row = within?.top ?? 0; within && row <= within.bottom; row++) {
      for (let col = within.left; col <= within.right; col++) {
        const own = (row === area.top && col === area.left) || sheet.getValue(row, col) !== '';
        if (!own) {
          giveContent(writes, row, col, () => this.filled(sheet, row, col));
        }
      }
    }
  }

  /** The other cells of arrays whose own cell was changed no longer hold their part of the result. */
  private clearArrays(plan: SheetPlan, cells: CellMap<string>): void {
    for (const { kind, area } of plan.layout.arrays) {
      if (kind === 'array' && cells.get(area.top)?.has(area.left)) {
        this.fill(plan, area);
      }
    }
  }

  // ----- Results -----

  /** Find the formulas that read what is written, and the arrays among them. */
  private async planResults(edits: ReadonlyMap<Worksheet, SheetEdit>): Promise<boolean> {
    for (const { sheet, ...area } of this.retyped
      ? formulasReached(this.doc, edits, this.moved !== null || this.renamed)
      : []) {
      const plan = await this.planOf(sheet);
      if (!plan) {
        return false;
      }
      plan.stale.push(area);
    }
    for (const plan of this.plans.values()) {
      for (const array of plan.layout.arrays) {
        await this.pause();
        this.planArray(plan, array);
      }
    }
    return true;
  }

  /**
   * The result of the formula at a cell, or null when the app does not have
   * one the file could store. A circular reference is one: an opened file has
   * none the app shows as such, so it came with a change.
   */
  private resultAt(sheet: Worksheet, row: number, col: number): FormulaValue | null {
    if (!sheet.contains(row, col) || !isFormula(sheet.getValue(row, col))) {
      return null;
    }
    const value = cutText(this.doc.evaluateInSheet(sheet, row, col));
    const isOwn =
      value.type === 'error' &&
      (value.code === '#NAME?'
        ? !usesDeleted(sheet.getValue(row, col), this.names)
        : value.code in STORED_ERRORS && value.code !== '#CYCLE!');
    return isOwn ? null : value;
  }

  /** An array of the file whose formula may come to another result: the cells it fills change with it. */
  private planArray(plan: SheetPlan, { kind, area, dynamic }: ArrayRange): void {
    const { sheet, layout, writes, stale } = plan;
    const { top, left } = area;
    if (
      kind !== 'array' ||
      writes.get(top)?.get(left)?.content ||
      !stale.some((a) => contains(a, top, left))
    ) {
      return;
    }
    const value = this.resultAt(sheet, top, left);
    if (!value) {
      return;
    }
    const spill = this.doc.spillAnchorAt(sheet.id, top, left);
    const own = spill?.row === top && spill.col === left;
    const block: Area = {
      top,
      left,
      bottom: own ? spill.bottom : top,
      right: own ? spill.right : left,
    };
    const resized = block.bottom !== area.bottom || block.right !== area.right;
    if (resized && dynamic && this.canFill(layout, block)) {
      giveContent(writes, top, left, () => () => ({ kind: 'refilled', value, block }));
      this.fill(plan, area);
      this.fill(plan, block);
    } else {
      // An array of a fixed size keeps it, whatever the app shows.
      const { bottom, right } = area;
      this.fill(plan, {
        top,
        left,
        bottom: Math.min(bottom, block.bottom),
        right: Math.min(right, block.right),
      });
    }
  }

  /** Have the charts name the cells the app shows, where `places` says they are in the file. */
  followCharts(places: ReadonlyArray<ObjectPlaces | undefined>): void {
    for (const [i, sheet] of this.sheets.entries()) {
      followCharts(sheet.objects, this.places.get(sheet) ?? places[i], {
        patch: this.patch,
        doc: this.doc,
        path: this.inFile.get(sheet)!.path,
        sheetName: (id) => this.nameInFile(id),
        date1904: this.book.date1904,
        lose: ({ row, col }) => this.losses.add('object', sheet.name, row, col),
      });
    }
  }

  /** The name in the file of a worksheet, by its id. */
  private nameInFile(id: string): string | null {
    const sheet = this.doc.sheetById(id);
    return (sheet && this.inFile.get(sheet)?.fileName) ?? null;
  }

  // ----- Writing -----

  /** The file with everything planned written into it, or null when it is not the file it seemed. */
  async write(): Promise<Uint8Array | null> {
    const patch = new PackagePatch(this.patch.base, this.patch);
    let formulasMoved = this.moved !== null;
    const pivots = new PivotSources(this.pack, this.book, this.sheets, this.moved?.pivots);
    for (const plan of this.plans.values()) {
      if (plan.isChart && !needsCells(plan)) {
        patchChartSheet(patch, plan);
        continue;
      }
      const { sheet, path, xml, writes, heights, head, rows, tail, stale } = plan;
      const patched = await patchSheetPart(xml, {
        cells: writes,
        heights,
        heightNeeded: (row) => heightNeeded(sheet, plan.now, row),
        head,
        rows,
        isHidden: (row) => rows?.now(row) ?? spanAt(sheet.hiddenRows, row) !== null,
        tail,
        stale,
        formatWith: (format, change) => this.styles?.format(format, change) ?? format,
        isRich: (index) => this.richStrings().has(index),
        resultAt: (row, col) => this.resultAt(sheet, row, col),
        pictureNumber: (value) => this.cellPictures.numberOf(value),
        onValue: pivots.watch(sheet),
        showsDay: this.book.date1904 ? (format) => showsDay(this.numberOf(format)?.format) : undefined,
      });
      if (!patched) {
        return null;
      }
      formulasMoved ||= patched.formulasMoved;
      if (patched.splices.length > 0 || plan.isChart) {
        const entry = plan.isChart ? null : this.pack.entryOf(path);
        patch.set(path, new SplicedPart(xml, patched.splices, entry));
      }
      if (plan.isChart) {
        patch.retype(path, WORKSHEET_TYPE, this.book.path, 'worksheet');
      }
    }
    if (this.styles?.full) {
      return null;
    }
    patch.edit(this.book.path, (xml) => this.changedBook(xml));
    this.sheets.forEach((sheet, i) => {
      if (sheet.hidden && !this.book.sheets[i].hidden) patch.edit(this.book.sheets[i].path, unselected);
    });
    pivots.refresh(patch, this.doc);
    if (patch.parts.size === 0) {
      return this.bytes;
    }
    if (this.retyped || this.sheets.some((sheet) => this.isShownAnew(sheet))) {
      this.refreshCharts(patch);
    }
    const styles = this.styles?.xml();
    if (styles) {
      patch.set(this.stylesPath, styles);
    }
    // The list of formula cells has to be exact, and is made again when it is missing.
    if (formulasMoved) {
      patch.removeRelated(this.book.path, 'calcchain');
    }
    return patch.failed ? null : patchZip(this.bytes, patch.parts, patch.names);
  }

  private isShownAnew(sheet: Worksheet): boolean {
    const { rows = null, head } = this.plans.get(sheet) ?? {};
    return rows !== null || (head?.hiddenCols ?? null) !== null;
  }

  /** Give the charts of the file what their cells hold now. */
  private refreshCharts(patch: PackagePatch): void {
    refreshCharts(
      patch,
      this.book.sheets.map(({ path }) => path),
      {
        doc: this.doc,
        scope: this.scopes.on(this.sheets[0]),
        isChanged: (sheet, row, col) => {
          const { writes, stale } = this.plans.get(sheet) ?? {};
          return writes?.get(row)?.has(col) || stale?.some((area) => contains(area, row, col)) || false;
        },
        isShownAnew: (sheet) => this.isShownAnew(sheet),
        resultAt: (sheet, row, col) => this.resultAt(sheet, row, col),
        date1904: this.book.date1904,
      },
    );
  }

  /** The workbook part `xml` with what it says of the file as a whole, or null when that cannot be said. */
  private changedBook(xml: string): string | null {
    const viewed = [...this.plans.values()].some(({ head: { freeze, gridlines, zeros, zoom } }) =>
      [freeze, gridlines, zeros, zoom].some((own) => own !== undefined),
    );
    const hidden = new Map(this.sheets.map((sheet, i) => [this.book.sheets[i].index, sheet.hidden]));
    const listed = withHiddenSheets(xml, hidden);
    const named = this.names.length > 0 ? withNames(listed, this.names) : listed;
    const shown = viewed && named !== null ? withWindow(named) : named;
    return shown !== null && this.hasFormulas && this.retyped ? recalculatedOnOpening(shown) : shown;
  }

  private richStrings(): ReadonlySet<number> {
    const path = this.pack.partOfType(this.book.path, 'sharedstrings') ?? 'xl/sharedStrings.xml';
    return (this.rich ??= richStrings(this.pack.text(path) ?? ''));
  }
}
