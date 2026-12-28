// SPDX-License-Identifier: MIT
/**
 * The rows of one worksheet part, written cell by cell as text and put into
 * the part when the worksheet is finished. The Rust core writes the same a
 * chunk at a time (`sheet-core.ts`); this is for where it cannot run.
 */
import { cellLabel } from '../../../formula';
import { type FormulaValue, literalToValue, numberToText } from '../../../formula/value';
import { formatCellValue } from '../../../workbook/cell/number-format';
import type { CellStyle } from '../../../workbook/cell/style';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import type { TextRun } from '../../../workbook/rich-text';
import type { Area } from '../area';
import { isCanonicalNumber, needsQuoting } from '../cell-input';
import { formulaAt, type StoredFormula } from '../formula-copies';
import { STORED_ERRORS } from './formula';
import { XmlSink } from './package';
import { richItem, type SharedStrings } from './shared-strings';
import {
  ColumnWidths,
  FONT_SIZE,
  lineUnits,
  MAX_ROW_POINTS,
  type PlainValue,
  points,
  ROW_HEIGHT,
  type RowLook,
  type RowsSummary,
  type SheetFrame,
  sheetHead,
  type SheetOutput,
  sheetTail,
  textLines,
  textPoints,
  turnedPoints,
  turnOf,
} from '../sheet/frame';
import { halfWidths } from '../sizes';
import type { SheetDefaults, StyleTable } from './styles';
import { attrs, escapeXml } from '../xml';

export class SheetWriter implements SheetOutput {
  private readonly rows = new XmlSink('');
  private cells: string[] = [];
  private row = 0;
  private look: RowLook = {};
  /** The height the tallest cell of the row needs, in points. */
  private need = ROW_HEIGHT;
  private readonly summary: RowsSummary;

  constructor(
    private readonly defaults: SheetDefaults,
    private readonly strings: SharedStrings,
    private readonly styles: StyleTable,
    private readonly widths: ColumnWidths,
    private readonly language: DisplayLanguageId,
  ) {
    this.summary = { widths, used: null, quoted: null };
  }

  startRow(row: number, look: RowLook = {}): void {
    this.endRow();
    this.row = row;
    this.look = look;
  }

  blank(col: number, style: CellStyle): void {
    this.push(col, this.styles.cellIndex({ style, sheet: this.defaults }), '/>');
  }

  input(col: number, input: string, style: CellStyle | null, exact = false): void {
    const value = literalToValue(input);
    if (value.type === 'string' || (exact && !isCanonicalNumber(input))) {
      this.text(col, input, style);
    } else {
      this.value(col, value, style);
    }
  }

  value(col: number, value: PlainValue, style: CellStyle | null): void {
    const shown = formatCellValue(value, style?.numberFormat, this.language);
    const s = this.styles.cellIndex({
      style,
      sheet: this.defaults,
      plainNumber: isPlain(value, style, shown),
    });
    if (value.type === 'number') {
      this.fitNumber(col, value.value, shown, style);
    }
    this.push(col, s, `${attrs({ t: typeOf(value) })}>${cached(value)}</c>`);
  }

  text(
    col: number,
    text: string,
    style: CellStyle | null,
    { quoted = needsQuoting(text), runs }: { quoted?: boolean; runs?: readonly TextRun[] | null } = {},
  ): void {
    const s = this.styles.cellIndex({ style, sheet: this.defaults, quoted });
    const index = runs
      ? this.strings.richIndex(richItem(runs, style, this.styles.fontOf(this.defaults)))
      : this.strings.plainIndex(text);
    this.fitText(col, text, style);
    if (quoted) {
      this.summary.quoted = joined(this.summary.quoted, this.row, col);
    }
    this.push(col, s, ` t="s"><v>${index}</v></c>`);
  }

  formula(
    col: number,
    formula: StoredFormula,
    result: FormulaValue,
    style: CellStyle | null,
    block?: string,
  ): void {
    const shown = formatCellValue(result, style?.numberFormat, this.language);
    const s = this.styles.cellIndex({
      style,
      sheet: this.defaults,
      plainNumber: isPlain(result, style, shown),
    });
    if (result.type === 'number') {
      this.fitNumber(col, result.value, shown, style);
    } else {
      this.fitText(col, shown, style);
    }
    this.push(col, s, formulaCell(formulaAt(formula, this.row), result, block));
  }

  picture(col: number, vm: number, style: CellStyle | null, formula?: StoredFormula, block?: string): void {
    const s = this.styles.cellIndex({ style, sheet: this.defaults });
    this.push(col, s, pictureCell(vm, formula && formulaAt(formula, this.row), block));
  }

  columnPixels(col: number, paper?: number): number {
    return this.widths.pixels(col, paper);
  }

  finish(frame: SheetFrame): Uint8Array {
    this.endRow();
    const sink = new XmlSink(sheetHead(frame, this.summary));
    sink.pushBytes(this.rows.bytes());
    sink.push(sheetTail(frame, this.summary));
    return sink.bytes();
  }

  /** Write a cell; `rest` is its start tag after the style, and all that follows. */
  private push(col: number, s: number, rest: string): void {
    const { row, summary } = this;
    this.cells.push(`<c r="${cellLabel(row, col)}"${s === 0 ? '' : ` s="${s}"`}${rest}`);
    summary.used = {
      bottom: Math.max(summary.used?.bottom ?? 0, row),
      right: Math.max(summary.used?.right ?? 0, col),
    };
  }

