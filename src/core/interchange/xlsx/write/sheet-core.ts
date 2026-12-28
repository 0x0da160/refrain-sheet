// SPDX-License-Identifier: MIT
/**
 * The rows of one worksheet part, written by the Rust core
 * (`wasm/src/xlsx_write.rs`): the cells are noted down here and handed over a
 * chunk at a time, and the core writes their XML and compresses it at once.
 * So a part is never in memory as a whole, and no cell is a string of its own.
 *
 * What needs the app's own code is worked out here: the numbers of styles,
 * dates, and the few cells that are more than a value and a look.
 */
import type { XlsxSheetWriter, XlsxStringsWriter } from '../../../../generated/refrain_csv_core';
import type { FormulaValue } from '../../../formula/value';
import { formatCellNumber, formatCellValue, redraws } from '../../../workbook/cell/number-format';
import type { CellStyle } from '../../../workbook/cell/style';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import type { TextRun } from '../../../workbook/rich-text';
import { type FormulaCopies, formulaAt, type StoredFormula } from '../formula-copies';
import { STORED_ERRORS } from './formula';
import { richItem } from './shared-strings';
import {
  ColumnWidths,
  FONT_SIZE,
  type PlainValue,
  points,
  type RowLook,
  type RowsSummary,
  type SheetFrame,
  sheetHead,
  type SheetOutput,
  sheetTail,
  turnOf,
} from '../sheet/frame';
import { formulaCell, isPlain, numberUnits, pictureCell } from './sheet';
import type { SheetDefaults, StyleTable } from './styles';
import { escapeXml } from '../xml';
import type { PackedPart } from '../zip';

// ----- The layout of a chunk (`wasm/src/xlsx_write.rs` says the same) -----

const enum Kind {
  Row = 0,
  Blank = 1,
  Input = 2,
  Text = 3,
  Rich = 4,
  Value = 5,
  Formula = 6,
  Made = 7,
}

/** What a cell or its formula comes to, in bits 4 to 7. */
const enum Result {
  Number = 0 << 4,
  Text = 1 << 4,
  True = 2 << 4,
  False = 3 << 4,
  Error = 4 << 4,
  Empty = 5 << 4,
  Unknown = 6 << 4,
}

const enum RowFlag {
  Height = 1 << 8,
  Hidden = 1 << 9,
  Always = 1 << 10,
  Collapsed = 1 << 14,
}

/** How many groups a row is in, in the bits between its flags. */
const LEVEL_SHIFT = 11;

const enum Flag {
  Exact = 1 << 8,
  Plain = 1 << 9,
  Sized = 1 << 10,
  Judged = 1 << 11,
  Quoted = 1 << 12,
}

/** The variants of a style that have numbers of their own, in the file's order of bits. */
const PLAIN_VARIANT = 1;
const QUOTED_VARIANT = 2;

const STRIDE = 4;
/** Cells and characters of a chunk; either ends it. */
const CHUNK_CELLS = 4096;
const CHUNK_TEXT = 1 << 17;
/** Compressed bytes are fetched once there are this many. */
const PIECE = 1 << 18;
/** The length of an error as the app shows it, above that of the one stored. */
const SHOWN_SHIFT = 16;

/** A style as the core knows it. */
interface Look {
  /** Its number there. */
  index: number;
  /** Its numbers may be drawn as dates or with a code, which is worked out here. */
  redraws: boolean;
}

const encoder = new TextEncoder();

/** Stands for half a surrogate pair: XML has neither, so the core leaves it out as `escapeXml` does the other. */
const NOT_A_CHARACTER = '\uffff';

/** Text as the core takes it. */
function encode(text: string): Uint8Array {
  // Not in every browser yet, and much quicker than looking for one.
  const { isWellFormed } = text as { isWellFormed?: () => boolean };
  return encoder.encode(isWellFormed?.call(text) ? text : text.replace(/\p{Surrogate}/gu, NOT_A_CHARACTER));
}

export class CoreSheetWriter implements SheetOutput {
  private readonly words = new Uint32Array(CHUNK_CELLS * STRIDE);
  private readonly numbers = new Float64Array(CHUNK_CELLS);
  private texts = '';
  private wordCount = 0;
  private numberCount = 0;
  private row = 0;
  private readonly looks = new Map<CellStyle | null, Look>();
  /** The style of each look, by its number. */
  private readonly styleOf: Array<CellStyle | null> = [];
  private lastStyle: CellStyle | null | undefined;
  private lastLook: Look = { index: 0, redraws: false };
  private readonly formulas = new Map<FormulaCopies, number>();
  private lastCopies: FormulaCopies | null = null;
  private lastFormula = 0;
  private readonly pieces: Uint8Array[] = [];
  private summary: RowsSummary | null = null;

  constructor(
    private readonly core: XlsxSheetWriter,
    private readonly strings: XlsxStringsWriter,
    private readonly defaults: SheetDefaults,
    private readonly styles: StyleTable,
    private readonly widths: ColumnWidths,
    private readonly language: DisplayLanguageId,
  ) {}

