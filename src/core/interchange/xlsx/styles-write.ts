// SPDX-License-Identifier: MIT
/**
 * The styles part of a workbook being written: every different look once,
 * and the index a cell names it by. Colors, fonts and sizes are written out
 * rather than taken from a theme, so any application shows the same ones.
 */
import {
  type BORDER_SIDES,
  type BorderLineStyle,
  type BorderSideValue,
  borderSideValue,
  type BorderWidth,
  type CellStyle,
} from '../../workbook/cell-style';
import type { ConditionalFormatStyle } from '../../workbook/conditional-format';
import type { DisplayLanguageId } from '../../workbook/display-language';
import type { RunFormat, TextRun } from '../../workbook/rich-text';
import { numberFormatCode } from './number-format';
import { attrs, SPREADSHEET_NS, tag } from './xml';

/** How a worksheet draws a cell that says nothing about it. */
export interface SheetDefaults {
  /** The worksheet's font, when it is not the workbook's. */
  font: string | null;
  /** Long text wraps onto several lines. */
  wrap: boolean;
}

/** The font of cells that do not name one. */
export interface BaseFont {
  name: string;
  size: number;
}

/** What a cell's look depends on besides its own style. */
export interface CellLook {
  style: CellStyle | null;
  sheet: SheetDefaults;
  /** The cell's number format does not apply to what it holds. */
  plainNumber?: boolean;
  /** The cell holds text that would otherwise be read as a number or a formula when edited. */
  quoted?: boolean;
}

/** `FF` and the color: opaque. */
export const argb = (hex: string): string => `FF${hex.slice(1).toUpperCase()}`;

/** A list of elements, each different one once. */
class Pool {
  private readonly index = new Map<string, number>();
  readonly items: string[] = [];

  constructor(...first: string[]) {
    first.forEach((item) => this.add(item));
  }

  add(item: string): number {
    let at = this.index.get(item);
    if (at === undefined) {
      at = this.items.push(item) - 1;
      this.index.set(item, at);
    }
    return at;
  }

  xml(name: string): string {
    return this.items.length === 0 ? '' : tag(name, { count: this.items.length }, this.items.join(''));
  }
}

/** The format ids that mean the same code in every language. */
export const STANDARD_FORMATS: Readonly<Record<string, number>> = {
  General: 0,
  '0': 1,
  '0.00': 2,
  '#,##0': 3,
  '#,##0.00': 4,
  '0%': 9,
  '0.00%': 10,
};
/** The first id a file may give a code of its own. */
export const FIRST_CUSTOM_FORMAT = 164;

export const NO_FILL = '<fill><patternFill patternType="none"/></fill>';
/** Every file has this as its second fill, whether or not it is used. */
export const GRAY_FILL = '<fill><patternFill patternType="gray125"/></fill>';
const NO_BORDER = '<border><left/><right/><top/><bottom/><diagonal/></border>';

const LINE_NAMES: Readonly<Record<BorderLineStyle, Readonly<Record<BorderWidth, string>>>> = {
  solid: { thin: 'thin', medium: 'medium', thick: 'thick' },
  dashed: { thin: 'dashed', medium: 'mediumDashed', thick: 'mediumDashed' },
  dotted: { thin: 'dotted', medium: 'dotted', thick: 'dotted' },
  double: { thin: 'double', medium: 'double', thick: 'double' },
};

/** Fonts whose name says they have Japanese characters are marked so, which Windows picks a font by. */
const JAPANESE_FONT =
  /[\u3040-\u30ff\u4e00-\u9fff\uff00-\uffef]|gothic|mincho|meiryo|hiragino|cjk jp|sans jp|serif jp/i;

export class StyleTable {
  private readonly fonts: Pool;
  private readonly fills = new Pool(NO_FILL, GRAY_FILL);
  private readonly borders = new Pool(NO_BORDER);
  /** The format codes of its own, in id order. */
  private readonly codes = new Pool();
  private readonly cells = new Pool();
  private readonly differential = new Pool();
  /** The index already given to a style object, by how the cell uses it. */
  private readonly known = new Map<SheetDefaults, Map<CellStyle | null, Array<number | undefined>>>();

  constructor(
    /** The workbook's font: what a cell without a font of its own shows. */
    readonly defaultFont: BaseFont,
    private readonly language: DisplayLanguageId,
  ) {
    this.fonts = new Pool(fontElement('font', {}, defaultFont));
    this.cellIndex({ style: null, sheet: { font: null, wrap: false } });
  }

  /** The cell format (`s`) for a cell that looks like `look`. */
  cellIndex({ style, sheet, plainNumber = false, quoted = false }: CellLook): number {
    let bySheet = this.known.get(sheet);
    if (!bySheet) {
      bySheet = new Map();
      this.known.set(sheet, bySheet);
    }
    let variants = bySheet.get(style);
    if (!variants) {
      variants = [];
      bySheet.set(style, variants);
    }
    const variant = (plainNumber ? 1 : 0) + (quoted ? 2 : 0);
    return (variants[variant] ??= this.cells.add(this.cellFormat(style ?? {}, sheet, plainNumber, quoted)));
  }

  /** The differential format (`dxfId`) of a conditional format. */
  differentialIndex(style: ConditionalFormatStyle): number {
    return this.differential.add(differentialFormat(style));
  }

  /** The font of cells that name none on a worksheet. */
  fontOf(sheet: SheetDefaults): BaseFont {
    return { name: sheet.font ?? this.defaultFont.name, size: this.defaultFont.size };
  }