  private endRow(): void {
    const { cells, look } = this;
    const own = look.height !== undefined ? points(look.height) : undefined;
    const tall =
      own === undefined && this.need > ROW_HEIGHT ? Math.min(MAX_ROW_POINTS, this.need) : undefined;
    const said = look.outline?.outlineLevel || look.outline?.collapsed;
    if (cells.length > 0 || own !== undefined || look.hidden || look.always || said) {
      const attributes = attrs({
        r: this.row + 1,
        ht: own ?? tall,
        customHeight: own !== undefined,
        hidden: look.hidden,
        ...look.outline,
      });
      this.rows.push(cells.length > 0 ? `<row${attributes}>${cells.join('')}</row>` : `<row${attributes}/>`);
    }
    this.cells = [];
    this.look = {};
    this.need = ROW_HEIGHT;
  }

  // ----- Sizes -----

  private fitNumber(col: number, value: number, shown: string, style: CellStyle | null): void {
    if (style?.rotation !== undefined) {
      this.grow(1, style); // its length is not across the column
      return;
    }
    this.widths.fitNumber(col, numberUnits(style?.numberFormat ? shown : String(value), style), style);
    this.grow(1, style);
  }

  /** Text that fitted its column in the app, whose font is a little smaller, still fits. */
  private fitText(col: number, text: string, style: CellStyle | null): void {
    const turn = turnOf(style);
    if (turn) {
      this.need = Math.max(this.need, turnedPoints(lineUnits(text), style, turn));
      return;
    }
    const wrap = style?.wrap ?? this.defaults.wrap;
    const room = this.widths.room(col);
    const half = ColumnWidths.half(style);
    let lines = 0;
    for (const line of wrap ? textLines(text) : [text]) {
      const units = lineUnits(line);
      if (units * half <= room) {
        this.widths.fitText(col, units, style);
      }
      lines += wrap ? this.widths.lines(col, units, style) : 1;
    }
    this.grow(lines, style);
  }

  private grow(lines: number, style: CellStyle | null): void {
    if (lines > 1 || (style?.fontSize ?? FONT_SIZE) > 13) {
      this.need = Math.max(this.need, textPoints(lines, style));
    }
  }
}

/**
 * How many digits' room a number needs, shown as `shown`. One that does not
 * fit its column is drawn as `####`, so its column is made wide enough for
 * it. One without a format is rounded to fit instead, down to its whole part.
 */
export function numberUnits(shown: string, style: CellStyle | null): number {
  return halfWidths(style?.numberFormat ? shown : shown.replace(/\..*$/, '').slice(0, 11));
}

/** Whether the cell's date format cannot draw the number, which the app then shows as it is. */
export function isPlain(value: FormulaValue, style: CellStyle | null, shown: string): boolean {
  return (
    value.type === 'number' &&
    style?.numberFormat?.dateFormat !== undefined &&
    style.numberFormat.code === undefined &&
    shown === numberToText(value.value)
  );
}

/**
 * A cell with a formula, from its attributes after the style to its end.
 * `block` is the range an array formula fills, which follows the size of its
 * result unless `fixed`.
 */
export function formulaCell(formula: string, result: FormulaValue, block?: string, fixed = false): string {
  // A function this app does not have may be known to the application that opens the file: leave the result to it.
  const known = result.type !== 'error' || result.code !== '#NAME?';
  const t = known ? typeOf(result) : undefined;
  // `cm` marks the one kind of cell metadata there is: an array that spills (`xl/metadata.xml`).
  return (
    `${attrs({ t, cm: block && !fixed ? 1 : undefined })}><f${block ? attrs({ t: 'array', ref: block }) : ''}>` +
    `${escapeXml(formula)}</f>${known ? cached(result) : ''}</c>`
  );
}

/** A cell that stands for a picture, from its attributes after the style to its end; see {@link formulaCell}. */
export function pictureCell(vm: number, formula?: string, block?: string, fixed = false): string {
  const cell =
    formula === undefined ? ` t="e">${cached(PICTURE)}</c>` : formulaCell(formula, PICTURE, block, fixed);
  return ` vm="${vm}"${cell}`;
}

/** What the cell of a picture holds for applications that do not know of any. */
export const PICTURE: FormulaValue = { type: 'error', code: '#VALUE!' };

function joined(area: Area | null, row: number, col: number): Area {
  return area
    ? {
        top: Math.min(area.top, row),
        left: Math.min(area.left, col),
        bottom: Math.max(area.bottom, row),
        right: Math.max(area.right, col),
      }
    : { top: row, left: col, bottom: row, right: col };
}

/** The `t` of a cell whose `<v>` is {@link cached}; a text is `str`, which only a formula's result is. */
export function typeOf(value: FormulaValue): string | undefined {
  return value.type === 'boolean'
    ? 'b'
    : value.type === 'error'
      ? 'e'
      : value.type === 'number'
        ? undefined
        : 'str';
}

/** A value as the `<v>` of its cell. */
export function cached(value: FormulaValue): string {
  switch (value.type) {
    case 'number':
      return `<v>${value.value}</v>`;
    case 'boolean':
      return value.value ? '<v>1</v>' : '<v>0</v>';
    case 'error':
      return `<v>${STORED_ERRORS[value.code] ?? value.code}</v>`;
    case 'string':
      return `<v>${escapeXml(value.value)}</v>`;
    case 'empty':
      return '<v></v>';
  }
}
