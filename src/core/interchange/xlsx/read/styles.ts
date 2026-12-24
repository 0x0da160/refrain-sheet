// SPDX-License-Identifier: MIT
/**
 * The styles part of an `.xlsx` file: each cell format (`cellXfs`) as the
 * app's {@link CellStyle}, and the differential formats conditional
 * formatting uses. What the app has no place for (strikethrough, an indent,
 * rotated text, a pattern fill) is named on the format, so the importer can
 * count the cells it affects.
 */
import {
  type BorderLineStyle,
  type BorderSide,
  type BorderWidth,
  BORDER_STYLE_KEY,
  BORDER_WIDTH_KEY,
  type CellStyle,
  isEmptyCellStyle,
} from '../../../workbook/cell/style';
import type { ConditionalFormatStyle } from '../../../workbook/conditional-format';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import type { RunFormat } from '../../../workbook/rich-text';
import { normalizeFontFamily, normalizeFontSize } from '../../../workbook/text-font';
import { isAutomaticText, type Palette, readPalette, sheetColor } from '../color';
import { builtInFormatCode, type ReadNumberFormat, readNumberFormat } from '../number-format';
import { flagElement } from '../package';
import { boolAttr, child, childrenOf, numAttr, type XmlNode } from '../xml';

/** What a cell format carries that the app cannot show. */
type LostStyle = 'strike' | 'textLayout' | 'fillPattern' | 'diagonalBorder';

export interface CellFormat {
  /**
   * The cell's look, without its number format; null when it has none. Text
   * at the bottom is left out: every cell has it unless it says otherwise,
   * and it only shows in a row taller than its text ({@link bottom}).
   */
  readonly style: CellStyle | null;
  readonly bottom: boolean;
  readonly number: ReadNumberFormat;
  readonly wrap: boolean;
  /** Something a blank cell shows too: a background or a border. */
  readonly visibleBlank: boolean;
  readonly lost: readonly LostStyle[];
}

export interface StyleSheet {
  readonly formats: readonly CellFormat[];
  /** The format of a cell without a style number. */
  readonly plain: CellFormat;
  readonly palette: Palette;
  /** The workbook's default font. */
  readonly defaultFont: { family: string | null; size: number };
  /** Differential formats by index: the colors a matching cell takes, and whether anything else was left out. */
  readonly differential: ReadonlyArray<{ style: ConditionalFormatStyle; exact: boolean }>;
  /** Read a font element (a rich-text run's `rPr`) against the default font. */
  readonly readRun: (props: XmlNode | undefined) => RunFormat;
}

/** Excel's line styles as the app's line style and width. */
export const LINES: Readonly<Record<string, readonly [BorderLineStyle, BorderWidth]>> = {
  hair: ['dotted', 'thin'],
  thin: ['solid', 'thin'],
  medium: ['solid', 'medium'],
  thick: ['solid', 'thick'],
  dashed: ['dashed', 'thin'],
  dotted: ['dotted', 'thin'],
  double: ['double', 'thick'],
  dashDot: ['dashed', 'thin'],
  dashDotDot: ['dashed', 'thin'],
  mediumDashed: ['dashed', 'medium'],
  mediumDashDot: ['dashed', 'medium'],
  mediumDashDotDot: ['dashed', 'medium'],
  slantDashDot: ['dashed', 'medium'],
};

const SIDES: ReadonlyArray<readonly [string, BorderSide]> = [
  ['top', 'borderTop'],
  ['right', 'borderRight'],
  ['bottom', 'borderBottom'],
  ['left', 'borderLeft'],
];

export interface FontInfo {
  format: RunFormat;
  family: string | null;
  size: number | null;
  strike: boolean;
}

/** A size as the app stores it: the nearest half point from 6 to 96. */
function fontSizeOf(node: XmlNode | undefined): number | null {
  const size = numAttr(child(node, 'sz')?.attrs.val);
  return size === null ? null : normalizeFontSize(Math.max(6, Math.min(96, Math.round(size * 2) / 2)));
}

