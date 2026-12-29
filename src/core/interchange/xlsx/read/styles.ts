// SPDX-License-Identifier: MIT
/**
 * The styles part of an `.xlsx` file: each cell format (`cellXfs`) as the
 * app's {@link CellStyle}, and the differential formats conditional
 * formatting uses. What the app has no place for (lines of text spread over
 * the height of a cell) is named on the format, so the importer can count
 * the cells it affects.
 */
import {
  type FillGradient,
  type FillPattern,
  isFillPattern,
  MAX_GRADIENT_STOPS,
} from '../../../workbook/cell/fill';
import {
  type BorderDash,
  type BorderLineStyle,
  type BorderSide,
  type BorderWidth,
  BORDER_DASH_KEY,
  BORDER_STYLE_KEY,
  BORDER_WIDTH_KEY,
  type CellStyle,
  isEmptyCellStyle,
} from '../../../workbook/cell/style';
import {
  MAX_INDENT,
  type TextRotation,
  type TextScript,
  type TextSpread,
  SPREAD_SIDE,
} from '../../../workbook/cell/text-layout';
import type { ConditionalStyle } from '../../../workbook/conditional/rule';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import type { RunFormat } from '../../../workbook/rich-text';
import { normalizeFontFamily, normalizeFontSize } from '../../../workbook/text-font';
import { isAutomaticText, type Palette, readPalette, sheetColor } from '../color';
import { builtInFormatCode, type ReadNumberFormat, readNumberFormat } from '../number-format';
import { flagElement } from '../package';
import { canGrow } from '../sheet/text-rows';
import { boolAttr, child, childrenOf, numAttr, type XmlNode } from '../xml';

/** What a cell format carries that the app cannot show. */
type LostStyle = 'textLayout';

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
  /** Its text can need more than a line of the usual height. */
  readonly grows: boolean;
  /** Something a blank cell shows too: a background or a border. */
  readonly visibleBlank: boolean;
  readonly lost: readonly LostStyle[];
}

interface DifferentialFormat {
  style: ConditionalStyle;
  /** Whether that is all of it. */
  exact: boolean;
}

export interface StyleSheet {
  readonly formats: readonly CellFormat[];
  /** The format of a cell without a style number. */
  readonly plain: CellFormat;
  /** How many named cell styles its cells use, beside the one that every cell has. */
  readonly styleNames: number;
  readonly palette: Palette;
  /** The workbook's default font. */
  readonly defaultFont: { family: string | null; size: number };
  /** Differential formats by index: what they make of a cell that a rule matches. */
  readonly differential: readonly DifferentialFormat[];
  /** Read a `<dxf>`. */
  readonly readDifferential: (dxf: XmlNode) => DifferentialFormat;
  /** Read a font element (a rich-text run's `rPr`) against the default font. */
  readonly readRun: (props: XmlNode | undefined) => RunFormat;
}

/** The format's line styles as the app's line style and width, and the finer style where it has one. */
export const LINES: Readonly<Record<string, readonly [BorderLineStyle, BorderWidth, BorderDash?]>> = {
  hair: ['dotted', 'thin', 'hair'],
  thin: ['solid', 'thin'],
  medium: ['solid', 'medium'],
  thick: ['solid', 'thick'],
  dashed: ['dashed', 'thin'],
  dotted: ['dotted', 'thin'],
  double: ['double', 'thick'],
  dashDot: ['dashed', 'thin', 'dashDot'],
  dashDotDot: ['dashed', 'thin', 'dashDotDot'],
  mediumDashed: ['dashed', 'medium'],
  mediumDashDot: ['dashed', 'medium', 'dashDot'],
  mediumDashDotDot: ['dashed', 'medium', 'dashDotDot'],
  slantDashDot: ['dashed', 'medium', 'slantDashDot'],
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
}

const SCRIPTS: Readonly<Record<string, TextScript>> = { superscript: 'super', subscript: 'sub' };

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
  if (underline && underline.attrs.val !== 'none') {
    format.underline = true;
    if (/^double/.test(underline.attrs.val ?? '')) format.doubleUnderline = true;
  }
  if (flagElement(child(node, 'strike'))) format.strike = true;
  const script = SCRIPTS[child(node, 'vertAlign')?.attrs.val ?? ''];
  if (script) format.script = script;
  const color = child(node, 'color');
  const hex = color && !isAutomaticText(color, palette) ? sheetColor(color, palette) : null;
  if (hex) format.textColor = hex;
  const name = child(node, 'name') ?? child(node, 'rFont');
  return {
    format,
    family: normalizeFontFamily(name?.attrs.val ?? ''),
    size: fontSizeOf(node),
  };
}