  xml(): string {
    const formats = this.codes.items.map((code, i) =>
      tag('numFmt', { numFmtId: FIRST_CUSTOM_FORMAT + i, formatCode: code }),
    );
    return (
      `<styleSheet xmlns="${SPREADSHEET_NS}">` +
      (formats.length === 0 ? '' : tag('numFmts', { count: formats.length }, formats.join(''))) +
      this.fonts.xml('fonts') +
      this.fills.xml('fills') +
      this.borders.xml('borders') +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      this.cells.xml('cellXfs') +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      tag('dxfs', { count: this.differential.items.length }, this.differential.items.join('')) +
      '</styleSheet>'
    );
  }

  private cellFormat(style: CellStyle, sheet: SheetDefaults, plainNumber: boolean, quoted: boolean): string {
    const numFmtId = plainNumber ? 0 : this.numberFormat(style);
    const fontId = this.fonts.add(fontElement('font', style, this.fontOf(sheet)));
    const fillId =
      style.backgroundColor === undefined ? 0 : this.fills.add(fillElement(style.backgroundColor));
    const borderId = this.borders.add(borderElement(style));
    // The app draws text in the middle of its row, and from the top once a row wraps; the format's own default is the bottom.
    const vertical = style.verticalAlign ?? (sheet.wrap ? 'top' : 'middle');
    const alignment = tag('alignment', {
      horizontal: style.horizontalAlign,
      vertical: vertical === 'middle' ? 'center' : vertical === 'top' ? 'top' : undefined,
      wrapText: sheet.wrap,
    });
    return tag(
      'xf',
      {
        numFmtId,
        fontId,
        fillId,
        borderId,
        xfId: 0,
        quotePrefix: quoted,
        applyNumberFormat: numFmtId !== 0,
        applyFont: fontId !== 0,
        applyFill: fillId !== 0,
        applyBorder: borderId !== 0,
        applyAlignment: true,
      },
      alignment,
    );
  }

  private numberFormat({ numberFormat }: CellStyle): number {
    if (!numberFormat) {
      return 0;
    }
    const code = numberFormatCode(numberFormat, this.language);
    return STANDARD_FORMATS[code] ?? FIRST_CUSTOM_FORMAT + this.codes.add(code);
  }
}

export const charset = (name: string): string => (JAPANESE_FONT.test(name) ? '<charset val="128"/>' : '');

/** A font, `base` where `format` does not say. A part of a text (`rPr`) names its font `rFont`. */
function fontElement(element: 'font' | 'rPr', format: RunFormat, base: BaseFont): string {
  const name = format.fontFamily ?? base.name;
  return tag(
    element,
    {},
    (element === 'rPr' ? tag('rFont', { val: name }) + charset(name) : '') +
      (format.bold ? '<b/>' : '') +
      (format.italic ? '<i/>' : '') +
      (element === 'font' && format.underline ? '<u/>' : '') +
      (element === 'rPr' && format.textColor ? tag('color', { rgb: argb(format.textColor) }) : '') +
      tag('sz', { val: format.fontSize ?? base.size }) +
      (element === 'rPr' && format.underline ? '<u/>' : '') +
      (element === 'font'
        ? (format.textColor ? tag('color', { rgb: argb(format.textColor) }) : '') +
          tag('name', { val: name }) +
          charset(name)
        : ''),
  );
}

/** The font of one part of a cell's text (`<rPr>`), or '' when it is the cell's. `base`: see {@link BaseFont}. */
export function runProperties(run: TextRun, cell: CellStyle, base: BaseFont): string {
  const own = [run.bold, run.italic, run.underline, run.textColor, run.fontFamily, run.fontSize];
  return own.every((value) => value === undefined)
    ? ''
    : fontElement(
        'rPr',
        {
          bold: run.bold ?? cell.bold,
          italic: run.italic ?? cell.italic,
          underline: run.underline ?? cell.underline,
          textColor: run.textColor ?? cell.textColor,
          fontFamily: run.fontFamily ?? cell.fontFamily,
          fontSize: run.fontSize ?? cell.fontSize,
        },
        base,
      );
}

export const fillElement = (color: string): string =>
  '<fill><patternFill patternType="solid">' +
  `<fgColor rgb="${argb(color)}"/><bgColor indexed="64"/></patternFill></fill>`;

/** One side of a border; `name` is the format's for it. */
export const borderLine = (name: string, line: BorderSideValue | null): string =>
  line
    ? tag(name, { style: LINE_NAMES[line.lineStyle][line.width] }, tag('color', { rgb: argb(line.color) }))
    : `<${name}/>`;

function borderElement(style: CellStyle): string {
  const side = (name: string, key: (typeof BORDER_SIDES)[number]): string =>
    borderLine(name, borderSideValue(style, key));
  return (
    '<border>' +
    side('left', 'borderLeft') +
    side('right', 'borderRight') +
    side('top', 'borderTop') +
    side('bottom', 'borderBottom') +
    '<diagonal/></border>'
  );
}

/** The looks of a conditional format, as a `<dxf>`. */
export function differentialFormat({ textColor, backgroundColor }: ConditionalFormatStyle): string {
  const font = textColor === undefined ? '' : `<font>${tag('color', { rgb: argb(textColor) })}</font>`;
  // Unlike a cell's, a differential solid fill keeps its color in bgColor.
  const color = backgroundColor === undefined ? '' : attrs({ rgb: argb(backgroundColor) });
  const fill =
    color === ''
      ? ''
      : `<fill><patternFill patternType="solid"><fgColor${color}/><bgColor${color}/></patternFill></fill>`;
  return `<dxf>${font}${fill}</dxf>`;
}
