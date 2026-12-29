// SPDX-License-Identifier: MIT
/**
 * Show a Markdown view in a display theme (`src/core/markdown/theme.ts`), at
 * the line spacing and the text width the reader chose: the theme's numbers and colours become
 * custom properties on the view, its choices become `data-md-*` attributes,
 * and `markdown-themes.css` draws the document from them. Each colour is `light-dark(light, dark)`, so the view
 * follows the app between light and dark; a theme that is always light or
 * always dark scopes that theme to the view with `data-theme`, so the
 * editor's own controls inside it follow too.
 *
 * Every value set here comes from validated settings (an enumeration, a
 * clamped number or an `#RRGGBB` colour), never from text a user typed.
 */
import {
  MARKDOWN_COLOR_ROLES,
  markdownLineMeasures,
  markdownMeasure,
  type MarkdownLineSpacing,
  type MarkdownTextWidth,
  type MarkdownThemeSettings,
} from '../../core/markdown/theme';

/** Give the text of `view` lines of up to `measure` full-width characters; 0 fills the view. */
export function setMarkdownMeasure(view: HTMLElement, measure: number): void {
  view.style.setProperty('--md-measure', measure > 0 ? `${measure}ic` : '100%');
}

/** The class every themed Markdown view carries; the stylesheet keys off it. */
const MARKDOWN_THEMED_CLASS = 'md-doc';

export function applyMarkdownThemeStyle(
  view: HTMLElement,
  id: string,
  theme: MarkdownThemeSettings,
  spacing: MarkdownLineSpacing,
  width: MarkdownTextWidth,
): void {
  view.classList.add(MARKDOWN_THEMED_CLASS);
  view.dataset.mdTheme = id;
  const style = view.style;
  for (const role of MARKDOWN_COLOR_ROLES) {
    style.setProperty(`--md-${role}`, `light-dark(${theme.colors.light[role]}, ${theme.colors.dark[role]})`);
  }
  style.setProperty('--md-size', String(theme.size / 100));
  const measures = markdownLineMeasures(theme, spacing);
  style.setProperty('--md-leading', String(measures.lineHeight));
  style.setProperty('--md-cell-leading', String(measures.cellLineHeight));
  style.setProperty('--md-cell-pad', `${measures.cellPadding}em`);
  style.setProperty('--md-tracking', `${theme.letterSpacing}em`);
  style.setProperty('--md-gap', String(measures.spacing));
  setMarkdownMeasure(view, markdownMeasure(theme, width));
  view.dataset.mdFont = theme.font;
  view.dataset.mdHeadingFont = theme.headingFont;
  view.dataset.mdHeadingScale = theme.headingScale;
  view.dataset.mdHeadingStyle = theme.headingStyle;
  view.dataset.mdTable = theme.table;
  view.dataset.mdEmphasis = theme.emphasis;
  view.dataset.mdLinks = theme.links;
  if (theme.appearance === 'auto') {
    delete view.dataset.theme;
  } else {
    view.dataset.theme = theme.appearance;
  }
}