  startRow(row: number, { height, hidden, always, outline = {} }: RowLook = {}): void {
    this.row = row;
    this.put(
      Kind.Row |
        (height === undefined ? 0 : RowFlag.Height) |
        (hidden ? RowFlag.Hidden : 0) |
        (always ? RowFlag.Always : 0) |
        ((outline.outlineLevel ?? 0) << LEVEL_SHIFT) |
        (outline.collapsed ? RowFlag.Collapsed : 0),
      row,
    );
    if (height !== undefined) {
      this.number(points(height));
    }
  }

  blank(col: number, style: CellStyle): void {
    this.put(Kind.Blank | (col << 16), this.look(style).index);
  }

  input(col: number, input: string, style: CellStyle | null, exact = false): void {
    this.put(Kind.Input | (exact ? Flag.Exact : 0) | (col << 16), this.look(style).index, input.length);
    this.add(input);
  }

  value(col: number, value: PlainValue, style: CellStyle | null): void {
    const look = this.look(style);
    const flags = look.redraws ? this.fitted(col, value, style) : 0;
    const stored = value.type === 'error' ? storedError(value.code) : '';
    const result = stored === '' ? resultOf(value) : Result.Error;
    this.put(Kind.Value | result | flags | (col << 16), look.index, 0, stored.length);
    this.add(stored);
    if (value.type === 'number') {
      this.number(value.value);
    }
  }

  text(
    col: number,
    text: string,
    style: CellStyle | null,
    { quoted, runs }: { quoted?: boolean; runs?: readonly TextRun[] | null } = {},
  ): void {
    const flags = quoted === undefined ? 0 : Flag.Judged | (quoted ? Flag.Quoted : 0);
    const item = runs ? richItem(runs, style, this.styles.fontOf(this.defaults)) : '';
    this.put(
      (runs ? Kind.Rich : Kind.Text) | flags | (col << 16),
      this.look(style).index,
      text.length,
      item.length,
    );
    this.add(text);
    this.add(item);
  }

  formula(
    col: number,
    formula: StoredFormula,
    result: FormulaValue,
    style: CellStyle | null,
    block?: string,
  ): void {
    const look = this.look(style);
    // A date format or a code may redraw text, which then takes other room than it does as it is.
    if (typeof formula === 'string' || block !== undefined || (look.redraws && result.type === 'string')) {
      const flags = this.fitted(col, result, style);
      const shown = flags === 0 ? this.shown(result, style) : '';
      const made = formulaCell(formulaAt(formula, this.row), result, block);
      this.put(Kind.Made | flags | (col << 16), look.index, shown.length, made.length);
      this.add(shown);
      this.add(made);
      return;
    }
    const flags = look.redraws ? this.fitted(col, result, style) : 0;
    const text = result.type === 'string' ? result.value : '';
    const error = result.type === 'error' ? result.code : '';
    const stored = resultOf(result) === Result.Error ? storedError(error) : '';
    this.put(
      Kind.Formula | resultOf(result) | flags | (col << 16),
      look.index,
      this.formulaIndex(formula),
      stored === '' ? text.length : stored.length | (error.length << SHOWN_SHIFT),
    );
    this.add(stored === '' ? text : stored + error);
    if (result.type === 'number') {
      this.number(result.value);
    }
  }

  picture(col: number, vm: number, style: CellStyle | null, formula?: StoredFormula, block?: string): void {
    const made = pictureCell(vm, formula && formulaAt(formula, this.row), block);
    this.put(Kind.Made | (col << 16), this.look(style).index, 0, made.length);
    this.add(made);
  }

  columnPixels(col: number, paper?: number): number {
    return this.summarize().widths.pixels(col, paper);
  }

  finish(frame: SheetFrame): PackedPart {
    const { core, pieces } = this;
    const summary = this.summarize();
    const head = core.finish(sheetHead(frame, summary), sheetTail(frame, summary));
    pieces.push(core.take());
    return { pieces: [head, ...pieces], size: core.size(), crc: core.crc() >>> 0 };
  }

  // ----- Styles and formulas -----

  private look(style: CellStyle | null): Look {
    if (style === this.lastStyle) {
      return this.lastLook;
    }
    let look = this.looks.get(style);
    if (!look) {
      look = { index: this.styleOf.push(style) - 1, redraws: redraws(style?.numberFormat) };
      this.looks.set(style, look);
      const size = style?.fontSize ?? FONT_SIZE;
      const { along, across } = turnOf(style) ?? { along: 0, across: 0 };
      const wrap = style?.wrap ?? this.defaults.wrap;
      this.core.addLook(
        size,
        ColumnWidths.half(style),
        style?.numberFormat !== undefined,
        wrap,
        along,
        across,
      );
    }
    this.lastStyle = style;
    this.lastLook = look;
    return look;
  }

