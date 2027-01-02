// SPDX-License-Identifier: MIT
import { MAX_FORMAT_CODE_LENGTH } from '../../formula/format-code';
import { RUN_KEYS, runsEqual, withoutRunKey, type TextRun } from '../rich-text';
import { readingsEqual, type TextReading } from '../../formula/text-reading';
import { type FillGradient, type FillPattern, gradientsEqual } from './fill';
import type { TextRotation, TextScript, TextSpread } from './text-layout';

/**
 * Visual, cell-level formatting: bold/italic/underline/strikethrough, text color, font and size, cell
 * background, borders, how the text is laid out, and a numeric display format. It never
 * changes what a cell holds, and formulas read the same from it, but for one
 * thing: a date typed as text is a number under a date format (`typedValue`,
 * `number-format.ts`). Absent keys mean "not set" (inherit the
 * sheet's normal appearance); a style with no keys set is never stored (see
 * {@link isEmptyCellStyle}).
 *
 * Colors are `#rrggbb` hex strings (no alpha). A border side is "on" exactly
 * when its color string is present. Its line style ({@link BorderLineStyle})
 * and width ({@link BorderWidth}) are stored separately and only meaningful
 * while the side is on; when absent they default to {@link DEFAULT_BORDER_LINE_STYLE}
 * and {@link DEFAULT_BORDER_WIDTH} (see {@link borderSideValue}), which keeps
 * every border set before this feature existed rendering exactly as before.
 */
export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** The underline is two lines; only with `underline`. */
  doubleUnderline?: boolean;
  strike?: boolean;
  /** The text is raised or lowered, and smaller. */
  script?: TextScript;
  textColor?: string;
  backgroundColor?: string;
  /** A pattern over the background, in `patternColor`. */
  fillPattern?: FillPattern;
  patternColor?: string;
  /** A gradient in place of the background. */
  fillGradient?: FillGradient;
  borderTop?: string;
  borderRight?: string;
  borderBottom?: string;
  borderLeft?: string;
  borderTopStyle?: BorderLineStyle;
  borderRightStyle?: BorderLineStyle;
  borderBottomStyle?: BorderLineStyle;
  borderLeftStyle?: BorderLineStyle;
  borderTopWidth?: BorderWidth;
  borderRightWidth?: BorderWidth;
  borderBottomWidth?: BorderWidth;
  borderLeftWidth?: BorderWidth;
  /** Finer line styles; `border…Style` beside one is the nearest a reader that predates them draws. */
  borderTopDash?: BorderDash;
  borderRightDash?: BorderDash;
  borderBottomDash?: BorderDash;
  borderLeftDash?: BorderDash;
  /** The line through the cell from corner to corner, which `diagonal` places. */
  borderDiagonal?: string;
  borderDiagonalStyle?: BorderLineStyle;
  borderDiagonalWidth?: BorderWidth;
  borderDiagonalDash?: BorderDash;
  /** Rising to the right, falling, or both; only with `borderDiagonal`, and then always there. */
  diagonal?: DiagonalLines;
  numberFormat?: NumberFormat;
  /** The cell's own font family name (`text-font.ts`); absent uses the sheet font. */
  fontFamily?: string;
  /** The cell's own font size in points; absent uses the grid's size. */
  fontSize?: number;
  /** Where the text sits across the cell; absent is the start (left), as before. */
  horizontalAlign?: HorizontalAlign;
  /** Where the text sits up and down a taller row; absent is the middle, as before. */
  verticalAlign?: VerticalAlign;
  /** Text too long for its cell goes on in the next line (or never does); absent does as the sheet says. */
  wrap?: boolean;
  /** Text too long for its cell ends with an ellipsis in it, also beside a blank cell; only with `wrap: false`. */
  ellipsis?: boolean;
  /** Text too long for its cell is drawn smaller. */
  shrink?: boolean;
  /** How many steps the text stands away from its side. */
  indent?: number;
  rotation?: TextRotation;
  /** How the text takes up the width; `horizontalAlign` beside it is the nearest a reader that predates it draws. */
  spread?: TextSpread;
  /**
   * Parts of the cell's text with their own bold/italic/underline/text color/font/size
   * (rich text, see `rich-text.ts`). Applied only while the segments still
   * spell out the cell's input.
   */
  runs?: TextRun[];
  /** How the cell's text is read aloud (`text-reading.ts`): no look, but it goes with the text as `runs` do. */
  reading?: readonly TextReading[];
  /**
   * The cell can be filled in while its worksheet is locked. Not a look, but
   * kept with one, as in `.xlsx` files, so it moves and is copied with the cell.
   */
  unlocked?: boolean;
}

