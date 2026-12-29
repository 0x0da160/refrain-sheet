// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Saying of a text that it fits without measuring it: never of one that does not. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CellMeasurer } from '../../src/app/cell-measure';
import { countVisualLines } from '../../src/core/text-wrap';

/** Narrow, usual and wide letters, and the space between some of them, as a font has. */
const letter = (ch: string): number =>
  'il.,'.includes(ch) ? 3 : 'WM@'.includes(ch) ? 11 : ch > '\x7f' ? 13 : 7;
const between = (pair: string): number => (pair === 'AV' || pair === 'To' ? -1 : pair === 'rn' ? 0.1 : 0);
const widthOf = (text: string): number =>
  [...text].reduce((sum, ch, i) => sum + letter(ch) + between(text.slice(i - 1, i + 1)), 0);

const measureText = vi.fn((text: string) => ({ width: widthOf(text) }));

beforeEach(() => {
  vi.stubGlobal('CanvasRenderingContext2D', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const FONT = { family: 'Arial', size: 13, weight: '400', style: 'normal', spacing: 0 };
const measurer = (spacing = 0): CellMeasurer => CellMeasurer.of({ ...FONT, spacing })!;

describe('surelyFits', () => {
  const WORDS = [
    'To',
    'AVAIL',
    'corner',
    'WMW',
    'ill',
    '2026-12-25',
    '表計算',
    'カード',
    '한글',
    ' ',
    '...',
    '𠮷',
    'é',
    '❤️',
  ];

  it.each([0, 1.5])('is never true for a text that is wider (spacing %s)', (spacing) => {
    const measure = measurer(spacing).measure;
    let said = 0;
    for (let i = 0; i < 3000; i++) {
      const text = Array.from(
        { length: 1 + (i % 6) },
        (_, n) => WORDS[(i * 7 + n * (3 + (i % 5))) % 14],
      ).join('');
      const width = (i * 37) % 200;
      expect(measure(text), text).toBeLessThanOrEqual(measure.widest!(text));
      if (measure.surelyFits!(text, width)) {
        said += 1;
        expect(measure(text), text).toBeLessThanOrEqual(width);
      }
    }
    expect(said).toBeGreaterThan(500);
  });

  it('leaves text with line breaks and unusual characters to measuring', () => {
    const { surelyFits, widest } = measurer().measure;
    for (const text of ['a\nb', 'a\r\nb', 'a\tb', 'é', '𠮷', '㊗', '❤️']) {
      expect(surelyFits!(text, 10_000), JSON.stringify(text)).toBe(false);
      expect(widest!(text), JSON.stringify(text)).toBe(Infinity);
    }
    expect(surelyFits!('', 0)).toBe(true);
  });

  it('spares measuring the texts that stay on one line, and changes no count of lines', () => {
    const { measure } = measurer();
    const plain = (text: string): number => measure(text);
    measure.surelyFits!('a', 100);
    measureText.mockClear();
    expect(countVisualLines('Tokyo 東京', measure, 200, 20)).toBe(1);
    expect(measureText).not.toHaveBeenCalled();
    for (const text of ['Tokyo and Osaka are far apart', 'one\ntwo', '東京都と大阪府', 'WMWMWMWMWMWM']) {
      for (const width of [30, 60, 90, 180]) {
        expect(countVisualLines(text, measure, width, 20)).toBe(countVisualLines(text, plain, width, 20));
      }
    }
  });
});
