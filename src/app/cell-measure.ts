// SPDX-License-Identifier: MIT
/**
 * How wide text is in the font of a cell: that of the sheet, or its own
 * family, size, weight and slant. Measured with a 2D canvas, so nothing has
 * to be on the page.
 */
import type { CellStyle } from '../core/workbook/cell/style';
import type { WrapMeasure } from '../core/text-wrap';
import { isMovedText, SCRIPT_SIZE } from '../core/workbook/cell/text-layout';
import { runsForText } from '../core/workbook/rich-text';
import { fontFamilyCss, pointsToPx } from './cell-fonts';

/** The font of the sheet, as CSS has it. */
export interface SheetFont {
  family: string;
  /** px. */
  size: number;
  weight: string;
  style: string;
  /** px added after each character. */
  spacing: number;
}

export const sheetFontOf = (cs: CSSStyleDeclaration): SheetFont => ({
  family: cs.fontFamily,
  size: Number.parseFloat(cs.fontSize) || 0,
  weight: cs.fontWeight,
  style: cs.fontStyle,
  spacing: Math.max(0, Number.parseFloat(cs.letterSpacing) || 0),
});

/** A font as a canvas takes it. */
export const canvasFont = ({ style, weight, size, family }: SheetFont): string =>
  `${style} ${weight} ${size}px ${family}`;

/** The most fonts kept ready to measure with. */
const MAX_FONTS = 200;

export class CellMeasurer {
  private readonly fonts = new Map<string, WrapMeasure>();

  private constructor(
    private readonly font: SheetFont,
    /** How much larger than its own size the sheet draws a font. */
    private readonly zoom: number,
    private readonly create: () => CanvasRenderingContext2D | null,
    /** What measures text in the font of the sheet. */
    readonly measure: WrapMeasure,
  ) {}

  /** Null where there is no 2D canvas (jsdom). */
  static of(font: SheetFont, zoom = 1): CellMeasurer | null {
    if (typeof CanvasRenderingContext2D === 'undefined') {
      return null;
    }
    const create = (): CanvasRenderingContext2D | null => document.createElement('canvas').getContext('2d');
    const measure = measureWith(create(), font);
    return measure && new CellMeasurer(font, zoom, create, measure);
  }

  /** What measures text in the font of a cell. */
  for(style: CellStyle | null | undefined): WrapMeasure {
    const { bold, italic, fontFamily, fontSize } = style ?? {};
    if (!bold && !italic && !fontFamily && !fontSize) {
      return this.measure;
    }
    const key = `${bold ? 'b' : ''}${italic ? 'i' : ''}|${fontSize ?? ''}|${fontFamily ?? ''}`;
    let measure = this.fonts.get(key);
    if (!measure) {
      if (this.fonts.size >= MAX_FONTS) this.fonts.clear();
      measure = measureWith(this.create(), this.fontOf(style)) ?? this.measure;
      this.fonts.set(key, measure);
    }
    return measure;
  }

  /** The font of a cell. */
  fontOf(style: CellStyle | null | undefined): SheetFont {
    const { bold, italic, fontFamily } = style ?? {};
    return {
      family: fontFamily ? fontFamilyCss(fontFamily, this.font.family) : this.font.family,
      size: this.size(style),
      weight: bold ? 'bold' : this.font.weight,
      style: italic ? 'italic' : this.font.style,
      spacing: this.font.spacing,
    };
  }

  /** The size of the font of a cell, in px as drawn. */
  size(style: CellStyle | null | undefined): number {
    return style?.fontSize ? pointsToPx(style.fontSize) * this.zoom : this.font.size;
  }
}

function measureWith(ctx: CanvasRenderingContext2D | null, font: SheetFont): WrapMeasure | null {
  if (!ctx || typeof ctx.measureText !== 'function') {
    return null;
  }
  ctx.font = canvasFont(font);
  const measure = (text: string): number => ctx.measureText(text).width + font.spacing * text.length;
  const widest = widestBy(measure, font);
  return Object.assign(measure, {
    surelyFits: (text: string, width: number) => widest(text, width) <= width,
    widest: (text: string) => widest(text),
  });
}

/** What the width of a text can be above the widths of its characters, where two stand further apart than usual. */
const KERNING = 1.03;

/**
 * How wide text can be by the widths of its characters, counted until it is
 * more than `enough`. It is asked for every cell of a document, and measuring
 * takes many times as long. Infinity for text that is not all ASCII and
 * full-width characters, or has line breaks.
 */
function widestBy(measure: WrapMeasure, { size }: SheetFont): (text: string, enough?: number) => number {
  let widths: Float64Array | null = null;
  let full = 0;
  return (text, enough = Infinity) => {
    if (!widths) {
      const one = (ch: string): number => (ch < ' ' || ch === '\x7f' ? Infinity : measure(ch) * KERNING);
      widths = Float64Array.from({ length: 128 }, (_, code) => one(String.fromCharCode(code)));
      full = Math.max(size * KERNING, one('漢'), one('あ'), one('한'));
    }
    let sum = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      sum += code < 128 ? widths[code] : isFullWidth(code) ? full : Infinity;
      if (sum > enough) {
        return sum;
      }
    }
    return sum;
  };
}

/** Whether a character is of Chinese, Japanese or Korean text, all of which are as wide as they are tall, or less. */
const isFullWidth = (code: number): boolean =>
  (code >= 0x3000 && code <= 0x3002) ||
  (code >= 0x3041 && code <= 0x30ff) ||
  (code >= 0x3400 && code <= 0x9fff) ||
  (code >= 0xac00 && code <= 0xd7a3) ||
  (code >= 0xff01 && code <= 0xff9f);

/** How wide a whole text is in the fonts of its parts. */
export function widthOfText(fonts: Pick<CellMeasurer, 'for'>, text: string, style: CellStyle | null): number {
  const widthOf = (part: string, format: CellStyle | null): number =>
    fonts.for(format)(part) * (isMovedText(format?.script) ? SCRIPT_SIZE : 1);
  const runs = style?.runs ? runsForText(style.runs, text) : null;
  return runs
    ? runs.reduce((sum, { text: part, ...format }) => sum + widthOf(part, { ...style, ...format }), 0)
    : widthOf(text, style);
}
