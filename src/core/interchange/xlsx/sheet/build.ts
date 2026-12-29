// SPDX-License-Identifier: MIT
/**
 * One worksheet of an `.xlsx` file, gathered cell by cell and then written
 * into a {@link Worksheet}: inputs, styles, column widths, row heights and
 * view settings. Drawings, comments and rules come from other parts and are
 * added by their own modules.
 *
 * A formula's stored result is kept beside it ({@link SheetBuilder.stored})
 * until the finished workbook has shown that the app computes the same one
 * (`result-check.ts`).
 */
import { MAX_SPILL_ANCHORS, MAX_SPILL_CELLS } from '../../../formula/spill';
import type { FormulaValue } from '../../../formula/value';
import { pictureValue, valuePicture } from '../../../formula/picture-value';
import { isFormula } from '../../../formula';
import { CellMemo } from '../../../workbook/cell/memo';
import { SparseCellMap } from '../../../workbook/sparse-cell-map';
import type { CellStyle } from '../../../workbook/cell/style';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { tidySpans } from '../../../workbook/hidden-lines';
import { FormulaRunBuilder } from '../../../workbook/formula-runs';
import { MAX_TEXT_RUNS, type RunFormat, type TextRun } from '../../../workbook/rich-text';
import { clampRowHeight, MAX_ROW_HEIGHT, MIN_ROW_HEIGHT } from '../../../workbook/row-heights';
import { RSF_COL_WIDTH_MAX, RSF_COL_WIDTH_MIN } from '../../../rsf/codec';
import { type ImageStore, MAX_FILE_IMAGES, type SheetImage } from '../../../workbook/sheet/images';
import type { Worksheet } from '../../../workbook/worksheet';
import { MAX_IMPORTED_CELLS } from '../../import-limits';
import { type Area, cellCount, LAST_ROW, readArea } from '../area';
import { inputOf, needsQuoting } from '../cell-input';
import { serialFrom1904, showsDay } from '../days-1904';
import { FormulaReader } from '../formula-fill';
import { type FormulaScope, type FormulaTranslation, parseTranslated } from '../read/formula';
import type { LossLog } from '../losses';
import { buttonsBefore, OutlineReader } from '../outline';
import type { RawCell, RawFormula, RawRow, RawSheet, SheetHandler } from '../read/sheet';
import {
  type ColumnSetting,
  usualWidthOf,
  hidesOtherRows,
  layOut,
  ownHeight,
  readColumns,
  type SheetGeometry,
  TALL_ROW,
} from './geometry';
import { digitWidth, EXTRA_PADDING, PX_PER_POINT, widthToPixels } from '../sizes';
import type { RichValues } from '../read/rich-values';
import type { RichPart } from '../read/strings';
import type { CellFormat, StyleSheet } from '../read/styles';
import { boolAttr, child, numAttr } from '../xml';

/** What every worksheet of one file is read with. */
export interface BookContext {
  styles: StyleSheet;
  language: DisplayLanguageId;
  /** Dates count from 1904. */
  date1904: boolean;
  /**
   * The file asks to be recalculated when it is opened, so a stored result
   * may be a placeholder: `0` is taken as none.
   */
  staleResults: boolean;
  losses: LossLog;
  /** The pictures read so far, by part (null: not one the app shows). */
  pictures: Map<string, SheetImage | null>;
  rich: RichValues;
  /** The pictures placed in cells. */
  cellImages: ImageStore;
  /** What all worksheets together have taken so far, against the limits below. */
  totals: ImportTotals;
}

export interface ImportTotals {
  /** Text cells that look like numbers, stored as text. */
  quoted: number;
  /** Cells the file lists, blank ones included. */
  cells: number;
  /** The length of every formula, written out for its cell. */
  formulaChars: number;
  /** Cells that formulas filling a block cover. */
  arrayCells: number;
}

export const noTotals = (): ImportTotals => ({ quoted: 0, cells: 0, formulaChars: 0, arrayCells: 0 });

/** A formula that fills a block of cells: the anchor's formula and the block. */
export interface ArrayBlock extends Area {
  /** The values the other cells of the block hold in the file, by cell. */
  stored: CellMemo<FormulaValue>;
}

