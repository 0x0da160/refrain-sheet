// SPDX-License-Identifier: MIT
/**
 * A cell's style object in `.rsf` (the values of a worksheet's `styles`,
 * knowledge/formats/rsf/json-document.md), read and written here rather than
 * in `codec.ts`. Like every key in the codec, a known key with the wrong
 * shape fails the whole file; a key this reader does not know is ignored.
 */
import { MAX_FORMAT_CODE_LENGTH } from '../formula/format-code';
import {
  FILL_PATTERNS,
  type FillGradient,
  type GradientStop,
  MAX_GRADIENT_STOPS,
} from '../workbook/cell/fill';
import {
  BORDER_DASH_KEY,
  BORDER_DASHES,
  BORDER_LINE_STYLES,
  BORDER_SIDES,
  BORDER_STYLE_KEY,
  BORDER_WIDTH_KEY,
  BORDER_WIDTHS,
  DIAGONAL_LINES,
  HORIZONTAL_ALIGNS,
  DEFAULT_BORDER_LINE_STYLE,
  DEFAULT_BORDER_WIDTH,
  MAX_CURRENCY_SYMBOL_LENGTH,
  MAX_DATE_FORMAT_LENGTH,
  MAX_NUMBER_FORMAT_DECIMALS,
  NUMBER_FORMAT_KINDS,
  VERTICAL_ALIGNS,
  normalizeHexColor,
  type CellStyle,
  type NumberFormat,
} from '../workbook/cell/style';
import { isIndent, isTextRotation, TEXT_SCRIPTS, TEXT_SPREADS } from '../workbook/cell/text-layout';
import { MAX_TEXT_RUNS, runsForText, type RunFormat, type TextRun } from '../workbook/rich-text';
import { readingForText, type TextReading } from '../formula/text-reading';
import { MAX_FONT_FAMILY_LENGTH, normalizeFontFamily, normalizeFontSize } from '../workbook/text-font';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: unknown };

/** The font keys a style and a run share, for their JSON object. */
function fontToJson(format: RunFormat, out: { [key: string]: Json }): void {
  if (format.doubleUnderline !== undefined) out.doubleUnderline = format.doubleUnderline;
  if (format.strike !== undefined) out.strike = format.strike;
  if (format.script !== undefined) out.script = format.script;
  if (format.fontFamily !== undefined) out.fontFamily = format.fontFamily;
  if (format.fontSize !== undefined) out.fontSize = format.fontSize;
}

/** A number format's JSON object, of a cell or of what shows cells. */
export function numberFormatToJson(f: NumberFormat): { [key: string]: Json } {
  const format: { [key: string]: Json } = { kind: f.kind, decimals: f.decimals, thousands: f.thousands };
  if (f.kind === 'currency' && f.currencySymbol !== undefined) {
    format.currencySymbol = f.currencySymbol;
  }
  if (f.kind === 'number' && f.dateFormat !== undefined) {
    format.dateFormat = f.dateFormat;
  }
  if (f.code !== undefined) {
    format.code = f.code;
  }
  return format;
}

/** The number format {@link numberFormatToJson} wrote; fails on any other value. */
export const numberFormatFromJson = (value: unknown, fail: Fail): NumberFormat =>
  new Reader(fail).numberFormat(value);

/**
 * A style's JSON object. `input` is the cell's text: rich-text runs and a
 * reading are written only while they still spell it out (stale ones are
 * dropped here, never saved).
 */
export function styleToJson(style: CellStyle, input: string): { [key: string]: Json } {
  const out: { [key: string]: Json } = {};
  if (style.bold) out.bold = true;
  if (style.italic) out.italic = true;
  if (style.underline) out.underline = true;
  if (style.textColor) out.textColor = style.textColor;
  if (style.backgroundColor) out.backgroundColor = style.backgroundColor;
  fillToJson(style, out);
  for (const side of BORDER_SIDES) {
    const color = style[side];
    if (!color) {
      continue;
    }
    out[side] = color;
    const lineStyle = style[BORDER_STYLE_KEY[side]];
    const width = style[BORDER_WIDTH_KEY[side]];
    // The defaults (solid, thin) are left out, so a style has one spelling.
    if (lineStyle && lineStyle !== DEFAULT_BORDER_LINE_STYLE) out[BORDER_STYLE_KEY[side]] = lineStyle;
    if (width && width !== DEFAULT_BORDER_WIDTH) out[BORDER_WIDTH_KEY[side]] = width;
    const dash = style[BORDER_DASH_KEY[side]];
    if (dash) out[BORDER_DASH_KEY[side]] = dash;
  }
  diagonalToJson(style, out);
  if (style.numberFormat) {
    out.numberFormat = numberFormatToJson(style.numberFormat);
  }
  fontToJson(style, out);
  if (style.horizontalAlign) out.horizontalAlign = style.horizontalAlign;
  if (style.verticalAlign) out.verticalAlign = style.verticalAlign;
  if (style.wrap !== undefined) out.wrap = style.wrap;
  if (style.ellipsis) out.ellipsis = true;
  if (style.shrink) out.shrink = true;
  if (style.indent !== undefined) out.indent = style.indent;
  if (style.rotation !== undefined) out.rotation = style.rotation;
  if (style.spread !== undefined) out.spread = style.spread;
  if (style.unlocked) out.unlocked = true;
  const runs = runsForText(style.runs, input);
  if (runs) {
    out.runs = runsToJson(runs);
  }
  const parts = readingForText(style.reading, input);
  if (parts) {
    out.reading = parts.map(({ text, reading }): Json =>
      reading === undefined ? { text } : { text, reading },
    );
  }
  return out;
}