/**
 * How a numeric cell's computed value is displayed: a fixed decimal count,
 * an optional thousands separator, and (for `currency`) a symbol prefix.
 * Purely a display transform of {@link CellStyle} — like every other style
 * property it never changes the cell's underlying value, formula result,
 * sort/filter order, or CSV export (see `knowledge/formats/rsf/index.md`). Applies
 * only to number-typed formula results; text (unless a date or a `code` says
 * otherwise), boolean, blank, and error values render exactly as they do
 * without it.
 */
export type NumberFormatKind = 'number' | 'percent' | 'currency';

export const NUMBER_FORMAT_KINDS: readonly NumberFormatKind[] = ['number', 'percent', 'currency'];

/** Highest decimal-place count the dialog and codec accept (clamped on both ends). */
export const MAX_NUMBER_FORMAT_DECIMALS = 10;

/** Highest currency-symbol length (UTF-16 code units) stored; longer input is truncated. */
export const MAX_CURRENCY_SYMBOL_LENGTH = 4;

/** Longest date format code (UTF-16 code units) a `numberFormat` may carry; the codec refuses longer. */
export const MAX_DATE_FORMAT_LENGTH = 64;

export interface NumberFormat {
  kind: NumberFormatKind;
  /** Fixed decimal places, `0`-`{@link MAX_NUMBER_FORMAT_DECIMALS}`. */
  decimals: number;
  /** Group the integer part with thousands separators (e.g. `1,234`). */
  thousands: boolean;
  /** The prefix shown for `kind: 'currency'` (e.g. `"$"`, `"¥"`); ignored otherwise. */
  currencySymbol?: string;
  /**
   * `kind: 'number'` only: show the value as a date, in `TEXT()`'s date
   * format grammar (`"yyyy/mm/dd"`; see `number-format.ts`). Kept
   * inside the number kind, rather than a `date` kind, so a reader that
   * predates it still opens the file and shows the plain number. A code
   * this release cannot render is kept as written and the cell shows the
   * number, so a later release may add codes without breaking this one.
   */
  dateFormat?: string;
  /**
   * The whole number format code (`"#,##0;[Red]-#,##0"`; see
   * `format-code.ts`), when the fields above say only part of it. It decides
   * what the cell shows; the rest is the nearest format a reader that
   * predates it can draw. As with `dateFormat`, a code this release cannot
   * read is kept as written and the cell shows the rest.
   */
  code?: string;
}

/** Clamp/truncate a `NumberFormat` to the bounds every writer (dialog, codec) must respect. */
export function normalizeNumberFormat(format: NumberFormat): NumberFormat {
  const normalized = normalizeSimpleFormat(format);
  const { code } = format;
  if (typeof code === 'string' && code !== '' && code.length <= MAX_FORMAT_CODE_LENGTH) {
    normalized.code = code;
  }
  return normalized;
}

/** {@link normalizeNumberFormat} without the `code`. */
function normalizeSimpleFormat(format: NumberFormat): NumberFormat {
  const { dateFormat } = format;
  if (
    format.kind === 'number' &&
    typeof dateFormat === 'string' &&
    dateFormat !== '' &&
    dateFormat.length <= MAX_DATE_FORMAT_LENGTH
  ) {
    // A date has no decimals or separators: one spelling, which also shows
    // a reader that predates dates the plain serial number.
    return { kind: 'number', decimals: 0, thousands: false, dateFormat };
  }
  const decimals = Math.max(0, Math.min(MAX_NUMBER_FORMAT_DECIMALS, Math.round(format.decimals)));
  const normalized: NumberFormat = { kind: format.kind, decimals, thousands: !!format.thousands };
  if (format.kind === 'currency') {
    normalized.currencySymbol = (format.currencySymbol ?? '$').slice(0, MAX_CURRENCY_SYMBOL_LENGTH);
  }
  return normalized;
}