/** Styled blank cells past the data are kept up to this many rows and columns. */
const MAX_BLANK_ROWS = 5000;
const MAX_BLANK_COLS = 256;
/** Blank cells given a row's or column's fill or border, per worksheet. */
const MAX_FILLED_BLANKS = 2_000_000;
/**
 * Text cells made of digits kept as text (`="1001"`), per file. A formula
 * costs more than a literal, so past this only text a number would show
 * differently (`00123`) stays text.
 */
const MAX_QUOTED = 200_000;
/** Most cells one file may list. Blank ones a style makes count too, so this is above what the workbook may hold. */
const MAX_LISTED_CELLS = 2 * MAX_IMPORTED_CELLS;
/** Longest all formulas of one file may be together: a few bytes in the file can stand for a long one. */
const MAX_FORMULA_CHARS = 1_000_000_000;

/** Columns with a setting of their own and the look of their blank cells. */
type ColumnLook = Omit<ColumnSetting, 'format'> & { format: CellFormat | null };

/** A row's inputs are kept without holes unless a cell stands further than this from the one before it. */
const MAX_GAP = 64;

const BLANK_CELL: Omit<RawCell, 'row' | 'col' | 'format'> = {
  value: { type: 'empty' },
  parts: null,
  formula: null,
  hasValue: false,
  isoDate: false,
  valueMetadata: 0,
};

const isBlankText = (value: FormulaValue): boolean => value.type === 'empty';

export class SheetBuilder implements SheetHandler {
  /** Row-major inputs; a row with none is a hole. */
  private readonly inputs: string[][] = [];
  /** The cells' styles by row and column (null: a cell that does not take its row's or column's). */
  private readonly styles = new Map<number, Map<number, CellStyle | null>>();
  /** The styles of the row last given one. */
  private rowStyles = new Map<number, CellStyle | null>();
  private rowStyled = -1;
  private maxStyledCol = -1;
  private maxStyledRow = -1;
  /** The styles cannot be handed over as they are: {@link decorate} goes through them. */
  private revisit = false;
  /** The formula cells as the worksheet groups them. */
  private readonly runs = new FormulaRunBuilder();
  /** The heights rows have in the file, px: those that only fit their text are negative. */
  private readonly heights = new Map<number, number>();
  /** The rows with wrapped text that decides their height: the app measures it itself. */
  private readonly fitted = new Set<number>();
  private readonly rowFormats = new Map<number, CellFormat>();
  private readonly formulas: FormulaReader;
  private readonly styleCache = new Map<CellFormat, Array<CellStyle | null | undefined>>();
  private readonly placedStyles = new Map<CellStyle, CellStyle | null>();
  /** What a text's own fonts come to, by the style of the cell it is in: worked out once for all that hold it. */
  private readonly partRuns = new WeakMap<readonly RichPart[], Map<CellStyle | null, TextRun[] | null>>();
  private laidOut: SheetGeometry | null = null;
  private columns: ColumnLook[] = [];
  private columnFills = false;
  private rowFill = false;
  private tallRow = false;
  /** The rows the file hides, by hand or by its filter, and those it says nothing of that. */
  private readonly rowsHidden = new Set<number>();
  private readonly rowsShown = new Set<number>();
  private readonly rowGroups = new OutlineReader();
  private readonly colGroups = new OutlineReader();
  /** The file hides every row it does not list. */
  private othersHidden = false;
  private valueRows = 0;
  private valueCols = 0;
  private styledRows = 0;
  private styledCols = 0;
  /** Results the file stores for formula cells; a formula without one has no entry. */
  readonly stored = new CellMemo<FormulaValue>();
  /** Formulas that fill more than one cell. */
  readonly blocks: ArrayBlock[] = [];
  /** Whether an array has no result in the file: only the app knows how many cells it fills. */
  hasUncomputedArrays = false;
  /** Every other element of the worksheet part. */
  parts: RawSheet['parts'] = new Map();