  private formulaIndex(copies: FormulaCopies): number {
    if (copies === this.lastCopies) {
      return this.lastFormula;
    }
    let index = this.formulas.get(copies);
    if (index === undefined) {
      const { pieces, slotRows } = copies.template;
      index = this.formulas.size;
      this.formulas.set(copies, index);
      // The `=` it starts with is left out of the file.
      const text = pieces.map(escapeXml).join('\0').slice(1);
      this.core.addFormula(copies.row, text, Uint32Array.from(slotRows));
    }
    this.lastCopies = copies;
    this.lastFormula = index;
    return index;
  }

  /** Make the column wide enough for a number here instead of in the core, and say so and how it is drawn. */
  private fitted(col: number, value: FormulaValue, style: CellStyle | null): number {
    if (value.type !== 'number') {
      return 0;
    }
    const shown = this.shown(value, style);
    if (style?.rotation === undefined) {
      this.widths.fitNumber(col, numberUnits(shown, style), style);
    }
    return Flag.Sized | (isPlain(value, style, shown) ? Flag.Plain : 0);
  }

  private shown(value: FormulaValue, style: CellStyle | null): string {
    return formatCellValue(value, style?.numberFormat, this.language);
  }

  // ----- Chunks -----

  private put(word: number, a: number, b = 0, c = 0): void {
    if (this.wordCount === this.words.length || this.texts.length >= CHUNK_TEXT) {
      this.flush();
    }
    const { words, wordCount } = this;
    words[wordCount] = word;
    words[wordCount + 1] = a;
    words[wordCount + 2] = b;
    words[wordCount + 3] = c;
    this.wordCount = wordCount + STRIDE;
  }

  /** A text of the operation just put. */
  private add(text: string): void {
    // Half a surrogate pair at its end would make a pair with the start of the next text.
    const cut = (text.charCodeAt(text.length - 1) & 0xfc00) === 0xd800;
    this.texts += cut ? `${text.slice(0, -1)}${NOT_A_CHARACTER}` : text;
  }

  /** The number of the operation just put. */
  private number(value: number): void {
    this.numbers[this.numberCount] = value;
    this.numberCount += 1;
  }

  private flush(): void {
    const { core, strings, styles, styleOf, defaults: sheet } = this;
    let missing = core.write(
      this.words.subarray(0, this.wordCount),
      this.numbers.subarray(0, this.numberCount),
      encode(this.texts),
      strings,
    );
    while (missing >= 0) {
      const variant = missing % 4;
      const look = (missing - variant) / 4;
      const style = styles.cellIndex({
        style: styleOf[look],
        sheet,
        plainNumber: variant === PLAIN_VARIANT,
        quoted: variant === QUOTED_VARIANT,
      });
      core.setStyle(look, variant, style);
      missing = core.resume(strings);
    }
    this.wordCount = 0;
    this.numberCount = 0;
    this.texts = '';
    if (core.ready() >= PIECE) {
      this.pieces.push(core.take());
    }
  }

  // ----- The whole -----

  /** What the rows came to. No row is written after this. */
  private summarize(): RowsSummary {
    if (this.summary) {
      return this.summary;
    }
    this.flush();
    const { core, widths } = this;
    core.endRows();
    this.fitColumns();
    const [bottom, right] = core.used();
    const [top, left, last, end] = core.quoted();
    this.summary = {
      widths,
      used: bottom === undefined ? null : { bottom, right },
      quoted: top === undefined ? null : { top, left, bottom: last, right: end },
    };
    return this.summary;
  }

  private fitColumns(): void {
    const { core, widths, styleOf } = this;
    const fits = core.fits();
    const extremes = core.extremes();
    const measure = (col: number, value: number, style: CellStyle | null): void => {
      if (!Number.isNaN(value) && style?.numberFormat) {
        widths.fitNumber(col, numberUnits(formatCellNumber(value, style.numberFormat), style), style);
      }
    };
    for (let i = 0; i < fits.length; i += STRIDE) {
      const [col, look, number, text] = fits.subarray(i, i + STRIDE);
      const style = styleOf[look];
      if (number > 0) {
        widths.fitNumber(col, number - 1, style);
      }
      if (text > 0) {
        widths.fitText(col, text - 1, style);
      }
      measure(col, extremes[i / 2], style);
      measure(col, extremes[i / 2 + 1], style);
    }
    const long = core.longNumbers();
    for (let i = 0; i < long.length; i += 2) {
      const at = long[i] * STRIDE;
      measure(fits[at], long[i + 1], styleOf[fits[at + 1]]);
    }
  }
}

function resultOf(value: FormulaValue): Result {
  switch (value.type) {
    case 'number':
      return Result.Number;
    case 'string':
      return Result.Text;
    case 'boolean':
      return value.value ? Result.True : Result.False;
    case 'error':
      return value.code === '#NAME?' ? Result.Unknown : Result.Error;
    case 'empty':
      return Result.Empty;
  }
}

const storedError = (code: string): string => STORED_ERRORS[code] ?? code;