/** Structural equality for {@link NumberFormat}, with `undefined` on both sides considered equal. */
export function numberFormatsEqual(a: NumberFormat | undefined, b: NumberFormat | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return (
    a.kind === b.kind &&
    a.decimals === b.decimals &&
    a.thousands === b.thousands &&
    (a.kind !== 'currency' || a.currencySymbol === b.currencySymbol) &&
    a.dateFormat === b.dateFormat &&
    a.code === b.code
  );
}

/** The four border sides, in the fixed order the codec and UI iterate them. */
export const BORDER_SIDES = ['borderTop', 'borderRight', 'borderBottom', 'borderLeft'] as const;
export type BorderSide = (typeof BORDER_SIDES)[number];

/** Color-valued style properties (the border sides plus text/background). */
const COLOR_KEYS = ['textColor', 'backgroundColor', ...BORDER_SIDES] as const;

/** A border side's line style — the native CSS `border-style` keywords this app supports. */
export type BorderLineStyle = 'solid' | 'dashed' | 'dotted' | 'double';
export const BORDER_LINE_STYLES: readonly BorderLineStyle[] = ['solid', 'dashed', 'dotted', 'double'];
export const DEFAULT_BORDER_LINE_STYLE: BorderLineStyle = 'solid';
/** Line-style precedence used to resolve two overlapping borders on a tied width — higher wins. */
const BORDER_LINE_STYLE_PRECEDENCE: Record<BorderLineStyle, number> = {
  solid: 3,
  double: 2,
  dashed: 1,
  dotted: 0,
};

/** Lines finer than the {@link BorderLineStyle}s: patterns of dashes and dots, and hairlines. */
export type BorderDash = 'dashDot' | 'dashDotDot' | 'slantDashDot' | 'hair';
export const BORDER_DASHES: readonly BorderDash[] = ['dashDot', 'dashDotDot', 'slantDashDot', 'hair'];

/** Which corners a diagonal line joins: the left bottom to the right top (`up`), the left top to the right bottom, or both. */
export type DiagonalLines = 'up' | 'down' | 'both';
export const DIAGONAL_LINES: readonly DiagonalLines[] = ['up', 'down', 'both'];

/** A border side's thickness. */
export type BorderWidth = 'thin' | 'medium' | 'thick';
export const BORDER_WIDTHS: readonly BorderWidth[] = ['thin', 'medium', 'thick'];
export const DEFAULT_BORDER_WIDTH: BorderWidth = 'thin';
/** Pixel width painted for each {@link BorderWidth}, also used to compare thickness on merge. */
export const BORDER_WIDTH_PX: Record<BorderWidth, number> = { thin: 1, medium: 2, thick: 3 };

/** The `CellStyle` key holding a side's line style, e.g. `borderTop` → `borderTopStyle`. */
export const BORDER_STYLE_KEY: Record<BorderSide, `${BorderSide}Style`> = {
  borderTop: 'borderTopStyle',
  borderRight: 'borderRightStyle',
  borderBottom: 'borderBottomStyle',
  borderLeft: 'borderLeftStyle',
};
/** The `CellStyle` key holding a side's finer line style, e.g. `borderTop` → `borderTopDash`. */
export const BORDER_DASH_KEY: Record<BorderSide, `${BorderSide}Dash`> = {
  borderTop: 'borderTopDash',
  borderRight: 'borderRightDash',
  borderBottom: 'borderBottomDash',
  borderLeft: 'borderLeftDash',
};
/** The `CellStyle` key holding a side's width, e.g. `borderTop` → `borderTopWidth`. */
export const BORDER_WIDTH_KEY: Record<BorderSide, `${BorderSide}Width`> = {
  borderTop: 'borderTopWidth',
  borderRight: 'borderRightWidth',
  borderBottom: 'borderBottomWidth',
  borderLeft: 'borderLeftWidth',
};

/** A fully resolved border side: the color plus its effective line style and width. */
export interface BorderSideValue {
  color: string;
  lineStyle: BorderLineStyle;
  width: BorderWidth;
  dash?: BorderDash;
}

/**
 * Read one side of `style` as a {@link BorderSideValue}, or `null` when that
 * side has no color (i.e. is "off"). An absent line style/width defaults to
 * {@link DEFAULT_BORDER_LINE_STYLE}/{@link DEFAULT_BORDER_WIDTH} — every
 * border stored before this feature existed reads back identically.
 */