  constructor(
    private readonly book: BookContext,
    private readonly scope: FormulaScope,
    /** The worksheet's name in the app. */
    readonly name: string,
  ) {
    this.formulas = new FormulaReader(scope);
  }

  // ----- Reading -----

  start(parts: RawSheet['parts']): void {
    this.columns = readColumns(parts.get('cols')?.[0]).map(({ format, ...column }) => ({
      ...column,
      format: format === null ? null : (this.book.styles.formats[format] ?? null),
    }));
    for (const { from, to, level, collapsed } of this.columns) this.colGroups.add(from, to, level, collapsed);
    this.columnFills = this.columns.some(({ format }) => format && reachesBlanks(format));
    this.othersHidden = hidesOtherRows(parts.get('sheetFormatPr')?.[0]?.attrs);
  }

  row(row: RawRow): void {
    const px = ownHeight(row);
    this.tallRow = px !== null && px >= TALL_ROW;
    if (px !== null) {
      this.heights.set(row.row, row.custom ? px : -px);
    }
    if (row.hidden) {
      this.rowsHidden.add(row.row);
    } else if (this.othersHidden) {
      this.rowsShown.add(row.row);
    }
    const format = row.format === null ? null : (this.book.styles.formats[row.format] ?? null);
    this.rowFill = format !== null && reachesBlanks(format);
    if (format && (this.rowFill || this.columnFills)) {
      this.rowFormats.set(row.row, format);
    }
    this.rowGroups.add(row.row, row.row, row.level, row.collapsed);
  }

  /** Whether the file holds more than can be kept, so that reading it stops. */
  get full(): boolean {
    const { cells, formulaChars } = this.book.totals;
    return cells > MAX_LISTED_CELLS || formulaChars > MAX_FORMULA_CHARS;
  }

  /** An ordinary formula and its stored result; `filled`: see {@link FormulaReader.readFilled}. */
  formulaCell(cell: RawCell, text: string, filled: boolean): void {
    this.cell(cell, this.formulas.readFilled(text, filled, cell.row, cell.col));
  }

  /**
   * {@link cell} for a value that is nothing but itself: a number, or (with
   * `value` null) a text without parts that the app reads as that text.
   * `input` is what the app keeps for it. Most cells of a large file are one.
   */
  literal(row: number, col: number, formatIndex: number, input: string, value: number | null): void {
    const format = this.book.styles.formats[formatIndex] ?? this.book.styles.plain;
    const isText = value === null;
    if (this.blocks.length > 0 || (this.book.date1904 && !isText && showsDay(format.number.format))) {
      this.cell({
        ...BLANK_CELL,
        row,
        col,
        format: formatIndex,
        value: isText ? { type: 'string', value: input } : { type: 'number', value },
        hasValue: true,
      });
      return;
    }
    this.book.totals.cells += 1;
    this.place(row, col, input, format, false);
    this.addStyle(
      row,
      col,
      this.sharedStyle(format, isText, format.bottom && this.tallRow),
      format.visibleBlank,
    );
    if (isText ? !format.number.textExact : !format.number.exact(value)) {
      this.book.losses.add('numberFormat', this.name, row, col);
    }
    for (const lost of format.lost) {
      this.book.losses.add(lost, this.name, row, col);
    }
  }

  /** `translated` is the cell's formula as the app writes it; null when the cell has none of its own. */
  cell(cell: RawCell, translated: FormulaTranslation | null = this.translate(cell)): void {
    this.book.totals.cells += 1;
    const { row, col } = cell;
    const format = this.book.styles.formats[cell.format] ?? this.book.styles.plain;
    const block = cell.formula ? undefined : this.blockAt(row, col);
    if (this.book.date1904 && cell.value.type === 'number' && showsDay(format.number.format)) {
      cell.value = { type: 'number', value: serialFrom1904(cell.value.value) };
    }
    if (cell.valueMetadata > 0 && cell.value.type === 'error') {
      cell.value = this.richValue(cell.valueMetadata, row, col) ?? cell.value;
    }
    if (block) {
      block.stored.set(row, col, cell.value);
      if (cell.value.type !== 'empty') {
        this.reach(row, col); // an array may go further than every other cell
      }
      this.addStyle(row, col, this.styleFor(cell, format), true);
      this.countLosses(cell, format);
      return;
    }
    const input = cell.formula
      ? this.formulaInput(cell, cell.formula, translated)
      : this.valueInput(cell.value, row, col);
    if (!cell.formula && valuePicture(cell.value) !== null) {
      this.stored.set(row, col, cell.value); // the app keeps it as a formula
    }
    if (input !== '') {
      this.place(row, col, input, format, translated?.ok === true && translated.copied === true);
    }
    this.addStyle(row, col, this.withRuns(this.styleFor(cell, format), cell, input), format.visibleBlank);
    this.countLosses(cell, format);
  }