export function readFont(node: XmlNode | undefined, palette: Palette): FontInfo {
  const format: RunFormat = {};
  if (flagElement(child(node, 'b'))) format.bold = true;
  if (flagElement(child(node, 'i'))) format.italic = true;
  const underline = child(node, 'u');
  if (underline && underline.attrs.val !== 'none') format.underline = true;
  const color = child(node, 'color');
  const hex = color && !isAutomaticText(color, palette) ? sheetColor(color, palette) : null;
  if (hex) format.textColor = hex;
  const name = child(node, 'name') ?? child(node, 'rFont');
  return {
    format,
    family: normalizeFontFamily(name?.attrs.val ?? ''),
    size: fontSizeOf(node),
    strike: flagElement(child(node, 'strike')),
  };
}

/** The background of a fill, and whether the app shows all of it. */
function readFill(node: XmlNode | undefined, palette: Palette): { color: string | null; exact: boolean } {
  const pattern = child(node, 'patternFill');
  if (pattern) {
    const type = pattern.attrs.patternType ?? 'none';
    if (type === 'none') {
      return { color: null, exact: true };
    }
    const front = sheetColor(child(pattern, 'fgColor'), palette);
    const back = sheetColor(child(pattern, 'bgColor'), palette);
    return type === 'solid' ? { color: front ?? back, exact: true } : { color: back ?? front, exact: false };
  }
  const stops = childrenOf(child(node, 'gradientFill'), 'stop');
  const first = stops.length > 0 ? sheetColor(child(stops[0], 'color'), palette) : null;
  return { color: first, exact: stops.length === 0 };
}

export function readBorders(
  node: XmlNode | undefined,
  palette: Palette,
  style: CellStyle,
): { diagonal: boolean } {
  for (const [name, side] of SIDES) {
    // `start` and `end` are the names Strict files use for left and right.
    const strict = name === 'left' ? 'start' : name === 'right' ? 'end' : name;
    const line = child(node, name) ?? child(node, strict);
    const look = LINES[line?.attrs.style ?? ''];
    if (!look) {
      continue;
    }
    style[side] = sheetColor(child(line, 'color'), palette) ?? '#000000';
    if (look[0] !== 'solid') style[BORDER_STYLE_KEY[side]] = look[0];
    if (look[1] !== 'thin') style[BORDER_WIDTH_KEY[side]] = look[1];
  }
  const diagonal = child(node, 'diagonal')?.attrs.style;
  return {
    diagonal:
      diagonal !== undefined &&
      diagonal !== 'none' &&
      (boolAttr(node?.attrs.diagonalUp) || boolAttr(node?.attrs.diagonalDown)),
  };
}

function horizontalOf(value: string | undefined): CellStyle['horizontalAlign'] {
  switch (value) {
    case 'left':
    case 'justify':
    case 'fill':
    case 'distributed':
      return 'left';
    case 'center':
    case 'centerContinuous':
      return 'center';
    case 'right':
      return 'right';
    default:
      return undefined;
  }
}

/** Whether an alignment asks for a text layout the app does not have (an indent, rotation, shrinking). */
function layoutLost(align: XmlNode | undefined): boolean {
  if (!align) {
    return false;
  }
  const { horizontal, indent, textRotation, shrinkToFit } = align.attrs;
  return (
    (numAttr(indent) ?? 0) > 0 ||
    (numAttr(textRotation) ?? 0) !== 0 ||
    boolAttr(shrinkToFit) ||
    ['fill', 'distributed', 'centerContinuous'].includes(horizontal ?? '')
  );
}