export function borderSideValue(
  style: CellStyle | null | undefined,
  side: BorderSide,
): BorderSideValue | null {
  const color = style?.[side];
  if (color === undefined) {
    return null;
  }
  const dash = style?.[BORDER_DASH_KEY[side]];
  return {
    color,
    lineStyle: style?.[BORDER_STYLE_KEY[side]] ?? DEFAULT_BORDER_LINE_STYLE,
    width: style?.[BORDER_WIDTH_KEY[side]] ?? DEFAULT_BORDER_WIDTH,
    ...(dash ? { dash } : {}),
  };
}

/** The diagonal line of `style` and the corners it joins, or `null` when it has none. */
export function diagonalValue(
  style: CellStyle | null | undefined,
): (BorderSideValue & { lines: DiagonalLines }) | null {
  if (style?.borderDiagonal === undefined) {
    return null;
  }
  const dash = style.borderDiagonalDash;
  return {
    color: style.borderDiagonal,
    lineStyle: style.borderDiagonalStyle ?? DEFAULT_BORDER_LINE_STYLE,
    width: style.borderDiagonalWidth ?? DEFAULT_BORDER_WIDTH,
    ...(dash ? { dash } : {}),
    lines: style.diagonal ?? 'both',
  };
}

/**
 * Resolve which single border should be painted on an edge shared by two
 * adjacent cells, given each cell's own value for that edge (`null` when a
 * cell has no border set on that side). Mirrors CSS `border-collapse`: the
 * wider border wins; on a width tie, line-style precedence (solid > double >
 * dashed > dotted) decides; on a further tie `own` wins, so a shared edge
 * between two identically-styled borders deterministically keeps the
 * top/left cell's value when the caller passes that cell's border as `own`.
 * Returns `null` only when neither side has a border. Render-only: never
 * changes either cell's stored style.
 */
export function resolveSharedBorder(
  own: BorderSideValue | null,
  neighbor: BorderSideValue | null,
): BorderSideValue | null {
  if (!own) {
    return neighbor;
  }
  if (!neighbor) {
    return own;
  }
  if (BORDER_WIDTH_PX[neighbor.width] !== BORDER_WIDTH_PX[own.width]) {
    return BORDER_WIDTH_PX[neighbor.width] > BORDER_WIDTH_PX[own.width] ? neighbor : own;
  }
  if (BORDER_LINE_STYLE_PRECEDENCE[neighbor.lineStyle] > BORDER_LINE_STYLE_PRECEDENCE[own.lineStyle]) {
    return neighbor;
  }
  return own;
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

/** True for a well-formed `#rrggbb` color string. */
export function isHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value);
}

/** Lowercase a valid hex color for canonical storage; null when invalid. */
export function normalizeHexColor(value: string): string | null {
  return isHexColor(value) ? value.toLowerCase() : null;
}

/** Where a cell's text sits across it. */
export type HorizontalAlign = 'left' | 'center' | 'right';
export const HORIZONTAL_ALIGNS: readonly HorizontalAlign[] = ['left', 'center', 'right'];

/** Where a cell's text sits up and down. */
export type VerticalAlign = 'top' | 'middle' | 'bottom';
export const VERTICAL_ALIGNS: readonly VerticalAlign[] = ['top', 'middle', 'bottom'];

/** The properties that are on or absent; `false` is the same as absent. */
const FLAG_KEYS = [
  'bold',
  'italic',
  'underline',
  'doubleUnderline',
  'strike',
  'ellipsis',
  'shrink',
  'unlocked',
] as const;

/** The properties that are one plain value or absent. */
const VALUE_KEYS = [
  ...COLOR_KEYS,
  'script',
  'fillPattern',
  'patternColor',
  ...BORDER_SIDES.flatMap((side) => [BORDER_STYLE_KEY[side], BORDER_WIDTH_KEY[side], BORDER_DASH_KEY[side]]),
  'borderDiagonal',
  'borderDiagonalStyle',
  'borderDiagonalWidth',
  'borderDiagonalDash',
  'diagonal',
  'fontFamily',
  'fontSize',
  'horizontalAlign',
  'verticalAlign',
  'wrap',
  'indent',
  'rotation',
  'spread',
] as const satisfies ReadonlyArray<keyof CellStyle>;