  /** The picture or the newer error a cell stands for in the file, or null when the app does not know it. */
  private richValue(vm: number, row: number, col: number): FormulaValue | null {
    const { rich, cellImages, losses } = this.book;
    const held = rich.at(vm);
    if (held && 'error' in held) {
      return { type: 'error', code: held.error };
    }
    if (!held || cellImages.size >= MAX_FILE_IMAGES) {
      losses.add('picture', this.name, row, col);
      return null;
    }
    return pictureValue(cellImages.add(held.picture), held.alt);
  }

  /** `copied`: `input` is known to be the formula right above it filled down. */
  private place(row: number, col: number, input: string, format: CellFormat, copied: boolean): void {
    const cells = (this.inputs[row] ??= []);
    if (col - cells.length <= MAX_GAP) {
      while (cells.length < col) cells.push('');
    }
    if (isFormula(input)) {
      this.runs.add(row, col, input, copied);
    } else if (cells[col]) {
      this.runs.disorder(); // the file has the cell twice
    }
    cells[col] = input;
    this.reach(row, col);
    if (format.wrap && (this.heights.get(row) ?? 0) < 0) {
      this.fitted.add(row);
    }
  }

  /** The worksheet has a value at a cell, and so is at least as large. */
  private reach(row: number, col: number): void {
    this.valueRows = Math.max(this.valueRows, row + 1);
    this.valueCols = Math.max(this.valueCols, col + 1);
  }

  private blockAt(row: number, col: number): ArrayBlock | undefined {
    // Blocks are few and a worksheet is read top to bottom: the newest ones are met first.
    for (let i = this.blocks.length - 1; i >= 0 && i >= this.blocks.length - 64; i--) {
      const block = this.blocks[i];
      if (row >= block.top && row <= block.bottom && col >= block.left && col <= block.right) {
        return block;
      }
    }
    return undefined;
  }

  private valueInput(value: FormulaValue, row: number, col: number): string {
    if (value.type === 'string' && needsQuoting(value.value)) {
      this.book.totals.quoted += 1;
      if (this.book.totals.quoted > MAX_QUOTED && String(Number(value.value)) === value.value) {
        this.book.losses.add('textNumber', this.name, row, col);
        return value.value;
      }
    }
    return inputOf(value);
  }

  private translate({ formula, row, col }: RawCell): FormulaTranslation | null {
    return formula && formula.kind !== 'dataTable' && (formula.text !== '' || formula.kind === 'shared')
      ? this.formulas.read(formula, row, col)
      : null;
  }