/** Read the styles part (null when the file has none) and the theme. */
export function readStyles(
  root: XmlNode | null,
  theme: XmlNode | null,
  language: DisplayLanguageId,
): StyleSheet {
  const node = root ?? undefined;
  const palette = readPalette(theme, child(node, 'colors'));
  const fonts = childrenOf(child(node, 'fonts'), 'font').map((f) => readFont(f, palette));
  const fills = childrenOf(child(node, 'fills'), 'fill').map((f) => readFill(f, palette));
  const borders = childrenOf(child(node, 'borders'), 'border');
  const normalStyle = childrenOf(child(node, 'cellStyles'), 'cellStyle').find(
    (c) => c.attrs.builtinId === '0',
  );
  const normalXf = childrenOf(child(node, 'cellStyleXfs'), 'xf')[numAttr(normalStyle?.attrs.xfId) ?? 0];
  const normal = fonts[numAttr(normalXf?.attrs.fontId) ?? 0] ?? fonts[0];
  const defaultFont = { family: normal?.family ?? null, size: normal?.size ?? 11 };
  const codes = new Map<number, string>();
  for (const format of childrenOf(child(node, 'numFmts'), 'numFmt')) {
    const id = numAttr(format.attrs.numFmtId);
    if (id !== null && format.attrs.formatCode !== undefined) {
      codes.set(id, format.attrs.formatCode);
    }
  }
  const numbers = new Map<number, ReadNumberFormat>();
  const numberFor = (id: number): ReadNumberFormat => {
    let read = numbers.get(id);
    if (!read) {
      read = readNumberFormat(codes.get(id) ?? builtInFormatCode(id, language) ?? '', language);
      numbers.set(id, read);
    }
    return read;
  };
  /** What a font sets apart from the workbook's default font. */
  const fontFormat = (font: FontInfo): RunFormat => ({
    ...font.format,
    ...(font.family !== null && font.family !== defaultFont.family ? { fontFamily: font.family } : {}),
    ...(font.size !== null && font.size !== defaultFont.size ? { fontSize: font.size } : {}),
  });

  const readXf = (xf: XmlNode | undefined): CellFormat => {
    const index = (name: string): number => numAttr(xf?.attrs[name]) ?? 0;
    const align = child(xf, 'alignment');
    const font = fonts[index('fontId')];
    const fill = fills[index('fillId')] ?? { color: null, exact: true };
    const lost: LostStyle[] = [];
    const style: CellStyle = font ? { ...fontFormat(font) } : {};
    if (font?.strike) lost.push('strike');
    if (fill.color !== null) style.backgroundColor = fill.color;
    if (!fill.exact) lost.push('fillPattern');
    const { diagonal } = readBorders(borders[index('borderId')], palette, style);
    if (diagonal) lost.push('diagonalBorder');
    const visibleBlank = fill.color !== null || SIDES.some(([, side]) => style[side] !== undefined);
    const horizontal = horizontalOf(align?.attrs.horizontal);
    if (horizontal) style.horizontalAlign = horizontal;
    const vertical = align?.attrs.vertical;
    if (vertical === 'top' || vertical === 'justify') style.verticalAlign = 'top';
    if (vertical === 'center' || vertical === 'distributed') style.verticalAlign = 'middle';
    if (layoutLost(align)) lost.push('textLayout');
    return {
      style: isEmptyCellStyle(style) ? null : style,
      bottom: vertical === undefined || vertical === 'bottom',
      number: numberFor(index('numFmtId')),
      wrap: boolAttr(align?.attrs.wrapText),
      visibleBlank,
      lost,
    };
  };

  const formats = childrenOf(child(node, 'cellXfs'), 'xf').map(readXf);
  return {
    formats,
    plain: formats[0] ?? readXf(undefined),
    palette,
    defaultFont,
    differential: childrenOf(child(node, 'dxfs'), 'dxf').map((dxf) => readDifferential(dxf, palette)),
    readRun: (props) => fontFormat(readFont(props, palette)),
  };
}

function readDifferential(dxf: XmlNode, palette: Palette): { style: ConditionalFormatStyle; exact: boolean } {
  const style: ConditionalFormatStyle = {};
  const font = child(dxf, 'font');
  const color = sheetColor(child(font, 'color'), palette);
  if (color) style.textColor = color;
  // A differential solid fill keeps its color in bgColor, unlike a cell's.
  const pattern = child(child(dxf, 'fill'), 'patternFill');
  const type = pattern?.attrs.patternType;
  const fill =
    type === 'none'
      ? null
      : (sheetColor(child(pattern, 'bgColor'), palette) ?? sheetColor(child(pattern, 'fgColor'), palette));
  if (fill) style.backgroundColor = fill;
  const plainFont = (font?.children ?? []).every((c) => c.name === 'color' || !flagElement(c));
  return { style, exact: plainFont && !child(dxf, 'border') && !child(dxf, 'numFmt') };
}
