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
  return (text) => ctx.measureText(text).width + font.spacing * text.length;
}

/** How wide a whole text is in the fonts of its parts. */
export function widthOfText(fonts: Pick<CellMeasurer, 'for'>, text: string, style: CellStyle | null): number {
  const widthOf = (part: string, format: CellStyle | null): number =>
    fonts.for(format)(part) * (isMovedText(format?.script) ? SCRIPT_SIZE : 1);
  const runs = style?.runs ? runsForText(style.runs, text) : null;
  return runs
    ? runs.reduce((sum, { text: part, ...format }) => sum + widthOf(part, { ...style, ...format }), 0)
    : widthOf(text, style);
}