  /** The formula as the app writes it, or its stored result when the app has no such formula. */
  private formulaInput(cell: RawCell, formula: RawFormula, translated: FormulaTranslation | null): string {
    const { row, col, value } = cell;
    const hasResult =
      cell.hasValue && !(this.book.staleResults && value.type === 'number' && value.value === 0);
    if (!translated) {
      if (formula.kind === 'dataTable') {
        this.book.losses.add('formulaUnsupported', this.name, row, col);
      }
      return inputOf(value);
    }
    if (translated.ok) {
      const block = formula.kind === 'array' ? readArea(formula.ref ?? '') : null;
      const fills = block !== null && (block.bottom > block.top || block.right > block.left);
      if (fills && hasResult && !this.canPlace(block)) {
        this.book.losses.add('formulaDifferent', this.name, row, col);
        return inputOf(value);
      }
      this.book.totals.formulaChars += translated.src.length;
      if (hasResult) {
        // A formula's empty result is an empty text, never a blank cell.
        this.stored.set(row, col, value.type === 'empty' ? { type: 'string', value: '' } : value);
      }
      this.hasUncomputedArrays ||= !hasResult && formula.kind === 'array';
      if (fills && this.canPlace(block)) {
        this.book.totals.arrayCells += cellCount(block);
        this.blocks.push({ ...block, stored: new CellMemo() });
      }
      return translated.src;
    }
    if (!hasResult && formula.text !== '') {
      const input = `=${formula.text}`;
      // One the app cannot read either is counted with the others of its kind (`result-check.ts`).
      if (parseTranslated(input, this.scope).ok) {
        this.book.losses.add('formulaUncomputed', this.name, row, col);
      }
      return input;
    }
    this.book.losses.add(
      translated.reason === 'external' ? 'formulaExternal' : 'formulaUnsupported',
      this.name,
      row,
      col,
    );
    return inputOf(value);
  }

  /**
   * Whether the app could show an array of this size beside those before it.
   * One that it could not keeps the file's values from the start: its block
   * may name every cell of the format's grid.
   */
  private canPlace(block: Area): boolean {
    return (
      this.blocks.length < MAX_SPILL_ANCHORS &&
      this.book.totals.arrayCells + cellCount(block) <= MAX_SPILL_CELLS
    );
  }

  // ----- Styles -----

  private addStyle(row: number, col: number, style: CellStyle | null, visibleBlank: boolean): void {
    if (style === null && !this.rowFill && !this.columnFills) {
      return;
    }
    if (row !== this.rowStyled) {
      this.rowStyled = row;
      this.rowStyles = this.styles.get(row) ?? new Map<number, CellStyle | null>();
      this.styles.set(row, this.rowStyles);
      this.maxStyledRow = Math.max(this.maxStyledRow, row);
    }
    this.rowStyles.set(col, style);
    this.maxStyledCol = Math.max(this.maxStyledCol, col);
    this.revisit ||= style?.verticalAlign === 'middle';
    if (visibleBlank && style !== null) {
      this.styledRows = Math.max(this.styledRows, row + 1);
      this.styledCols = Math.max(this.styledCols, col + 1);
    }
  }

  /** The cells and whole columns formatted to be filled in on a locked worksheet. */
  readonly unlocked = (): Area[] => [
    ...[...this.styles].flatMap(([row, cells]) =>
      [...cells].flatMap(([col, style]) =>
        style?.unlocked ? { top: row, left: col, bottom: row, right: col } : [],
      ),
    ),
    ...this.columns.flatMap(({ from, to, format }) =>
      format?.style?.unlocked ? { top: 0, left: from, bottom: LAST_ROW, right: to } : [],
    ),
  ];

