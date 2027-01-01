// SPDX-License-Identifier: MIT
/**
 * Markdown display themes as data: how the Markdown sheet's formatted view and
 * its preview show a document (type, line length, spacing, headings, tables,
 * colours), never what the document says. A theme is a fixed set of named
 * settings, each an enumeration, a number or an `#RRGGBB` colour.
 *
 * The themes are defined here; the choice of theme is kept by
 * `src/app/markdown-theme.ts`, and `src/ui/markdown/theme-style.ts` applies a
 * theme to a view. DOM-free: tests check the themes' contrast in Node.
 */

/** The typefaces a theme can use; the font stacks behind them are in `markdown-themes.css`. */
type MarkdownThemeFont = 'gothic' | 'ud-gothic' | 'mincho' | 'mono';

/** How much bigger each heading level is than the body text. */
type MarkdownHeadingScale = 'small' | 'medium' | 'large';

/** What marks the top two heading levels: nothing, a line under them, or a bar beside them. */
type MarkdownHeadingStyle = 'plain' | 'rule' | 'bar';

/** How tables are ruled: every cell boxed, lines between rows only, or banded rows. */
type MarkdownTableStyle = 'grid' | 'lines' | 'stripes';

/** How `*emphasis*` shows: slanted, or with emphasis dots beside each character (傍点). */
type MarkdownEmphasisStyle = 'italic' | 'dots';

/** Whether links are always underlined or only under the pointer. */
type MarkdownLinkStyle = 'underline' | 'hover';

/** Light or dark with the app, or always one of them. */
type MarkdownAppearance = 'auto' | 'light' | 'dark';

/**
 * The colours of one appearance. `code` is the ground of code and of table
 * headers; `accent` marks list bullets, quote bars and checkboxes; `rule` is
 * every line (tables, separators, heading rules). In code, keywords take the
 * heading colour, strings the link colour, numbers the bold colour and
 * comments the muted one, so a theme's code is legible wherever its text is.
 */
export const MARKDOWN_COLOR_ROLES = [
  'background',
  'text',
  'muted',
  'heading',
  'strong',
  'link',
  'accent',
  'code',
  'rule',
] as const;
type MarkdownColorRole = (typeof MARKDOWN_COLOR_ROLES)[number];
export type MarkdownPalette = Record<MarkdownColorRole, string>;

/** Every setting of a theme. */
export interface MarkdownThemeSettings {
  appearance: MarkdownAppearance;
  font: MarkdownThemeFont;
  headingFont: MarkdownThemeFont;
  /** Body text size, in percent of the app's text size (which the sheet's zoom scales). */
  size: number;
  /** Line height, as a multiple of the text size. */
  lineHeight: number;
  /** Extra space between characters, in em. */
  letterSpacing: number;
  /** Space between paragraphs and other blocks, in em. */
  spacing: number;
  /** The longest line, in full-width characters (`ic`); 0 fills the view. */
  measure: number;
  headingScale: MarkdownHeadingScale;
  headingStyle: MarkdownHeadingStyle;
  table: MarkdownTableStyle;
  emphasis: MarkdownEmphasisStyle;
  links: MarkdownLinkStyle;
  colors: { light: MarkdownPalette; dark: MarkdownPalette };
}

/** The shortest and the longest line the text can have, in full-width characters. */
export const MARKDOWN_MEASURE = { min: 20, max: 120 } as const;

/** The closest the lines can sit, as a multiple of the text size. */
export const MIN_MARKDOWN_LINE_HEIGHT = 1.2;

/**
 * How far apart the lines are, whichever theme is chosen: a reading
 * preference that scales the theme's own line height and gaps, so it belongs
 * to no theme. `standard` is the theme as it is.
 */
export const MARKDOWN_LINE_SPACINGS = ['narrow', 'standard', 'wide'] as const;
export type MarkdownLineSpacing = (typeof MARKDOWN_LINE_SPACINGS)[number];

export function isMarkdownLineSpacing(value: unknown): value is MarkdownLineSpacing {
  return (MARKDOWN_LINE_SPACINGS as readonly unknown[]).includes(value);
}

