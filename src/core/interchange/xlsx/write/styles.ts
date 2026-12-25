// SPDX-License-Identifier: MIT
/**
 * The styles part of a workbook being written: every different look once,
 * and the index a cell names it by. Colors, fonts and sizes are written out
 * rather than taken from a theme, so any application shows the same ones.
 */
import type { FillGradient, FillPattern } from '../../../workbook/cell/fill';
import {
  type BORDER_SIDES,
  type BorderDash,
  type BorderLineStyle,
  type BorderSideValue,
  borderSideValue,
  type BorderWidth,
  type CellStyle,
  diagonalValue,
} from '../../../workbook/cell/style';
import type { TextRotation, TextSpread } from '../../../workbook/cell/text-layout';
import type { ConditionalStyle } from '../../../workbook/conditional/rule';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { RUN_KEYS, type RunFormat, type TextRun } from '../../../workbook/rich-text';
import { looksEqual, type TableLook, type TablePart } from '../../../workbook/table/look';
import { numberFormatCode } from '../number-format';
import { PART_TYPES } from '../table-styles';
import { attrs, SPREADSHEET_NS, tag } from '../xml';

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

/** The finer styles, thin and thicker. */
const DASH_NAMES: Readonly<Record<BorderDash, readonly [thin: string, thicker: string]>> = {
  dashDot: ['dashDot', 'mediumDashDot'],
  dashDotDot: ['dashDotDot', 'mediumDashDotDot'],
  slantDashDot: ['slantDashDot', 'slantDashDot'],
  hair: ['hair', 'hair'],
};

const lineName = ({ dash, lineStyle, width }: BorderSideValue): string =>
  dash ? DASH_NAMES[dash][width === 'thin' ? 0 : 1] : LINE_NAMES[lineStyle][width];

const SPREAD_NAMES: Readonly<Record<TextSpread, string>> = {
  across: 'centerContinuous',
  fill: 'fill',
  justify: 'justify',
  distributed: 'distributed',
};

/** The attributes of an `<alignment>` that say how a cell's text is laid out; undefined where it says nothing. */
export const layoutAttrs = ({
  horizontalAlign,
  spread,
  indent,
  rotation,
  shrink,
}: CellStyle): Record<string, string | number | undefined> => ({
  horizontal: spread ? SPREAD_NAMES[spread] : horizontalAlign,
  indent,
  textRotation: rotation === undefined ? undefined : turnOf(rotation),
  shrinkToFit: shrink ? 1 : undefined,
});

