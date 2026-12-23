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
import { MAX_SPILL_ANCHORS, MAX_SPILL_CELLS } from '../../formula/spill';
import type { FormulaValue } from '../../formula/value';
import { isFormula } from '../../formula';
import { CellMemo } from '../../workbook/cell-memo';
import type { CellStyle } from '../../workbook/cell-style';
import type { DisplayLanguageId } from '../../workbook/display-language';
import { FormulaRunBuilder } from '../../workbook/formula-runs';
import { MAX_TEXT_RUNS, type RunFormat, type TextRun } from '../../workbook/rich-text';
import { clampRowHeight, MAX_ROW_HEIGHT, MIN_ROW_HEIGHT } from '../../workbook/row-heights';
import { RSF_COL_WIDTH_MAX, RSF_COL_WIDTH_MIN } from '../../workbook/rsf-codec';
import type { SheetImage } from '../../workbook/sheet-images';
import type { Worksheet } from '../../workbook/worksheet';
import { MAX_IMPORTED_CELLS } from '../import-limits';
import { type Area, readArea } from './area';
import { Axis } from './axis';
import { inputOf, needsQuoting } from './cell-input';
import { FormulaReader } from './formula-fill';
import type { FormulaScope, FormulaTranslation } from './formula-read';
import type { LossLog } from './losses';
import { flagElement } from './package';
import {
  MAX_COL_INDEX,
  MAX_ROW_INDEX,
  type RawCell,
  type RawFormula,
  type RawRow,
  type RawSheet,
  serialFrom1904,
  type SheetHandler,
} from './sheet-read';
import { digitWidth, EXTRA_PADDING, PX_PER_POINT, widthToPixels } from './sizes';
import type { RichPart } from './strings-read';
import type { CellFormat, StyleSheet } from './styles-read';
import { boolAttr, child, childrenOf, numAttr } from './xml';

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
/** A row this tall (px) shows whether its text is at the bottom or in the middle. */
const TALL_ROW = 36;

interface ColumnSetting {
  from: number;
  to: number;
  /** In characters of the default font, or null when the column has no width of its own. */
  width: number | null;
  hidden: boolean;
  format: CellFormat | null;
}

/** What a text's own fonts come to, worked out once for all the cells that hold it. */
interface PartsInfo {
  strike: boolean;
  script: boolean;
  /** The runs, by the style of the cell they are in. */
  runs: Map<CellStyle | null, TextRun[] | null>;
}

/** A row's inputs are kept without holes unless a cell stands further than this from the one before it. */
const MAX_GAP = 64;