/** What each line spacing multiplies: the height of a line, and the gaps between blocks. */
const LINE_SPACING_SCALES: Record<MarkdownLineSpacing, { line: number; gap: number }> = {
  narrow: { line: 0.8, gap: 0.6 },
  standard: { line: 1, gap: 1 },
  wide: { line: 1.2, gap: 1.4 },
};

/** Table text sits tighter than the body text, in every theme. */
const CELL_LINE_HEIGHT = 1.5;
const CELL_PADDING = 0.3;

/** The vertical measures of a document, in the units their names say. */
export interface MarkdownLineMeasures {
  /** Line height of the text, as a multiple of its size. */
  lineHeight: number;
  /** Space between blocks, in em. */
  spacing: number;
  /** Line height inside a table cell, as a multiple of its text size. */
  cellLineHeight: number;
  /** Space above and below a table cell's text, in em. */
  cellPadding: number;
}

/** `theme`'s vertical measures at `spacing`. Lines never sit closer than {@link MIN_MARKDOWN_LINE_HEIGHT}. */
export function markdownLineMeasures(
  theme: Pick<MarkdownThemeSettings, 'lineHeight' | 'spacing'>,
  spacing: MarkdownLineSpacing,
): MarkdownLineMeasures {
  const scale = LINE_SPACING_SCALES[spacing];
  const round = (value: number): number => Math.round(value * 1000) / 1000;
  const line = (height: number): number => round(Math.max(MIN_MARKDOWN_LINE_HEIGHT, height * scale.line));
  return {
    lineHeight: line(theme.lineHeight),
    spacing: round(theme.spacing * scale.gap),
    cellLineHeight: line(CELL_LINE_HEIGHT),
    cellPadding: round(CELL_PADDING * scale.gap),
  };
}

/**
 * How wide the text is, whichever theme is chosen: a reading preference, like
 * the line spacing. `standard` is the theme's own line, `full` fills the view,
 * and a number is a width of the reader's own, in full-width characters.
 */
export const MARKDOWN_TEXT_WIDTHS = ['narrow', 'standard', 'wide', 'full'] as const;
export type MarkdownTextWidth = (typeof MARKDOWN_TEXT_WIDTHS)[number] | number;

/** The two named widths that are a length of their own, in full-width characters. */
const MARKDOWN_NAMED_WIDTHS = { narrow: 32, wide: 72 } as const;

/** A width of the reader's own: within {@link MARKDOWN_MEASURE}, to half a character. */
export function ownMarkdownWidth(characters: number): number {
  const { min, max } = MARKDOWN_MEASURE;
  return Math.round(Math.min(max, Math.max(min, characters)) * 2) / 2;
}

/** The longest line, in full-width characters, of `theme` at `width`; 0 fills the view, as in a theme. */
export function markdownMeasure(
  theme: Pick<MarkdownThemeSettings, 'measure'>,
  width: MarkdownTextWidth,
): number {
  if (typeof width === 'number') {
    return ownMarkdownWidth(width);
  }
  return width === 'standard' ? theme.measure : width === 'full' ? 0 : MARKDOWN_NAMED_WIDTHS[width];
}

/**
 * How a table wider than the text is shown: its columns narrowed to fit, or
 * the table let run on and scrolled sideways.
 */
export const MARKDOWN_TABLE_VIEWS = ['fit', 'scroll'] as const;
export type MarkdownTableView = (typeof MARKDOWN_TABLE_VIEWS)[number];

/** The built-in themes, in the order the menu lists them. */
export const BUILT_IN_MARKDOWN_THEMES = ['standard', 'compact', 'docs', 'book', 'contrast'] as const;
export type BuiltInMarkdownTheme = (typeof BUILT_IN_MARKDOWN_THEMES)[number];

export function isBuiltInMarkdownTheme(value: unknown): value is BuiltInMarkdownTheme {
  return (BUILT_IN_MARKDOWN_THEMES as readonly unknown[]).includes(value);
}