const turnOf = (rotation: TextRotation): number =>
  rotation === 'stacked' ? 255 : rotation < 0 ? 90 - rotation : rotation;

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
  private readonly dxfs = new Pool();
  /** The looks of tables, each by its place in the list with its elements. */
  private readonly tables: Array<{ look: TableLook; elements: string }> = [];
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
  differentialIndex(style: ConditionalStyle): number {
    return this.dxfs.add(`<dxf>${this.differential(style)}</dxf>`);
  }

  /** What stands in the differential format for `style`. */
  differential(style: ConditionalStyle): string {
    return differentialFormat(style, this.language, () => this.numberFormat(style));
  }

  /** The name of the table style that looks like `look`. */
  tableStyle(look: TableLook): string {
    let at = this.tables.findIndex((known) => looksEqual(known.look, look));
    if (at < 0) {
      at = this.tables.push({ look, elements: tableElements(look, (dxf) => this.dxfs.add(dxf)) }) - 1;
    }
    return tableStyleName(at + 1);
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
      tag('dxfs', { count: this.dxfs.items.length }, this.dxfs.items.join('')) +
      this.tableStyles() +
      '</styleSheet>'
    );
  }

  private tableStyles(): string {
    const { tables } = this;
    return tables.length === 0
      ? ''
      : tag(
          'tableStyles',
          { count: tables.length },
          tables.map(({ elements }, i) => tableStyleElement(tableStyleName(i + 1), elements)).join(''),
        );
  }

  private cellFormat(style: CellStyle, sheet: SheetDefaults, plainNumber: boolean, quoted: boolean): string {
    const numFmtId = plainNumber ? 0 : this.numberFormat(style);
    const fontId = this.fonts.add(fontElement('font', style, this.fontOf(sheet)));
    const fill = fillElement(style);
    const fillId = fill === null ? 0 : this.fills.add(fill);
    const borderId = this.borders.add(borderElement(style));
    // The app draws text in the middle of its row, and from the top once a row wraps; the format's own default is the bottom.
    const vertical = style.verticalAlign ?? (sheet.wrap ? 'top' : 'middle');
    const { horizontal, indent, textRotation, shrinkToFit } = layoutAttrs(style);
    const alignment = tag('alignment', {
      horizontal,
      vertical: vertical === 'middle' ? 'center' : vertical === 'top' ? 'top' : undefined,
      textRotation,
      wrapText: style.wrap ?? sheet.wrap,
      indent,
      shrinkToFit,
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
        applyProtection: style.unlocked,
      },
      alignment + (style.unlocked ? tag('protection', { locked: 0 }) : ''),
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
  const lines = underlineElement(format) + scriptElement(format.script);
  return tag(
    element,
    {},
    (element === 'rPr' ? tag('rFont', { val: name }) + charset(name) : '') +
      (format.bold ? '<b/>' : '') +
      (format.italic ? '<i/>' : '') +
      (format.strike ? '<strike/>' : '') +
      (element === 'font' ? lines : '') +
      (element === 'rPr' && format.textColor ? tag('color', { rgb: argb(format.textColor) }) : '') +
      tag('sz', { val: format.fontSize ?? base.size }) +
      (element === 'rPr' ? lines : '') +
      (element === 'font'
        ? (format.textColor ? tag('color', { rgb: argb(format.textColor) }) : '') +
          tag('name', { val: name }) +
          charset(name)
        : ''),
  );
}

export const underlineElement = ({ underline, doubleUnderline }: RunFormat): string =>
  underline ? (doubleUnderline ? '<u val="double"/>' : '<u/>') : '';

export const scriptElement = (script: RunFormat['script'] | null): string =>
  script === 'super' || script === 'sub' ? tag('vertAlign', { val: `${script}script` }) : '';

/** The font of one part of a cell's text (`<rPr>`), or '' when it is the cell's. `base`: see {@link BaseFont}. */
export function runProperties(run: TextRun, cell: CellStyle, base: BaseFont): string {
  if (RUN_KEYS.every((key) => run[key] === undefined)) {
    return '';
  }
  const format: RunFormat = {};
  for (const key of RUN_KEYS) {
    Object.assign(format, { [key]: run[key] ?? cell[key] });
  }
  return fontElement('rPr', format, base);
}

/** The fill of a cell, or null when it has none. */
export function fillElement({
  backgroundColor,
  fillPattern,
  patternColor,
  fillGradient,
}: CellStyle): string | null {
  if (fillGradient) {
    return gradientElement(fillGradient);
  }
  if (fillPattern) {
    return patternElement(fillPattern, patternColor ?? '#000000', backgroundColor ?? '#ffffff');
  }
  return backgroundColor === undefined
    ? null
    : '<fill><patternFill patternType="solid">' +
        `<fgColor rgb="${argb(backgroundColor)}"/><bgColor indexed="64"/></patternFill></fill>`;
}

const patternElement = (pattern: FillPattern, front: string, back: string): string =>
  `<fill><patternFill patternType="${pattern}">` +
  `<fgColor rgb="${argb(front)}"/><bgColor rgb="${argb(back)}"/></patternFill></fill>`;

function gradientElement({ angle, center, stops }: FillGradient): string {
  const place = center
    ? { type: 'path', left: center.x, right: center.x, top: center.y, bottom: center.y }
    : { degree: angle };
  const colors = stops.map(({ at, color }) =>
    tag('stop', { position: at }, tag('color', { rgb: argb(color) })),
  );
  return `<fill>${tag('gradientFill', place, colors.join(''))}</fill>`;
}

/** One side of a border; `name` is the format's for it. */
export const borderLine = (name: string, line: BorderSideValue | null): string =>
  line ? tag(name, { style: lineName(line) }, tag('color', { rgb: argb(line.color) })) : `<${name}/>`;

/** Which way the diagonal line goes, as the attributes of a `<border>`. */
export const diagonalAttrs = (style: CellStyle): { diagonalUp?: 1; diagonalDown?: 1 } => {
  const lines = diagonalValue(style)?.lines;
  return {
    ...(lines === 'up' || lines === 'both' ? { diagonalUp: 1 } : {}),
    ...(lines === 'down' || lines === 'both' ? { diagonalDown: 1 } : {}),
  };
};

function borderElement(style: CellStyle): string {
  const side = (name: string, key: (typeof BORDER_SIDES)[number]): string =>
    borderLine(name, borderSideValue(style, key));
  return tag(
    'border',
    diagonalAttrs(style),
    side('left', 'borderLeft') +
      side('right', 'borderRight') +
      side('top', 'borderTop') +
      side('bottom', 'borderBottom') +
      borderLine('diagonal', diagonalValue(style)),
  );
}

/**
 * The look of a conditional format, as what stands in a `<dxf>`; `numberId`
 * gives the number of its number format.
 */
export function differentialFormat(
  style: ConditionalStyle,
  language: DisplayLanguageId,
  numberId: () => number,
): string {
  const { bold, italic, underline, doubleUnderline, strike, textColor, numberFormat } = style;
  /** `false` takes away what the cell has of its own. */
  const flag = (name: string, value: boolean | undefined): string =>
    value === undefined ? '' : tag(name, { val: value ? undefined : 0 });
  const lines = underline === false ? '<u val="none"/>' : underlineElement({ underline, doubleUnderline });
  const font =
    flag('b', bold) +
    flag('i', italic) +
    flag('strike', strike) +
    lines +
    (textColor === undefined ? '' : tag('color', { rgb: argb(textColor) }));
  const isPlain = !style.fillGradient && !style.fillPattern;
  const borders = differentialBorders(style);
  return (
    (font === '' ? '' : `<font>${font}</font>`) +
    (numberFormat === undefined
      ? ''
      : tag('numFmt', { numFmtId: numberId(), formatCode: numberFormatCode(numberFormat, language) })) +
    (isPlain ? differentialFill(style.backgroundColor) : fillElement(style)) +
    (borders === '' ? '' : `<border>${borders}</border>`)
  );
}

/** The sides of a border that a differential format sets. */
const differentialBorders = (style: CellStyle | undefined): string =>
  (
    [
      ['left', 'borderLeft'],
      ['right', 'borderRight'],
      ['top', 'borderTop'],
      ['bottom', 'borderBottom'],
    ] as const
  )
    .map(([name, side]) => differentialLine(name, style, side))
    .join('');

const differentialLine = (
  name: string,
  from: CellStyle | undefined,
  side: (typeof BORDER_SIDES)[number],
): string => {
  const value = borderSideValue(from, side);
  return value ? borderLine(name, value) : '';
};

/** The fill of a differential format. Unlike a cell's, a solid one keeps its color in bgColor. */
function differentialFill(fill: string | undefined): string {
  if (fill === undefined) {
    return '';
  }
  const color = attrs({ rgb: argb(fill) });
  return `<fill><patternFill patternType="solid"><fgColor${color}/><bgColor${color}/></patternFill></fill>`;
}

// ----- Tables -----

/** What the looks of tables are called that the app gives a file. */
export const tableStyleName = (number: number): string => `Table Look ${number}`;

/** A table style from the elements of its parts. */
export const tableStyleElement = (name: string, elements: string): string =>
  tag('tableStyle', { name, pivot: '0', count: elements.split('<tableStyleElement').length - 1 }, elements);

/** The parts of `look` as the elements of a table style; `add` takes a differential format and gives its index. */
export const tableElements = (look: TableLook, add: (dxf: string) => number): string =>
  PART_TYPES.flatMap(([name, type]) => {
    const part = look[name];
    const size = part?.size === undefined || part.size === 1 ? undefined : part.size;
    return part ? [tag('tableStyleElement', { type, size, dxfId: add(partFormat(part)) })] : [];
  }).join('');

/** One part of the look of a table, as a `<dxf>`. */
function partFormat({ style, inside }: TablePart): string {
  const { bold, italic, underline, textColor, backgroundColor } = style;
  const font =
    (bold ? '<b/>' : '') +
    (italic ? '<i/>' : '') +
    (underline ? '<u/>' : '') +
    (textColor === undefined ? '' : tag('color', { rgb: argb(textColor) }));
  const borders =
    differentialBorders(style) +
    differentialLine('vertical', inside, 'borderLeft') +
    differentialLine('horizontal', inside, 'borderTop');
  return (
    '<dxf>' +
    (font === '' ? '' : `<font>${font}</font>`) +
    differentialFill(backgroundColor) +
    (borders === '' ? '' : `<border>${borders}</border>`) +
    '</dxf>'
  );
}