/** A cell's fill; `backgroundColor` is the nearest single color to a pattern or a gradient. */
interface Fill {
  backgroundColor?: string;
  fillPattern?: FillPattern;
  patternColor?: string;
  fillGradient?: FillGradient;
}

function readFill(node: XmlNode | undefined, palette: Palette): Fill {
  const pattern = child(node, 'patternFill');
  if (!pattern) {
    const fillGradient = readGradient(child(node, 'gradientFill'), palette);
    return fillGradient ? { backgroundColor: fillGradient.stops[0].color, fillGradient } : {};
  }
  const type = pattern.attrs.patternType ?? 'none';
  if (type === 'none') {
    return {};
  }
  const front = sheetColor(child(pattern, 'fgColor'), palette) ?? undefined;
  const back = sheetColor(child(pattern, 'bgColor'), palette) ?? undefined;
  if (!isFillPattern(type)) {
    const backgroundColor = front ?? back;
    return backgroundColor === undefined ? {} : { backgroundColor };
  }
  return { backgroundColor: back ?? '#ffffff', fillPattern: type, patternColor: front ?? '#000000' };
}

function readGradient(node: XmlNode | undefined, palette: Palette): FillGradient | null {
  const share = (value: string | undefined): number => Math.max(0, Math.min(1, numAttr(value) ?? 0));
  const stops = childrenOf(node, 'stop')
    .slice(0, MAX_GRADIENT_STOPS)
    .flatMap((stop) => {
      const color = sheetColor(child(stop, 'color'), palette);
      return color ? [{ at: share(stop.attrs.position), color }] : [];
    });
  if (!node || stops.length === 0) {
    return null;
  }
  if (stops.length === 1) stops.push({ ...stops[0], at: 1 });
  const { type, degree, left, right, top, bottom } = node.attrs;
  if (type !== 'path') {
    return { angle: numAttr(degree) ?? 0, stops };
  }
  // The middle of the rectangle the colors go outward from: a corner, or the center of the cell.
  const middle = (from: string | undefined, to: string | undefined): number => (share(from) + share(to)) / 2;
  return { center: { x: middle(left, right), y: middle(top, bottom) }, stops };
}

export function readBorders(node: XmlNode | undefined, palette: Palette, style: CellStyle): void {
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
    if (look[2]) style[BORDER_DASH_KEY[side]] = look[2];
  }
  readDiagonal(node, palette, style);
}

function readDiagonal(node: XmlNode | undefined, palette: Palette, style: CellStyle): void {
  const line = child(node, 'diagonal');
  const look = LINES[line?.attrs.style ?? ''];
  const up = boolAttr(node?.attrs.diagonalUp);
  const down = boolAttr(node?.attrs.diagonalDown);
  if (!look || (!up && !down)) {
    return;
  }
  style.borderDiagonal = sheetColor(child(line, 'color'), palette) ?? '#000000';
  style.diagonal = up && down ? 'both' : up ? 'up' : 'down';
  if (look[0] !== 'solid') style.borderDiagonalStyle = look[0];
  if (look[1] !== 'thin') style.borderDiagonalWidth = look[1];
  if (look[2]) style.borderDiagonalDash = look[2];
}

/** Each `horizontal` as the side the text is at, and how it takes up the width. */
const HORIZONTAL: Readonly<
  Record<string, readonly [NonNullable<CellStyle['horizontalAlign']>, TextSpread?]>
> = {
  left: ['left'],
  center: ['center'],
  right: ['right'],
  justify: [SPREAD_SIDE.justify, 'justify'],
  fill: [SPREAD_SIDE.fill, 'fill'],
  distributed: [SPREAD_SIDE.distributed, 'distributed'],
  centerContinuous: [SPREAD_SIDE.across, 'across'],
};

/** `textRotation`: up to 90 is counterclockwise, 91 to 180 is 1 to 90 clockwise, 255 is stacked. */
function rotationOf(value: number | null): TextRotation | undefined {
  if (value === 255) {
    return 'stacked';
  }
  const turn = Math.round(value ?? 0);
  return turn > 0 && turn <= 180 ? (turn <= 90 ? turn : 90 - turn) : undefined;
}