/*
 * The built-in palettes take every colour from the design system's palette
 * (`design-system/foundations`), named in the comment beside it;
 * `tests/core/markdown/theme.test.ts` checks each against the palette and
 * checks their contrast: body text at least 7:1 (WCAG AAA), every other text
 * colour at least 4.5:1 on both the page and the code ground, and the accent
 * at least 3:1 (a non-text mark).
 */

/** The app's own colours: green headings and violet bold on the app's surface. */
const APP_LIGHT: MarkdownPalette = {
  background: '#FFFFFF', // paper.0 (--bg-surface)
  text: '#141A22', // ink.900 (--fg-default)
  muted: '#474E57', // ink.500 (--fg-muted)
  heading: '#006335', // green.700 (--accent-text)
  strong: '#673E9E', // violet.700
  link: '#0059A1', // blue.700
  accent: '#147F43', // green.600 (--accent)
  code: '#F4F4EB', // paper.50
  rule: '#DDDDD4', // paper.200 (--border-default)
};

const APP_DARK: MarkdownPalette = {
  background: '#1B2129', // ink.800 (--bg-surface)
  text: '#F4F4EB', // paper.50 (--fg-default)
  muted: '#A7ADB5', // ink.150 (--fg-muted)
  heading: '#8BC191', // green.300 (--accent-text)
  strong: '#BFABE6', // violet.300
  link: '#95BBE7', // blue.300
  accent: '#5DA56C', // green.400
  code: '#232932', // ink.700 (--bg-raised)
  rule: '#323941', // ink.600 (--border-default)
};

/** Ink only, with blue links: the structure carried by size, weight and rules. */
const NEUTRAL_LIGHT: MarkdownPalette = {
  background: '#FFFFFF', // paper.0
  text: '#141A22', // ink.900
  muted: '#474E57', // ink.500
  heading: '#04080E', // ink.1000
  strong: '#04080E', // ink.1000
  link: '#0059A1', // blue.700
  accent: '#81878F', // ink.300
  code: '#F4F4EB', // paper.50
  rule: '#DDDDD4', // paper.200
};

const NEUTRAL_DARK: MarkdownPalette = {
  background: '#141A22', // ink.900
  text: '#EDEDE4', // paper.100
  muted: '#A7ADB5', // ink.150
  heading: '#FFFFFF', // paper.0
  strong: '#FFFFFF', // paper.0
  link: '#95BBE7', // blue.300
  accent: '#6F757D', // ink.350
  code: '#1B2129', // ink.800
  rule: '#323941', // ink.600
};

/** A warm paper page for long reading, with soft ink and amber marks. */
const PAPER_LIGHT: MarkdownPalette = {
  background: '#F4F4EB', // paper.50
  text: '#1B2129', // ink.800
  muted: '#474E57', // ink.500
  heading: '#004A29', // green.800
  strong: '#04080E', // ink.1000
  link: '#0059A1', // blue.700
  accent: '#A6762A', // amber.600
  code: '#EDEDE4', // paper.100
  rule: '#CBCBC3', // paper.300
};

const PAPER_DARK: MarkdownPalette = {
  background: '#141A22', // ink.900
  text: '#DDDDD4', // paper.200
  muted: '#A7ADB5', // ink.150
  heading: '#B3D5B3', // green.200
  strong: '#F4F4EB', // paper.50
  link: '#95BBE7', // blue.300
  accent: '#D6B890', // amber.300
  code: '#1B2129', // ink.800
  rule: '#474E57', // ink.500
};

/** The most contrast the palette has: black on white, or white on black. */
const CONTRAST_LIGHT: MarkdownPalette = {
  background: '#FFFFFF', // paper.0
  text: '#04080E', // ink.1000
  muted: '#232932', // ink.700
  heading: '#04080E', // ink.1000
  strong: '#04080E', // ink.1000
  link: '#002E59', // blue.900
  accent: '#04080E', // ink.1000
  code: '#EDEDE4', // paper.100
  rule: '#04080E', // ink.1000
};