  /** The cell's style with its number format, shared between cells of the same format. */
  private styleFor(cell: RawCell, format: CellFormat): CellStyle | null {
    const isText = cell.value.type === 'string' && !cell.formula;
    const bottom = format.bottom && this.tallRow && cell.value.type !== 'empty';
    if (cell.isoDate && !format.number.isDate && cell.value.type === 'number') {
      const dateFormat = Number.isInteger(cell.value.value) ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm:ss';
      return { ...format.style, numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat } };
    }
    return this.sharedStyle(format, isText, bottom);
  }

  /** The style of every cell of `format` that holds text, or does not, and is drawn at the bottom of its row, or not. */
  private sharedStyle(format: CellFormat, isText: boolean, bottom: boolean): CellStyle | null {
    const variant = (isText ? 1 : 0) + (bottom ? 2 : 0);
    let variants = this.styleCache.get(format);
    if (!variants) {
      variants = [];
      this.styleCache.set(format, variants);
    }
    let style = variants[variant];
    if (style === undefined) {
      // Text that reads as a date would be redrawn by a date format; the file shows it as it is.
      const number = isText && format.number.isDate ? null : format.number.format;
      style =
        format.style === null && number === null && !bottom
          ? null
          : {
              ...format.style,
              ...(number ? { numberFormat: number } : {}),
              ...(bottom ? { verticalAlign: 'bottom' as const } : {}),
            };
      variants[variant] = style;
    }
    return style;
  }

  /** `style` with the fonts of the text's parts, when some have their own. */
  private withRuns(style: CellStyle | null, cell: RawCell, input: string): CellStyle | null {
    if (!cell.parts || cell.value.type !== 'string' || input !== cell.value.value) {
      return style;
    }
    let known = this.partRuns.get(cell.parts);
    if (!known) {
      known = new Map();
      this.partRuns.set(cell.parts, known);
    }
    let runs = known.get(style);
    if (runs === undefined) {
      runs = this.runsOf(cell.parts, style ?? {});
      known.set(style, runs);
    }
    return runs ? { ...style, runs } : style;
  }

  private runsOf(parts: readonly RichPart[], cell: CellStyle): TextRun[] | null {
    const { readRun, defaultFont } = this.book.styles;
    const runs: TextRun[] = [];
    let any = false;
    for (const { text, props } of parts) {
      if (text === '') {
        continue;
      }
      const run: TextRun = { text };
      if (props) {
        const font: RunFormat = readRun(props);
        for (const key of ['bold', 'italic', 'underline', 'doubleUnderline', 'strike'] as const) {
          if ((font[key] ?? false) !== (cell[key] ?? false)) run[key] = font[key] ?? false;
        }
        if (font.script !== cell.script) run.script = font.script ?? 'baseline';
        if (font.textColor !== cell.textColor) run.textColor = font.textColor ?? '#000000';
        const family = font.fontFamily ?? defaultFont.family ?? undefined;
        if (font.fontFamily !== cell.fontFamily && family !== undefined) run.fontFamily = family;
        if (font.fontSize !== cell.fontSize) run.fontSize = font.fontSize ?? defaultFont.size;
        any ||= Object.keys(run).length > 1;
      }
      runs.push(run);
    }
    return any && runs.length <= MAX_TEXT_RUNS ? runs : null;
  }

  private countLosses(cell: RawCell, format: CellFormat): void {
    const { losses } = this.book;
    const { row, col, value } = cell;
    const blank = isBlankText(value);
    if (!blank) {
      if (
        value.type === 'number'
          ? !format.number.exact(value.value)
          : value.type === 'string' && !format.number.textExact
      ) {
        losses.add('numberFormat', this.name, row, col);
      }
    }
    for (const lost of blank ? [] : format.lost) {
      losses.add(lost, this.name, row, col);
    }
  }

  // ----- Writing -----

  /**
   * The worksheet's size. `reach` is how far something other than a cell
   * needs it to go (an object's corner, a rule for blank cells).
   */
  size(reach: { rows: number; cols: number }): { rows: number; cols: number } {
    return {
      rows: Math.max(this.valueRows, Math.min(MAX_BLANK_ROWS, Math.max(this.styledRows, reach.rows)), 1),
      cols: Math.max(this.valueCols, Math.min(MAX_BLANK_COLS, Math.max(this.styledCols, reach.cols)), 1),
    };
  }

  /** The inputs as rows of one length; they are the caller's from now on. */
  rows({ rows, cols }: { rows: number; cols: number }): string[][] {
    return Array.from({ length: rows }, (_, r) => {
      const inputs = this.inputs[r] ?? [];
      for (let c = 0; c < cols; c++) {
        inputs[c] ??= '';
      }
      return inputs;
    });
  }

  /** Whether nothing at all is on the worksheet. */
  get isEmpty(): boolean {
    return this.valueRows === 0 && this.styledRows === 0;
  }

  /** Give `sheet` (made from {@link rows}, with its merged cells) its styles and sizes. */
  decorate(sheet: Worksheet): void {
    const formulas = this.runs.finish(sheet.rowCount, sheet.columnCount);
    if (formulas) {
      sheet.adoptFormulas(formulas);
    }
    this.placeMerged(sheet);
    this.giveStyles(sheet);
    const heights = new Map<number, number>();
    for (const [row, px] of this.heights) {
      if (row < sheet.rowCount && !this.fitted.has(row)) {
        heights.set(row, clampRowHeight(Math.abs(px)));
      }
    }
    const format = this.parts.get('sheetFormatPr')?.[0];
    const usual = (numAttr(format?.attrs.defaultRowHeight) ?? 0) * PX_PER_POINT;
    // Rows are 18 to 26 px tall by default, depending on the font; the app's own height stands for those.
    if (boolAttr(format?.attrs.customHeight) && usual >= MIN_ROW_HEIGHT && (usual < 18 || usual > 26)) {
      for (let r = 0; r < Math.min(sheet.rowCount, MAX_BLANK_ROWS); r++) {
        if (!heights.has(r)) heights.set(r, clampRowHeight(Math.min(usual, MAX_ROW_HEIGHT)));
      }
    }
    sheet.rowHeights = heights;
    sheet.displayColWidths = this.columnWidths(sheet.columnCount);
    sheet.view.colWidths = sheet.displayColWidths.slice();
  }

  /**
   * Text goes at the bottom of its cell unless the file says otherwise, which
   * shows in merged cells of several rows as it does in tall ones. The styles
   * read so far say so of every other place.
   */
  private placeMerged(sheet: Worksheet): void {
    const placed = new Map<CellStyle | null, CellStyle>();
    for (const { top, left, bottom } of sheet.merges) {
      const style = this.styles.get(top)?.get(left) ?? null;
      if (bottom === top || style?.verticalAlign !== undefined) {
        continue;
      }
      const low = placed.get(style) ?? { ...style, verticalAlign: 'bottom' };
      placed.set(style, low);
      this.addStyle(top, left, low, false);
    }
  }

  private giveStyles(sheet: Worksheet): void {
    const fills = this.columnFills || this.rowFormats.size > 0;
    if (!fills && !this.revisit && sheet.contains(this.maxStyledRow, this.maxStyledCol)) {
      // Without a fill to keep off, no cell was noted as having no style.
      sheet.adoptStyles(new SparseCellMap(this.styles as Map<number, Map<number, CellStyle>>));
      return;
    }
    this.fillBlanks(sheet);
    for (const [row, styles] of this.styles) {
      for (const [col, style] of styles) {
        sheet.setStyle(row, col, this.placed(style)); // nothing outside the worksheet
      }
    }
  }

  /** `style` without a vertical placement that is the app's own for this worksheet. */
  private placed(style: CellStyle | null): CellStyle | null {
    if (style?.verticalAlign !== 'middle') {
      return style;
    }
    let out = this.placedStyles.get(style);
    if (out === undefined) {
      const rest = { ...style };
      delete rest.verticalAlign;
      out = Object.keys(rest).length === 0 ? null : rest;
      this.placedStyles.set(style, out);
    }
    return out;
  }

  /**
   * The fill and borders of blank cells the file does not list, and whether they can be filled in on a
   * locked worksheet: their row's, else their column's.
   */
  private fillBlanks(sheet: Worksheet): void {
    const isLocked = locksCells(this.parts);
    const ofBlanks = (format: CellFormat | null): CellStyle | null =>
      format && (format.visibleBlank || (isLocked && reachesBlanks(format)))
        ? this.placed(format.style)
        : null;
    const byColumn: Array<CellStyle | null> = [];
    for (const { from, to, format } of this.columns) {
      const style = ofBlanks(format);
      for (let c = from; style && c <= Math.min(to, sheet.columnCount - 1); c++) {
        byColumn[c] = style;
      }
    }
    if (byColumn.length === 0 && this.rowFormats.size === 0) {
      return;
    }
    let left = MAX_FILLED_BLANKS;
    for (let r = 0; r < sheet.rowCount && left > 0; r++) {
      const own = this.rowFormats.get(r);
      const ofRow = own ? ofBlanks(own) : null;
      const count = own ? (ofRow ? sheet.columnCount : 0) : byColumn.length;
      for (let c = 0; c < count; c++) {
        const style = own ? ofRow : byColumn[c];
        if (style) {
          sheet.setStyle(r, c, style);
          left -= 1;
        }
      }
    }
  }

  /** Column widths in the app's pixels, sparse; empty when the file sets none. */
  private columnWidths(count: number): number[] {
    const usual = this.parts.get('sheetFormatPr')?.[0]?.attrs;
    const set = this.columns.filter((column) => column.width !== null && column.from < count);
    // Without a word on widths the app fits the columns to their text, unless objects are placed over them.
    const isSilent = usual?.defaultColWidth === undefined && usual?.baseColWidth === undefined;
    if (set.length === 0 && isSilent && !this.parts.has('drawing')) {
      return [];
    }
    const widths = new Array<number>(count).fill(this.columnPixels(usualWidthOf(usual, this.digitWidth)));
    for (const { from, to, width } of set) {
      widths.fill(this.columnPixels(width!), from, Math.min(to, count - 1) + 1);
    }
    return widths;
  }

  private columnPixels(width: number): number {
    // The app's cells have 7 px more padding than the format counts in a width.
    return Math.max(
      RSF_COL_WIDTH_MIN,
      Math.min(RSF_COL_WIDTH_MAX, widthToPixels(width, this.digitWidth) + EXTRA_PADDING),
    );
  }

  private get digitWidth(): number {
    const { family, size } = this.book.styles.defaultFont;
    return digitWidth(family, size);
  }

  /** The rows and columns in the file's own pixels, once the worksheet is read (hidden ones take no room). */
  get geometry(): SheetGeometry {
    return (this.laidOut ??= layOut(
      this.parts.get('sheetFormatPr')?.[0]?.attrs,
      this.columns,
      {
        heights: new Map([...this.heights].map(([row, px]) => [row, Math.abs(px)])),
        hidden: this.rowsHidden,
        listed: this.othersHidden ? this.rowsShown : null,
      },
      this.digitWidth,
    ));
  }

  /** The rows of `sheet` that the file hides, by hand or by a filter. */
  hiddenRows({ rowCount }: Worksheet): ReadonlySet<number> {
    const hidden = new Set([...this.rowsHidden].filter((row) => row < rowCount));
    for (let row = 0; this.othersHidden && row < rowCount; row++) {
      if (!this.rowsShown.has(row)) hidden.add(row);
    }
    return hidden;
  }

  /**
   * Hide the rows and columns of `sheet` that the file hides, but for the rows
   * `filtered` that its filter hides. Where that would leave none to see they
   * are shown, which is reported.
   */
  hide(sheet: Worksheet, filtered: ReadonlySet<number>): void {
    const { rowCount, columnCount } = sheet;
    const rows = [...this.hiddenRows(sheet)].filter((row) => !filtered.has(row));
    const cols = this.columns.filter(({ from, hidden }) => hidden && from < columnCount);
    sheet.hiddenRows = tidySpans(
      rows.map((row) => ({ from: row, to: row })),
      rowCount,
    );
    sheet.hiddenCols = tidySpans(cols, columnCount);
    if (rows.length > 0 && sheet.hiddenRows.length === 0) {
      this.book.losses.add('hiddenRow', this.name, 0, 0, rowCount);
    }
    if (cols.length > 0 && sheet.hiddenCols.length === 0) {
      this.book.losses.add('hiddenColumn', this.name, 0, 0, columnCount);
    }
    const side = child(this.parts.get('sheetPr')?.[0], 'outlinePr');
    sheet.rowGroups = this.rowGroups.groups(sheet.hiddenRows, rowCount, buttonsBefore(side, 'row'));
    sheet.colGroups = this.colGroups.groups(sheet.hiddenCols, columnCount, buttonsBefore(side, 'col'));
  }
}

/** Whether the file protects the cells of a worksheet. */
export const locksCells = (parts: RawSheet['parts']): boolean =>
  boolAttr(parts.get('sheetProtection')?.[0]?.attrs.sheet);

/** Whether a row or column of cells formatted so has something for its blank cells, which the file does not list. */
const reachesBlanks = ({ visibleBlank, style }: CellFormat): boolean =>
  visibleBlank || style?.unlocked === true;