/** How the text is laid out, onto `style`; true when the app cannot do all of it. */
function readAlignment(align: XmlNode | undefined, style: CellStyle): boolean {
  if (!align) {
    return false;
  }
  const { horizontal = '', vertical, indent, textRotation, shrinkToFit, wrapText } = align.attrs;
  const [side, spread] = HORIZONTAL[horizontal] ?? [];
  if (side) style.horizontalAlign = side;
  if (spread) style.spread = spread;
  if (vertical === 'top' || vertical === 'justify') style.verticalAlign = 'top';
  if (vertical === 'center' || vertical === 'distributed') style.verticalAlign = 'middle';
  const steps = Math.min(MAX_INDENT, Math.round(numAttr(indent) ?? 0));
  // Applications count an indent from a side only.
  if (steps > 0 && (side !== 'center' || spread === 'distributed')) style.indent = steps;
  const rotation = rotationOf(numAttr(textRotation));
  if (rotation !== undefined) style.rotation = rotation;
  const wraps = boolAttr(wrapText);
  if (wraps) style.wrap = true;
  // Wrapped text needs no shrinking, and is not shrunk.
  if (!wraps && boolAttr(shrinkToFit)) style.shrink = true;
  return wraps && (vertical === 'justify' || vertical === 'distributed');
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
  const named = childrenOf(child(node, 'cellStyles'), 'cellStyle');
  const normalStyle = named.find((c) => c.attrs.builtinId === '0');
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
    const style: CellStyle = { ...(font ? fontFormat(font) : {}), ...fills[index('fillId')] };
    readBorders(borders[index('borderId')], palette, style);
    const visibleBlank =
      style.backgroundColor !== undefined ||
      style.borderDiagonal !== undefined ||
      SIDES.some(([, side]) => style[side] !== undefined);
    const lost: LostStyle[] = readAlignment(align, style) ? ['textLayout'] : [];
    if (!boolAttr(child(xf, 'protection')?.attrs.locked, true)) style.unlocked = true;
    const vertical = align?.attrs.vertical;
    return {
      style: isEmptyCellStyle(style) ? null : style,
      bottom: vertical === undefined || vertical === 'bottom',
      number: numberFor(index('numFmtId')),
      wrap: boolAttr(align?.attrs.wrapText),
      grows: canGrow(style),
      visibleBlank,
      lost,
    };
  };

  const differentialFor = (dxf: XmlNode): DifferentialFormat => readDifferential(dxf, palette, language);

  const xfs = childrenOf(child(node, 'cellXfs'), 'xf');
  const formats = xfs.map(readXf);
  const used = new Set(xfs.map(({ attrs }) => attrs.xfId));
  used.delete(normalStyle?.attrs.xfId ?? '0');
  return {
    formats,
    styleNames: named.filter(({ attrs }) => used.has(attrs.xfId)).length,
    plain: formats[0] ?? readXf(undefined),
    palette,
    defaultFont,
    differential: childrenOf(child(node, 'dxfs'), 'dxf').map(differentialFor),
    readDifferential: differentialFor,
    readRun: (props) => fontFormat(readFont(props, palette)),
  };
}

/** What a flag of a font says, `undefined` where it is not there. */
function flagOf(font: XmlNode | undefined, name: string): boolean | undefined {
  const flag = child(font, name);
  return flag && flagElement(flag);
}

function readDifferential(dxf: XmlNode, palette: Palette, language: DisplayLanguageId): DifferentialFormat {
  const font = child(dxf, 'font');
  const { underline, doubleUnderline } = readFont(font, palette).format;
  const [bold, italic, strike] = ['b', 'i', 'strike'].map((name) => flagOf(font, name));
  const textColor = sheetColor(child(font, 'color'), palette);
  const borders: CellStyle = {};
  const border = child(dxf, 'border');
  readBorders(border && { ...border, attrs: {} }, palette, borders); // a rule draws no diagonal
  const code = child(dxf, 'numFmt')?.attrs.formatCode;
  const number = code === undefined ? null : readNumberFormat(code, language);
  const style: ConditionalStyle = {
    ...(bold === undefined ? {} : { bold }),
    ...(italic === undefined ? {} : { italic }),
    ...(child(font, 'u') ? { underline: underline === true } : {}),
    ...(doubleUnderline ? { doubleUnderline } : {}),
    ...(strike === undefined ? {} : { strike }),
    ...(textColor ? { textColor } : {}),
    ...readDifferentialFill(child(dxf, 'fill'), palette),
    ...(number?.format ? { numberFormat: number.format } : {}),
    ...borders,
  };
  // Applications let a rule change neither the font nor its size, so a file that asks for it gets that nowhere.
  return { style, exact: !number || number.format !== null };
}

/** Unlike a cell's, a solid fill of a differential format keeps its color in bgColor, and need not say it is one. */
function readDifferentialFill(node: XmlNode | undefined, palette: Palette): Fill {
  const pattern = child(node, 'patternFill');
  const type = pattern?.attrs.patternType ?? 'solid';
  if (!pattern || type === 'none' || isFillPattern(type)) {
    return readFill(node, palette);
  }
  const color =
    sheetColor(child(pattern, 'bgColor'), palette) ?? sheetColor(child(pattern, 'fgColor'), palette);
  return color ? { backgroundColor: color } : {};
}