const BLANK_CELL: Omit<RawCell, 'row' | 'col' | 'format'> = {
  value: { type: 'empty' },
  parts: null,
  formula: null,
  hasValue: false,
  isoDate: false,
  hasValueMetadata: false,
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
  private readonly heights = new Map<number, number>();
  private readonly rowFormats = new Map<number, CellFormat>();
  private readonly formulas: FormulaReader;
  private readonly styleCache = new Map<CellFormat, Array<CellStyle | null | undefined>>();
  private readonly placedStyles = new Map<CellStyle, CellStyle | null>();
  private readonly partsInfo = new WeakMap<readonly RichPart[], PartsInfo>();
  private laidOut: SheetGeometry | null = null;
  private columns: ColumnSetting[] = [];
  private columnFills = false;
  private rowFill = false;
  private tallRow = false;
  private wraps = false;
  /** The rows the file hides, by hand or by its filter. */
  readonly hiddenRowSet = new Set<number>();
  private valueRows = 0;
  private valueCols = 0;
  private styledRows = 0;
  private styledCols = 0;
  /** Results the file stores for formula cells; a formula without one has no entry. */
  readonly stored = new CellMemo<FormulaValue>();
  /** Formulas that fill more than one cell. */
  readonly blocks: ArrayBlock[] = [];
  /** Every other element of the worksheet part. */
  parts: RawSheet['parts'] = new Map();

  constructor(
    private readonly book: BookContext,
    scope: FormulaScope,
    /** The worksheet's name in the app. */
    readonly name: string,
  ) {
    this.formulas = new FormulaReader(scope);
  }

  // ----- Reading -----

  start(parts: RawSheet['parts']): void {
    const columns = childrenOf(parts.get('cols')?.[0], 'col').flatMap((node): ColumnSetting[] => {
      const from = (numAttr(node.attrs.min) ?? 0) - 1;
      const to = Math.min((numAttr(node.attrs.max) ?? 0) - 1, MAX_COL_INDEX);
      if (from < 0 || to < from) {
        return [];
      }
      const format = numAttr(node.attrs.style);
      return [
        {
          from,
          to,
          width: numAttr(node.attrs.width),
          hidden: boolAttr(node.attrs.hidden),
          format: format === null ? null : (this.book.styles.formats[format] ?? null),
        },
      ];
    });
    // Columns are set once each and in order; where a file says otherwise, the first setting counts.
    let next = 0;
    this.columns = [];
    for (const column of columns.sort((a, b) => a.from - b.from)) {
      if (column.to >= next) {
        this.columns.push({ ...column, from: Math.max(column.from, next) });
        next = column.to + 1;
      }
    }
    this.columnFills = this.columns.some((column) => column.format?.visibleBlank);
  }

  row(row: RawRow): void {
    const px = row.height === null ? null : row.height * PX_PER_POINT;
    this.tallRow = px !== null && px >= TALL_ROW;
    if (px !== null && px > 0 && (row.custom || this.tallRow)) {
      this.heights.set(row.row, row.custom ? px : -px);
    }
    if (row.hidden) {
      this.hiddenRowSet.add(row.row);
    }
    const format = row.format === null ? null : (this.book.styles.formats[row.format] ?? null);
    this.rowFill = format?.visibleBlank === true;
    if (format && (this.rowFill || this.columnFills)) {
      this.rowFormats.set(row.row, format);
    }
    if (row.outline) {
      this.book.losses.add('outline', this.name);
    }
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
    if (this.blocks.length > 0 || (this.book.date1904 && !isText && format.number.isDate)) {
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
    if (this.book.date1904 && cell.value.type === 'number' && format.number.isDate) {
      cell.value = { type: 'number', value: serialFrom1904(cell.value.value) };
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
    if (input !== '') {
      this.place(row, col, input, format, translated?.ok === true && translated.copied === true);
    }
    if (cell.hasValueMetadata && isError(cell.value)) {
      this.book.losses.add('picture', this.name, row, col);
    }
    this.addStyle(row, col, this.withRuns(this.styleFor(cell, format), cell, input), format.visibleBlank);
    this.countLosses(cell, format);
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
    if (format.wrap) {
      this.wraps = true;
      if ((this.heights.get(row) ?? 0) < 0) {
        this.heights.delete(row); // the app measures wrapped text itself
      }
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
      if (fills && this.canPlace(block)) {
        this.book.totals.arrayCells += areaCells(block);
        this.blocks.push({ ...block, stored: new CellMemo() });
      }
      return translated.src;
    }
    if (!hasResult && formula.text !== '') {
      this.book.losses.add('formulaUncomputed', this.name, row, col);
      return `=${formula.text}`;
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
      this.book.totals.arrayCells + areaCells(block) <= MAX_SPILL_CELLS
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
    this.revisit ||= style?.verticalAlign === 'top' || style?.verticalAlign === 'middle';
    if (visibleBlank && style !== null) {
      this.styledRows = Math.max(this.styledRows, row + 1);
      this.styledCols = Math.max(this.styledCols, col + 1);
    }
  }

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
    const known = this.infoOf(cell.parts).runs;
    let runs = known.get(style);
    if (runs === undefined) {
      runs = this.runsOf(cell.parts, style ?? {});
      known.set(style, runs);
    }
    return runs ? { ...style, runs } : style;
  }

  private infoOf(parts: readonly RichPart[]): PartsInfo {
    let info = this.partsInfo.get(parts);
    if (!info) {
      info = {
        strike: parts.some(({ props }) => flagElement(child(props, 'strike'))),
        script: parts.some(({ props }) => /script$/.test(child(props, 'vertAlign')?.attrs.val ?? '')),
        runs: new Map(),
      };
      this.partsInfo.set(parts, info);
    }
    return info;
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
        for (const key of ['bold', 'italic', 'underline'] as const) {
          if ((font[key] ?? false) !== (cell[key] ?? false)) run[key] = font[key] ?? false;
        }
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
    for (const lost of format.lost) {
      if (!blank || lost === 'fillPattern' || lost === 'diagonalBorder') {
        losses.add(lost, this.name, row, col);
      }
    }
    const info = cell.parts && this.infoOf(cell.parts);
    if (info?.strike) {
      losses.add('strike', this.name, row, col);
    }
    if (info?.script) {
      losses.add('textLayout', this.name, row, col);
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

  /** Give `sheet` (made from {@link rows}) its styles, sizes and wrapping. */
  decorate(sheet: Worksheet): void {
    const formulas = this.runs.finish(sheet.rowCount, sheet.columnCount);
    if (formulas) {
      sheet.adoptFormulas(formulas);
    }
    this.giveStyles(sheet);
    const heights = new Map<number, number>();
    for (const [row, px] of this.heights) {
      if (row < sheet.rowCount) {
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
    if (this.wraps) {
      sheet.displayWrap = true;
    }
    sheet.displayColWidths = this.columnWidths(sheet.columnCount);
    sheet.view.colWidths = sheet.displayColWidths.slice();
  }

  private giveStyles(sheet: Worksheet): void {
    const fills = this.columnFills || this.rowFormats.size > 0;
    if (!fills && !this.revisit && sheet.contains(this.maxStyledRow, this.maxStyledCol)) {
      // Without a fill to keep off, no cell was noted as having no style.
      sheet.adoptStyles(this.styles as Map<number, Map<number, CellStyle>>);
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
    // Text is in the middle of its row, and at the top where rows wrap.
    if (style?.verticalAlign !== (this.wraps ? 'top' : 'middle')) {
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

  /** The fill and borders of blank cells the file does not list: their row's, else their column's. */
  private fillBlanks(sheet: Worksheet): void {
    const byColumn: Array<CellStyle | null> = [];
    for (const { from, to, format } of this.columns) {
      for (let c = from; format?.visibleBlank && c <= Math.min(to, sheet.columnCount - 1); c++) {
        byColumn[c] = format.style;
      }
    }
    if (byColumn.length === 0 && this.rowFormats.size === 0) {
      return;
    }
    let left = MAX_FILLED_BLANKS;
    for (let r = 0; r < sheet.rowCount && left > 0; r++) {
      const own = this.rowFormats.get(r);
      const count = own ? sheet.columnCount : byColumn.length;
      for (let c = 0; c < count; c++) {
        const style = own ? (own.visibleBlank ? own.style : null) : (byColumn[c] ?? null);
        if (style) {
          sheet.setStyle(r, c, this.placed(style));
          left -= 1;
        }
      }
    }
  }

  /** Column widths in the app's pixels, sparse; empty when the file sets none. */
  private columnWidths(count: number): number[] {
    const usual = numAttr(this.parts.get('sheetFormatPr')?.[0]?.attrs.defaultColWidth);
    const set = this.columns.filter((column) => column.width !== null && column.from < count);
    if (set.length === 0 && usual === null) {
      return [];
    }
    const widths = new Array<number>(count).fill(this.columnPixels(usual ?? DEFAULT_WIDTH));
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

  /** The rows and columns in the file's own pixels, once the worksheet is read (hidden columns take no room). */
  get geometry(): SheetGeometry {
    return (this.laidOut ??= this.layOut());
  }

  private layOut(): SheetGeometry {
    const usual = this.parts.get('sheetFormatPr')?.[0]?.attrs;
    const pixels = (width: number): number => Math.max(0, widthToPixels(width, this.digitWidth));
    const usualWidth = pixels(numAttr(usual?.defaultColWidth) ?? DEFAULT_WIDTH);
    const widths = new Map<number, number>();
    for (const { from, to, width, hidden } of this.columns) {
      const own = hidden ? 0 : width === null ? usualWidth : pixels(width);
      for (let col = from; col <= to; col++) widths.set(col, own);
    }
    const heights = new Map<number, number>();
    for (const [row, px] of this.heights) heights.set(row, Math.abs(px));
    const usualHeight = (numAttr(usual?.defaultRowHeight) ?? 15) * PX_PER_POINT;
    return {
      cols: new Axis(usualWidth, widths, MAX_COL_INDEX),
      rows: new Axis(Math.abs(usualHeight), heights, MAX_ROW_INDEX),
    };
  }

  /** Report the rows and columns the file hides (the app shows them), leaving out rows a filter hides. */
  reportHidden(filtered: Area | null): void {
    const { losses } = this.book;
    const rows = [...this.hiddenRowSet].filter(
      (row) => row < this.valueRows && !(filtered && row > filtered.top && row <= filtered.bottom),
    );
    if (rows.length > 0) {
      losses.add('hiddenRow', this.name, rows[0], 0, rows.length);
    }
    for (const { from, to, hidden } of this.columns) {
      const last = Math.min(to, this.valueCols - 1);
      if (hidden && last >= from) {
        losses.add('hiddenColumn', this.name, 0, from, last - from + 1);
      }
    }
  }
}

/** The sizes of a worksheet's rows and columns as the file lays them out, for placing its drawings. */
export interface SheetGeometry {
  readonly cols: Axis;
  readonly rows: Axis;
}

const areaCells = ({ top, left, bottom, right }: Area): number => (bottom - top + 1) * (right - left + 1);

/** A column's width when the file does not say, in characters. */
const DEFAULT_WIDTH = 8.43 + 5 / 7;

/** A column width in characters as pixels, as the format defines it. */
function isError(value: FormulaValue): boolean {
  return value.type === 'error';
}