const CONTRAST_DARK: MarkdownPalette = {
  background: '#04080E', // ink.1000
  text: '#FFFFFF', // paper.0
  muted: '#DDDDD4', // paper.200
  heading: '#FFFFFF', // paper.0
  strong: '#FFFFFF', // paper.0
  link: '#D8EAFF', // blue.100
  accent: '#FFFFFF', // paper.0
  code: '#1B2129', // ink.800
  rule: '#FFFFFF', // paper.0
};

const BUILT_IN_SETTINGS: Record<BuiltInMarkdownTheme, MarkdownThemeSettings> = {
  /** The app's look, tuned for reading Japanese and English: a comfortable line and roomy lines. */
  standard: {
    appearance: 'auto',
    font: 'gothic',
    headingFont: 'gothic',
    size: 110,
    lineHeight: 1.75,
    letterSpacing: 0.01,
    spacing: 0.8,
    measure: 44,
    headingScale: 'medium',
    headingStyle: 'plain',
    table: 'lines',
    emphasis: 'italic',
    links: 'underline',
    colors: { light: APP_LIGHT, dark: APP_DARK },
  },
  /** As much of the document on screen as stays easy to read: notes, minutes, long lists. */
  compact: {
    appearance: 'auto',
    font: 'gothic',
    headingFont: 'gothic',
    size: 100,
    lineHeight: 1.55,
    letterSpacing: 0,
    spacing: 0.45,
    measure: 0,
    headingScale: 'small',
    headingStyle: 'bar',
    table: 'grid',
    emphasis: 'italic',
    links: 'underline',
    colors: { light: APP_LIGHT, dark: APP_DARK },
  },
  /** Technical documents and READMEs: ruled headings, boxed tables, code that stands out. */
  docs: {
    appearance: 'auto',
    font: 'gothic',
    headingFont: 'gothic',
    size: 110,
    lineHeight: 1.65,
    letterSpacing: 0,
    spacing: 0.85,
    measure: 56,
    headingScale: 'large',
    headingStyle: 'rule',
    table: 'grid',
    emphasis: 'italic',
    links: 'underline',
    colors: { light: NEUTRAL_LIGHT, dark: NEUTRAL_DARK },
  },
  /** Long reading: a Mincho text face under Gothic headings, a short line and generous leading. */
  book: {
    appearance: 'auto',
    font: 'mincho',
    headingFont: 'gothic',
    size: 115,
    lineHeight: 1.9,
    letterSpacing: 0.03,
    spacing: 1,
    measure: 38,
    headingScale: 'medium',
    headingStyle: 'plain',
    table: 'lines',
    emphasis: 'dots',
    links: 'underline',
    colors: { light: PAPER_LIGHT, dark: PAPER_DARK },
  },
  /** For low vision: the most contrast, the Universal Design face, bold rules and underlined links. */
  contrast: {
    appearance: 'auto',
    font: 'ud-gothic',
    headingFont: 'ud-gothic',
    size: 120,
    lineHeight: 1.8,
    letterSpacing: 0.02,
    spacing: 0.9,
    measure: 40,
    headingScale: 'medium',
    headingStyle: 'rule',
    table: 'grid',
    emphasis: 'italic',
    links: 'underline',
    colors: { light: CONTRAST_LIGHT, dark: CONTRAST_DARK },
  },
};

/** A theme's settings. */
export function builtInMarkdownTheme(id: BuiltInMarkdownTheme): Readonly<MarkdownThemeSettings> {
  return BUILT_IN_SETTINGS[id];
}

// ---------------------------------------------------------------------------
// Contrast: which of two text colours reads better on a fill.

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * linear((n >> 16) & 255) + 0.7152 * linear((n >> 8) & 255) + 0.0722 * linear(n & 255);
}

/** The WCAG 2 contrast ratio of two `#rrggbb` colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Whether dark text reads better than light text on `fill`. */
export const isLightFill = (fill: string): boolean =>
  contrastRatio(fill, '#000000') >= contrastRatio(fill, '#ffffff');