/** True when a style carries no properties (the canonical "no style" form is `null`, not `{}`). */
export function isEmptyCellStyle(style: CellStyle): boolean {
  for (const key in style) {
    const value = style[key as keyof CellStyle];
    // Every property that can be `false` means the same as absent then, but for `wrap`.
    if (value !== undefined && (value !== false || key === 'wrap')) {
      return false;
    }
  }
  return true;
}

/** Structural equality, with `null` and an empty style considered equal. */
export function cellStylesEqual(a: CellStyle | null, b: CellStyle | null): boolean {
  if (a === b) {
    return true;
  }
  const an = a && !isEmptyCellStyle(a) ? a : null;
  const bn = b && !isEmptyCellStyle(b) ? b : null;
  if (an === null || bn === null) {
    return an === bn;
  }
  return (
    FLAG_KEYS.every((key) => !!an[key] === !!bn[key]) &&
    VALUE_KEYS.every((key) => an[key] === bn[key]) &&
    gradientsEqual(an.fillGradient, bn.fillGradient) &&
    numberFormatsEqual(an.numberFormat, bn.numberFormat) &&
    runsEqual(an.runs, bn.runs) &&
    readingsEqual(an.reading, bn.reading)
  );
}

/**
 * A requested change to one or more of a style's properties. `undefined`
 * means "leave as-is"; `null` on a color property means "clear it"; `false`
 * on a boolean property means "turn it off" (booleans have no separate
 * "unset" state — an absent `bold` and `bold: false` are the same style).
 */
export interface CellStylePatch {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  doubleUnderline?: boolean;
  strike?: boolean;
  script?: TextScript | null;
  textColor?: string | null;
  /** A color, or none, also takes away a pattern and a gradient. */
  backgroundColor?: string | null;
  /** Takes the line, its style and the corners it joins as one; `null` removes them. */
  borderDiagonal?: DiagonalPatch | null;
  borderTop?: string | null;
  borderRight?: string | null;
  borderBottom?: string | null;
  borderLeft?: string | null;
  /** Leaves the side's line style untouched unless its color is set (or already set) in the same patch. */
  borderTopStyle?: BorderLineStyle;
  borderRightStyle?: BorderLineStyle;
  borderBottomStyle?: BorderLineStyle;
  borderLeftStyle?: BorderLineStyle;
  /** Only with the side's line style, which without one takes the finer style away. */
  borderTopDash?: BorderDash;
  borderRightDash?: BorderDash;
  borderBottomDash?: BorderDash;
  borderLeftDash?: BorderDash;
  /** Leaves the side's width untouched unless its color is set (or already set) in the same patch. */
  borderTopWidth?: BorderWidth;
  borderRightWidth?: BorderWidth;
  borderBottomWidth?: BorderWidth;
  borderLeftWidth?: BorderWidth;
  /** `null` clears the number format ("General"); an object replaces it whole (never merged). */
  numberFormat?: NumberFormat | null;
  /** `null` goes back to the sheet font. */
  fontFamily?: string | null;
  /** `null` goes back to the grid's size. */
  fontSize?: number | null;
  /** `null` goes back to the start (left). */
  horizontalAlign?: HorizontalAlign | null;
  /** `null` goes back to the middle. */
  verticalAlign?: VerticalAlign | null;
  /** `null` does as the sheet says. */
  wrap?: boolean | null;
  ellipsis?: boolean;
  shrink?: boolean;
  indent?: number | null;
  rotation?: TextRotation | null;
  spread?: TextSpread | null;
  /** `null` removes the rich-text runs; an array replaces them whole. */
  runs?: TextRun[] | null;
  /** The reading ends with the text it was of. */
  reading?: null;
  unlocked?: boolean;
}

/** A diagonal line as a patch gives it. */
export type DiagonalPatch = BorderSideValue & { lines: DiagonalLines };

/** The patch keys whose value is set as-is, or removed by `null`. */
const PLAIN_KEYS = [
  'fontFamily',
  'fontSize',
  'horizontalAlign',
  'verticalAlign',
  'script',
  'wrap',
  'indent',
  'rotation',
  'spread',
] as const;

function applyPlainKeys(next: CellStyle, patch: CellStylePatch): void {
  for (const key of PLAIN_KEYS) {
    const value = patch[key];
    if (value === null) {
      delete next[key];
    } else if (value !== undefined) {
      (next as Record<string, unknown>)[key] = value;
    }
  }
}