/** The parts of a text, of a cell or of a shape, with what is different about each. */
export const runsToJson = (runs: readonly TextRun[]): Json[] =>
  runs.map((run) => {
    const json: { [key: string]: Json } = { text: run.text };
    if (run.bold !== undefined) json.bold = run.bold;
    if (run.italic !== undefined) json.italic = run.italic;
    if (run.underline !== undefined) json.underline = run.underline;
    if (run.textColor !== undefined) json.textColor = run.textColor;
    fontToJson(run, json);
    return json;
  });

/** The parts {@link runsToJson} wrote, at most `maxText` characters; fails on any other value. */
export const runsFromJson = (value: unknown, maxText: number, fail: Fail): TextRun[] =>
  new Reader(fail).runs(value, maxText);

function fillToJson(style: CellStyle, out: { [key: string]: Json }): void {
  if (style.fillPattern) out.fillPattern = style.fillPattern;
  if (style.patternColor) out.patternColor = style.patternColor;
  if (style.fillGradient) out.fillGradient = gradientToJson(style.fillGradient);
}

/** A gradient's JSON object, of a cell or of a shape. */
export const gradientToJson = ({ angle, center, stops }: FillGradient): { [key: string]: Json } => ({
  ...(center ? { center: { x: center.x, y: center.y } } : { angle: angle ?? 0 }),
  stops: stops.map(({ at, color }) => ({ at, color })),
});

/** The gradient {@link gradientToJson} wrote; fails on any other value. */
export const gradientFromJson = (value: unknown, fail: Fail): FillGradient =>
  new Reader(fail).gradient(value);

function diagonalToJson(style: CellStyle, out: { [key: string]: Json }): void {
  if (!style.borderDiagonal) {
    return;
  }
  out.borderDiagonal = style.borderDiagonal;
  out.diagonal = style.diagonal ?? 'both';
  const { borderDiagonalStyle: line, borderDiagonalWidth: width, borderDiagonalDash: dash } = style;
  if (line && line !== DEFAULT_BORDER_LINE_STYLE) out.borderDiagonalStyle = line;
  if (width && width !== DEFAULT_BORDER_WIDTH) out.borderDiagonalWidth = width;
  if (dash) out.borderDiagonalDash = dash;
}

/** Reads one style's JSON object. `maxText` bounds the runs' total text length. */
export function styleFromJson(value: unknown, maxText: number, fail: Fail): CellStyle {
  const read = new Reader(fail);
  if (!read.isObject(value)) {
    return fail();
  }
  const style: CellStyle = {};
  if (read.boolean(value, 'bold')) style.bold = true;
  if (read.boolean(value, 'italic')) style.italic = true;
  if (read.boolean(value, 'underline')) style.underline = true;
  const text = read.color(value, 'textColor');
  if (text) style.textColor = text;
  const background = read.color(value, 'backgroundColor');
  if (background) style.backgroundColor = background;
  read.fill(value, style);
  for (const side of BORDER_SIDES) {
    const sideColor = read.color(value, side);
    if (!sideColor) {
      continue;
    }
    style[side] = sideColor;
    const lineStyle = value[BORDER_STYLE_KEY[side]];
    if (lineStyle !== undefined) {
      style[BORDER_STYLE_KEY[side]] = read.oneOf(lineStyle, BORDER_LINE_STYLES);
    }
    const width = value[BORDER_WIDTH_KEY[side]];
    if (width !== undefined) {
      style[BORDER_WIDTH_KEY[side]] = read.oneOf(width, BORDER_WIDTHS);
    }
    const dash = value[BORDER_DASH_KEY[side]];
    if (dash !== undefined) {
      style[BORDER_DASH_KEY[side]] = read.oneOf(dash, BORDER_DASHES);
    }
  }
  read.diagonal(value, style);
  if (value.numberFormat !== undefined) {
    style.numberFormat = read.numberFormat(value.numberFormat);
  }
  read.font(value, style);
  if (value.horizontalAlign !== undefined) {
    style.horizontalAlign = read.oneOf(value.horizontalAlign, HORIZONTAL_ALIGNS);
  }
  if (value.verticalAlign !== undefined) {
    style.verticalAlign = read.oneOf(value.verticalAlign, VERTICAL_ALIGNS);
  }
  read.layout(value, style);
  if (value.runs !== undefined) {
    style.runs = read.runs(value.runs, maxText);
  }
  if (value.reading !== undefined) {
    style.reading = read.reading(value.reading, maxText);
  }
  return style;
}

