// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_MARKDOWN_THEMES,
  builtInMarkdownTheme,
  contrastRatio,
  markdownLineMeasures,
  markdownMeasure,
  ownMarkdownWidth,
  MARKDOWN_COLOR_ROLES,
  MARKDOWN_MEASURE,
  MIN_MARKDOWN_LINE_HEIGHT,
  type MarkdownPalette,
} from '../../../src/core/markdown/theme';

/**
 * Every pair a theme draws one on the other, and the contrast it needs: 4.5
 * for text (WCAG AA), 3 for a mark that is not text (WCAG 1.4.11).
 */
const CONTRAST_PAIRS: ReadonlyArray<[keyof MarkdownPalette, keyof MarkdownPalette, number]> = [
  ['text', 'background', 4.5],
  ['muted', 'background', 4.5],
  ['heading', 'background', 4.5],
  ['strong', 'background', 4.5],
  ['link', 'background', 4.5],
  ['accent', 'background', 3],
  ['text', 'code', 4.5],
  ['muted', 'code', 4.5],
  ['heading', 'code', 4.5],
  ['strong', 'code', 4.5],
  ['link', 'code', 4.5],
];

/** The design system's colour primitives (`--green-700: #006335;` …), by value. */
function paletteValues(): Set<string> {
  const css = readFileSync('design-system/foundations/css/foundations.css', 'utf8');
  return new Set(
    [...css.matchAll(/--(?:green|paper|ink|amber|red|blue|violet|teal)-\d+:\s*(#[0-9A-F]{6});/gi)].map((m) =>
      m[1].toUpperCase(),
    ),
  );
}

describe('built-in Markdown themes', () => {
  it('take every colour from the design system palette', () => {
    const palette = paletteValues();
    for (const id of BUILT_IN_MARKDOWN_THEMES) {
      const { colors } = builtInMarkdownTheme(id);
      for (const mode of ['light', 'dark'] as const) {
        for (const role of MARKDOWN_COLOR_ROLES) {
          expect(palette.has(colors[mode][role]), `${id} ${mode} ${role} ${colors[mode][role]}`).toBe(true);
        }
      }
    }
  });

  it('read easily: body text at 7:1 or more, other text at 4.5:1, marks at 3:1, on the page and on code', () => {
    for (const id of BUILT_IN_MARKDOWN_THEMES) {
      const { colors } = builtInMarkdownTheme(id);
      for (const mode of ['light', 'dark'] as const) {
        const palette = colors[mode];
        for (const [fg, bg, min] of CONTRAST_PAIRS) {
          expect(
            contrastRatio(palette[fg], palette[bg]),
            `${id} ${mode} ${fg} on ${bg}`,
          ).toBeGreaterThanOrEqual(min);
        }
        expect(contrastRatio(palette.text, palette.background), `${id} ${mode} body`).toBeGreaterThanOrEqual(
          7,
        );
      }
    }
  });

  it('underline links, since their colour alone stands out from the text by less than 3:1', () => {
    for (const id of BUILT_IN_MARKDOWN_THEMES) {
      const theme = builtInMarkdownTheme(id);
      expect(theme.links, id).toBe('underline');
      const { light } = theme.colors;
      expect(contrastRatio(light.link, light.text), id).toBeLessThan(3);
    }
  });

  it('have lines of a length and a height the reader could choose', () => {
    for (const id of BUILT_IN_MARKDOWN_THEMES) {
      const { measure, lineHeight } = builtInMarkdownTheme(id);
      expect(measure === 0 || ownMarkdownWidth(measure) === measure, id).toBe(true);
      expect(lineHeight, id).toBeGreaterThanOrEqual(MIN_MARKDOWN_LINE_HEIGHT);
    }
  });

  it('are separate looks, not one look in five colours', () => {
    const looks = BUILT_IN_MARKDOWN_THEMES.map((id) =>
      JSON.stringify({ ...builtInMarkdownTheme(id), colors: null }),
    );
    expect(new Set(looks).size).toBe(BUILT_IN_MARKDOWN_THEMES.length);
  });
});

describe('line spacing', () => {
  it('is the theme as it is at the standard spacing', () => {
    for (const id of BUILT_IN_MARKDOWN_THEMES) {
      const theme = builtInMarkdownTheme(id);
      const { lineHeight, spacing } = markdownLineMeasures(theme, 'standard');
      expect({ lineHeight, spacing }, id).toEqual({ lineHeight: theme.lineHeight, spacing: theme.spacing });
    }
  });

  it('is narrower and wider than that in every theme, and never so narrow that lines touch', () => {
    const min = MIN_MARKDOWN_LINE_HEIGHT;
    for (const id of BUILT_IN_MARKDOWN_THEMES) {
      const theme = builtInMarkdownTheme(id);
      const [narrow, standard, wide] = (['narrow', 'standard', 'wide'] as const).map((spacing) =>
        markdownLineMeasures(theme, spacing),
      );
      for (const measure of ['lineHeight', 'spacing', 'cellLineHeight', 'cellPadding'] as const) {
        expect(narrow[measure], `${id} ${measure}`).toBeLessThan(standard[measure]);
        expect(wide[measure], `${id} ${measure}`).toBeGreaterThan(standard[measure]);
      }
      expect(narrow.lineHeight).toBeGreaterThanOrEqual(min);
    }
    expect(markdownLineMeasures({ lineHeight: min, spacing: 1 }, 'narrow').lineHeight).toBe(min);
  });
});

describe('text width', () => {
  const theme = builtInMarkdownTheme('standard');

  it('is the theme’s own line, a named width, the whole view, or a length of the reader’s own', () => {
    expect(markdownMeasure(theme, 'standard')).toBe(theme.measure);
    expect(markdownMeasure(theme, 'narrow')).toBeLessThan(theme.measure);
    expect(markdownMeasure(theme, 'wide')).toBeGreaterThan(theme.measure);
    expect(markdownMeasure(theme, 'full')).toBe(0);
    expect(markdownMeasure(theme, 50)).toBe(50);
  });

  it('stays within what a theme can have, to half a character', () => {
    const { min, max } = MARKDOWN_MEASURE;
    expect(ownMarkdownWidth(1)).toBe(min);
    expect(ownMarkdownWidth(10_000)).toBe(max);
    expect(ownMarkdownWidth(50.3)).toBe(50.5);
  });
});

describe('contrast', () => {
  it('is the WCAG ratio', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBe(1);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });
});