/** {@link applyPlainKeys}, and what the new side of the text leaves no sense in. */
function applyLayout(next: CellStyle, patch: CellStylePatch): void {
  if (patch.horizontalAlign !== undefined) {
    delete next.spread;
    if (patch.horizontalAlign === null || patch.horizontalAlign === 'center') {
      delete next.indent; // there is none in the middle, nor without a side
    }
  }
  applyPlainKeys(next, patch);
}

function applyDiagonal(next: CellStyle, line: CellStylePatch['borderDiagonal']): void {
  if (line === undefined) {
    return;
  }
  delete next.borderDiagonal;
  delete next.borderDiagonalStyle;
  delete next.borderDiagonalWidth;
  delete next.borderDiagonalDash;
  delete next.diagonal;
  if (line) {
    next.borderDiagonal = line.color;
    next.diagonal = line.lines;
    if (line.lineStyle !== DEFAULT_BORDER_LINE_STYLE) next.borderDiagonalStyle = line.lineStyle;
    if (line.width !== DEFAULT_BORDER_WIDTH) next.borderDiagonalWidth = line.width;
    if (line.dash) next.borderDiagonalDash = line.dash;
  }
}

/** Apply `patch` to `style` (or to the default empty style), returning the new style
 *  (or `null` when the result has no properties set). Never mutates its input. */
export function applyCellStylePatch(style: CellStyle | null, patch: CellStylePatch): CellStyle | null {
  const next: CellStyle = { ...(style ?? {}) };
  // Setting a text property on the whole cell applies it to all of the
  // cell's text, so no part keeps its own value for it.
  if (next.runs) {
    for (const key of RUN_KEYS) {
      if (patch[key] !== undefined && next.runs) {
        next.runs = withoutRunKey(next.runs, key);
      }
    }
    if (next.runs === undefined) {
      delete next.runs;
    }
  }
  for (const key of FLAG_KEYS) {
    if (patch[key] !== undefined) {
      if (patch[key]) next[key] = true;
      else delete next[key];
    }
  }
  if (!next.underline) {
    delete next.doubleUnderline;
  }
  if (patch.backgroundColor !== undefined) {
    delete next.fillPattern;
    delete next.patternColor;
    delete next.fillGradient;
  }
  for (const key of COLOR_KEYS) {
    const value = patch[key];
    if (value === undefined) {
      continue;
    }
    if (value === null) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  // A cleared border side (color set to null) also drops its line style/width
  // — they are meaningless without a color — while a side left untouched or
  // just turned on picks up whatever style/width the patch supplies.
  for (const side of BORDER_SIDES) {
    const styleKey = BORDER_STYLE_KEY[side];
    const widthKey = BORDER_WIDTH_KEY[side];
    if (patch[side] === null) {
      delete next[styleKey];
      delete next[widthKey];
      delete next[BORDER_DASH_KEY[side]];
      continue;
    }
    if (patch[styleKey] !== undefined) {
      next[styleKey] = patch[styleKey];
      const dashKey = BORDER_DASH_KEY[side];
      if (patch[dashKey]) next[dashKey] = patch[dashKey];
      else delete next[dashKey];
    }
    if (patch[widthKey] !== undefined) {
      next[widthKey] = patch[widthKey];
    }
  }
  if (patch.numberFormat !== undefined) {
    if (patch.numberFormat === null) {
      delete next.numberFormat;
    } else {
      next.numberFormat = normalizeNumberFormat(patch.numberFormat);
    }
  }
  applyDiagonal(next, patch.borderDiagonal);
  applyLayout(next, patch);
  if (next.wrap !== false) {
    delete next.ellipsis; // it is one of the ways to keep text on one line
  }
  if (patch.runs !== undefined) {
    if (patch.runs === null || patch.runs.length === 0) {
      delete next.runs;
    } else {
      next.runs = patch.runs;
    }
  }
  if (patch.reading === null) {
    delete next.reading;
  }
  return isEmptyCellStyle(next) ? null : next;
}

/** `style` without what it says of parts of a text that is another one now, unless `now` says as much. */
export function withoutParts(style: CellStyle | null, now: CellStyle | null): CellStyle | null {
  const ended = (['runs', 'reading'] as const).filter((key) => style?.[key] && !now?.[key]);
  return ended.length === 0
    ? style
    : { ...style, ...Object.fromEntries(ended.map((key) => [key, undefined])) };
}
