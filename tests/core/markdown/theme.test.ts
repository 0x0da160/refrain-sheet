// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_MARKDOWN_THEMES,
  builtInMarkdownTheme,
  clampThemeNumber,
  cleanThemeName,
  contrastRatio,
  lowContrastPairs,
  markdownLineMeasures,
  markdownMeasure,
  ownMarkdownWidth,
  MARKDOWN_COLOR_ROLES,
  MARKDOWN_CONTRAST_PAIRS,
  MARKDOWN_THEME_FILE_TYPE,
  MARKDOWN_THEME_RANGES,
  normalizeHexColor,
  parseMarkdownThemeFile,
  readThemeSettings,
  serializeMarkdownTheme,
  type MarkdownThemeNumber,
} from '../../../src/core/markdown/theme';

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
        expect(lowContrastPairs(palette), `${id} ${mode}`).toEqual([]);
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

  it('keep every number inside its range and on its step', () => {
    for (const id of BUILT_IN_MARKDOWN_THEMES) {
      const theme = builtInMarkdownTheme(id);
      for (const key of Object.keys(MARKDOWN_THEME_RANGES) as MarkdownThemeNumber[]) {
        expect(clampThemeNumber(key, theme[key], -1), `${id} ${key}`).toBe(theme[key]);
      }
    }
  });

  it('are separate looks, not one look in five colours', () => {
    const looks = BUILT_IN_MARKDOWN_THEMES.map((id) =>
      JSON.stringify({ ...builtInMarkdownTheme(id), colors: null }),
    );
    expect(new Set(looks).size).toBe(BUILT_IN_MARKDOWN_THEMES.length);
  });

  it('hand out copies, so changing one never changes the built-in theme', () => {
    const theme = builtInMarkdownTheme('standard');
    theme.colors.light.text = '#000000';
    theme.size = 150;
    expect(builtInMarkdownTheme('standard').colors.light.text).toBe('#141A22');
    expect(builtInMarkdownTheme('standard').size).toBe(110);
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
    const { min } = MARKDOWN_THEME_RANGES.lineHeight;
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
    const { min, max } = MARKDOWN_THEME_RANGES.measure;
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

  it('names each pair that falls short, with the ratio it needs', () => {
    const palette = { ...builtInMarkdownTheme('standard').colors.light, text: '#BBBBBB' };
    const low = lowContrastPairs(palette);
    expect(low.map((pair) => `${pair.fg}/${pair.bg}`)).toEqual(['text/background', 'text/code']);
    expect(low[0].min).toBe(4.5);
    expect(MARKDOWN_CONTRAST_PAIRS.find((pair) => pair.fg === 'accent')?.min).toBe(3);
  });
});

describe('reading theme settings from untrusted data', () => {
  it('takes valid settings and falls back for the rest', () => {
    const base = builtInMarkdownTheme('compact');
    const read = readThemeSettings(
      {
        font: 'mincho',
        headingFont: 'comic-sans',
        size: 999,
        lineHeight: 1.234,
        letterSpacing: 'wide',
        spacing: -3,
        measure: 41,
        table: 'stripes',
        emphasis: 'bold',
        colors: { light: { text: '#abc', heading: 'red', link: '#12345G' }, dark: 'nope' },
        extra: '<script>',
      },
      base,
    );
    expect(read.font).toBe('mincho');
    expect(read.headingFont).toBe(base.headingFont);
    expect(read.size).toBe(MARKDOWN_THEME_RANGES.size.max);
    expect(read.lineHeight).toBe(1.25);
    expect(read.letterSpacing).toBe(base.letterSpacing);
    expect(read.spacing).toBe(MARKDOWN_THEME_RANGES.spacing.min);
    expect(read.measure).toBe(42);
    expect(read.table).toBe('stripes');
    expect(read.emphasis).toBe(base.emphasis);
    expect(read.colors.light.text).toBe('#AABBCC');
    expect(read.colors.light.heading).toBe(base.colors.light.heading);
    expect(read.colors.light.link).toBe(base.colors.light.link);
    expect(read.colors.dark).toEqual(base.colors.dark);
    expect(read).not.toHaveProperty('extra');
  });

  it('reads a line length of 0 or less as the whole view', () => {
    expect(clampThemeNumber('measure', 0, 44)).toBe(0);
    expect(clampThemeNumber('measure', -5, 44)).toBe(0);
    expect(clampThemeNumber('measure', 5, 44)).toBe(MARKDOWN_THEME_RANGES.measure.min);
    expect(clampThemeNumber('size', Number.NaN, 110)).toBe(110);
  });

  it('accepts only #rgb and #rrggbb colours', () => {
    expect(normalizeHexColor('#0a0')).toBe('#00AA00');
    expect(normalizeHexColor(' #1b2129 ')).toBe('#1B2129');
    for (const bad of ['red', 'rgb(0,0,0)', '#12345', 'url(x)', 'var(--x)', '#1234567', 12, null]) {
      expect(normalizeHexColor(bad), String(bad)).toBeNull();
    }
  });

  it('cleans a name: no control characters, one space at a time, 60 characters at most', () => {
    expect(cleanThemeName('  My\n\ttheme\u0000 ')).toBe('My theme');
    expect(cleanThemeName('あ'.repeat(80))).toHaveLength(60);
    expect(cleanThemeName(42)).toBe('');
  });
});

describe('theme files', () => {
  it('round-trip a theme through export and import', () => {
    const theme = { name: '私のテーマ', ...builtInMarkdownTheme('book'), size: 125 };
    const text = serializeMarkdownTheme(theme);
    const data = JSON.parse(text) as Record<string, unknown>;
    expect(data.type).toBe(MARKDOWN_THEME_FILE_TYPE);
    expect(data.version).toBe(1);
    expect(text.endsWith('\n')).toBe(true);
    const read = parseMarkdownThemeFile(text);
    expect(read).toEqual({ theme });
  });

  it('read a file with a byte order mark', () => {
    const text = `\uFEFF${serializeMarkdownTheme({ name: 'A', ...builtInMarkdownTheme('docs') })}`;
    expect('theme' in parseMarkdownThemeFile(text)).toBe(true);
  });

  it('turn away anything that is not a theme file', () => {
    expect(parseMarkdownThemeFile('not json')).toEqual({ problem: 'not-json' });
    expect(parseMarkdownThemeFile('[]')).toEqual({ problem: 'not-theme' });
    expect(parseMarkdownThemeFile('{"name":"x","font":"mincho"}')).toEqual({ problem: 'not-theme' });
  });

  it('fill a file from a newer or older version with what it knows', () => {
    const read = parseMarkdownThemeFile(
      JSON.stringify({ type: MARKDOWN_THEME_FILE_TYPE, version: 7, name: 'Later', font: 'mono', glow: true }),
    );
    expect('theme' in read && read.theme.font).toBe('mono');
    expect('theme' in read && read.theme.size).toBe(builtInMarkdownTheme('standard').size);
  });
});