/** The strict readers a style is built from, each failing through `fail`. */
class Reader {
  constructor(private readonly fail: Fail) {}

  isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  string(obj: JsonObject, key: string, max = 255): string | undefined {
    const value = obj[key];
    if (value === undefined) {
      return undefined;
    }
    return typeof value === 'string' && value.length <= max ? value : this.fail();
  }

  boolean(obj: JsonObject, key: string): boolean | undefined {
    const value = obj[key];
    if (value === undefined) {
      return undefined;
    }
    return typeof value === 'boolean' ? value : this.fail();
  }

  oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
    return typeof value === 'string' && (allowed as readonly string[]).includes(value)
      ? (value as T)
      : this.fail();
  }

  color(obj: JsonObject, key: string): string | undefined {
    const raw = this.string(obj, key);
    return raw === undefined ? undefined : (normalizeHexColor(raw) ?? this.fail());
  }

  numberFormat(value: unknown): NumberFormat {
    if (!this.isObject(value)) {
      return this.fail();
    }
    const kind = this.oneOf(value.kind, NUMBER_FORMAT_KINDS);
    const decimals = value.decimals;
    if (
      typeof decimals !== 'number' ||
      !Number.isInteger(decimals) ||
      decimals < 0 ||
      decimals > MAX_NUMBER_FORMAT_DECIMALS
    ) {
      return this.fail();
    }
    const numberFormat: NumberFormat = {
      kind,
      decimals,
      thousands: this.boolean(value, 'thousands') ?? false,
    };
    // The whole code, kept as written like the date code below.
    const code = this.string(value, 'code', MAX_FORMAT_CODE_LENGTH);
    if (code === '') {
      return this.fail();
    }
    const whole = code === undefined ? {} : { code };
    if (kind === 'currency') {
      const symbol = this.string(value, 'currencySymbol', 64);
      numberFormat.currencySymbol = (symbol ?? '$').slice(0, MAX_CURRENCY_SYMBOL_LENGTH);
    }
    // A date code, `number` kind only. It is kept as written even when this
    // release cannot draw it (the cell then shows the number), so a later
    // release may add codes without this one refusing the file.
    const dateFormat = this.string(value, 'dateFormat', MAX_DATE_FORMAT_LENGTH);
    if (dateFormat !== undefined) {
      if (kind !== 'number' || dateFormat === '') {
        return this.fail();
      }
      return { kind, decimals: 0, thousands: false, dateFormat, ...whole };
    }
    return { ...numberFormat, ...whole };
  }

  fill(obj: JsonObject, style: CellStyle): void {
    if (obj.fillPattern !== undefined) {
      style.fillPattern = this.oneOf(obj.fillPattern, FILL_PATTERNS);
    }
    const color = this.color(obj, 'patternColor');
    if (color) style.patternColor = color;
    if (obj.fillGradient !== undefined) {
      style.fillGradient = this.gradient(obj.fillGradient);
    }
  }

  gradient(value: unknown): FillGradient {
    if (!this.isObject(value) || !Array.isArray(value.stops)) {
      return this.fail();
    }
    if (value.stops.length > MAX_GRADIENT_STOPS) {
      return this.fail('too-large');
    }
    const stops = value.stops.map((stop: unknown): GradientStop => {
      const color = this.isObject(stop) ? this.color(stop, 'color') : undefined;
      return this.isObject(stop) && color ? { at: this.share(stop.at), color } : this.fail();
    });
    if (stops.length < 2) {
      return this.fail();
    }
    const { center, angle } = value;
    if (center !== undefined) {
      return this.isObject(center)
        ? { center: { x: this.share(center.x), y: this.share(center.y) }, stops }
        : this.fail();
    }
    return typeof angle === 'number' && Number.isFinite(angle) ? { angle, stops } : this.fail();
  }

  /** A number from 0 to 1. */
  private share(value: unknown): number {
    return typeof value === 'number' && value >= 0 && value <= 1 ? value : this.fail();
  }

  diagonal(obj: JsonObject, style: CellStyle): void {
    const color = this.color(obj, 'borderDiagonal');
    if (!color) {
      return;
    }
    style.borderDiagonal = color;
    style.diagonal = obj.diagonal === undefined ? 'both' : this.oneOf(obj.diagonal, DIAGONAL_LINES);
    const { borderDiagonalStyle: line, borderDiagonalWidth: width, borderDiagonalDash: dash } = obj;
    if (line !== undefined) style.borderDiagonalStyle = this.oneOf(line, BORDER_LINE_STYLES);
    if (width !== undefined) style.borderDiagonalWidth = this.oneOf(width, BORDER_WIDTHS);
    if (dash !== undefined) style.borderDiagonalDash = this.oneOf(dash, BORDER_DASHES);
  }

  /** How the text is laid out, beside its alignment. */
  layout(obj: JsonObject, style: CellStyle): void {
    const wrap = this.boolean(obj, 'wrap');
    if (wrap !== undefined) style.wrap = wrap;
    if (this.boolean(obj, 'ellipsis') && wrap === false) style.ellipsis = true;
    if (this.boolean(obj, 'shrink')) style.shrink = true;
    const { indent, rotation, spread } = obj;
    if (indent !== undefined) style.indent = isIndent(indent) ? indent : this.fail();
    if (rotation !== undefined) style.rotation = isTextRotation(rotation) ? rotation : this.fail();
    if (spread !== undefined) style.spread = this.oneOf(spread, TEXT_SPREADS);
    if (this.boolean(obj, 'unlocked')) style.unlocked = true;
  }

  /** The font keys a style and a run share, onto `out`. */
  font(obj: JsonObject, out: RunFormat): void {
    const double = this.boolean(obj, 'doubleUnderline');
    if (double !== undefined) out.doubleUnderline = double;
    const strike = this.boolean(obj, 'strike');
    if (strike !== undefined) out.strike = strike;
    if (obj.script !== undefined) out.script = this.oneOf(obj.script, TEXT_SCRIPTS);
    const family = this.string(obj, 'fontFamily', MAX_FONT_FAMILY_LENGTH);
    if (family !== undefined) {
      out.fontFamily = normalizeFontFamily(family) ?? this.fail();
    }
    const size = obj.fontSize;
    if (size !== undefined) {
      out.fontSize = (typeof size === 'number' ? normalizeFontSize(size) : null) ?? this.fail();
    }
  }

  /** A style's rich-text runs: `[{ "text", "bold"?, …, "fontFamily"?, "fontSize"? }]`. */
  /** The parts of a text, which together have at most `maxText` characters. */
  private parts<T>(value: unknown, maxText: number, read: (raw: JsonObject, text: string) => T): T[] {
    if (!Array.isArray(value)) {
      return this.fail();
    }
    if (value.length > MAX_TEXT_RUNS) {
      return this.fail('too-large');
    }
    let length = 0;
    return value.map((raw: unknown) => {
      if (!this.isObject(raw) || typeof raw.text !== 'string') {
        return this.fail();
      }
      length += raw.text.length;
      if (length > maxText) {
        return this.fail('too-large');
      }
      return read(raw, raw.text);
    });
  }

  reading(value: unknown, maxText: number): TextReading[] {
    let length = 0;
    return this.parts(value, maxText, ({ reading }, text) => {
      if (reading === undefined) {
        return { text };
      }
      if (typeof reading !== 'string') {
        return this.fail();
      }
      length += reading.length;
      return length > maxText ? this.fail('too-large') : { text, reading };
    });
  }

  runs(value: unknown, maxText: number): TextRun[] {
    return this.parts(value, maxText, (raw, text) => {
      const run: TextRun = { text };
      const bold = this.boolean(raw, 'bold');
      if (bold !== undefined) run.bold = bold;
      const italic = this.boolean(raw, 'italic');
      if (italic !== undefined) run.italic = italic;
      const underline = this.boolean(raw, 'underline');
      if (underline !== undefined) run.underline = underline;
      const color = this.color(raw, 'textColor');
      if (color !== undefined) run.textColor = color;
      this.font(raw, run);
      return run;
    });
  }
}
