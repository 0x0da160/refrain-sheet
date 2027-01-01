// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's display theme: which theme is chosen, and what any
 * theme is shown with: the line spacing, the width of the text and how wide
 * tables are shown. Per-browser preferences kept in `localStorage` only,
 * never in a file: they change how Markdown is shown, not the Markdown text.
 * The themes themselves are `src/core/markdown/theme.ts`.
 */
import {
  builtInMarkdownTheme,
  isBuiltInMarkdownTheme,
  isMarkdownLineSpacing,
  MARKDOWN_TEXT_WIDTHS,
  ownMarkdownWidth,
  type BuiltInMarkdownTheme,
  type MarkdownLineSpacing,
  type MarkdownTableView,
  type MarkdownTextWidth,
  type MarkdownThemeSettings,
} from '../core/markdown/theme';
import { safeStorageGet, safeStorageRemove, safeStorageSet } from './storage';

const KEY = 'refrain-csv-html.markdownTheme';
const LINE_SPACING_KEY = 'refrain-csv-html.markdownLineSpacing';
const TEXT_WIDTH_KEY = 'refrain-csv-html.markdownTextWidth';
const TABLE_VIEW_KEY = 'refrain-csv-html.markdownTableView';

/**
 * Themes of earlier releases, by what took their place: the easy-reading
 * look is now the standard one, the paper page is the book theme, and every
 * theme now has a dark appearance of its own, which the app's dark theme
 * shows.
 */
const RENAMED: ReadonlyMap<string, BuiltInMarkdownTheme> = new Map([
  ['reading', 'standard'],
  ['paper', 'book'],
  ['dark', 'standard'],
]);

/** The chosen theme's id; the standard one when none is chosen, or one that no longer exists. */
export function getMarkdownThemeId(): BuiltInMarkdownTheme {
  const stored = safeStorageGet(KEY) ?? '';
  return isBuiltInMarkdownTheme(stored) ? stored : (RENAMED.get(stored) ?? 'standard');
}

/** Choose a theme by id; the standard one is stored as no choice. */
export function setMarkdownThemeId(id: BuiltInMarkdownTheme): void {
  if (id === 'standard') {
    safeStorageRemove(KEY);
  } else {
    safeStorageSet(KEY, id);
  }
}

/** The chosen theme, whole. */
export function getMarkdownTheme(): { id: BuiltInMarkdownTheme; settings: MarkdownThemeSettings } {
  const id = getMarkdownThemeId();
  return { id, settings: builtInMarkdownTheme(id) };
}

/** The chosen line spacing; the standard one when none is chosen. */
export function getMarkdownLineSpacing(): MarkdownLineSpacing {
  const stored = safeStorageGet(LINE_SPACING_KEY);
  return isMarkdownLineSpacing(stored) ? stored : 'standard';
}

/** Choose a line spacing; the standard one is stored as no choice. */
export function setMarkdownLineSpacing(spacing: MarkdownLineSpacing): void {
  if (spacing === 'standard') {
    safeStorageRemove(LINE_SPACING_KEY);
  } else {
    safeStorageSet(LINE_SPACING_KEY, spacing);
  }
}

/** The chosen width of the text; the theme's own when none is chosen. */
export function getMarkdownTextWidth(): MarkdownTextWidth {
  const stored = safeStorageGet(TEXT_WIDTH_KEY) ?? '';
  const named = MARKDOWN_TEXT_WIDTHS.find((width) => width === stored);
  const own = Number.parseFloat(stored);
  return named ?? (Number.isFinite(own) ? ownMarkdownWidth(own) : 'standard');
}

/** Choose a width of the text; the theme's own is stored as no choice. */
export function setMarkdownTextWidth(width: MarkdownTextWidth): void {
  if (width === 'standard') {
    safeStorageRemove(TEXT_WIDTH_KEY);
  } else {
    safeStorageSet(TEXT_WIDTH_KEY, String(width));
  }
}

/** How a table wider than the text is shown; fitted to it when nothing is chosen. */
export function getMarkdownTableView(): MarkdownTableView {
  return safeStorageGet(TABLE_VIEW_KEY) === 'scroll' ? 'scroll' : 'fit';
}

/** Choose how a wide table is shown; fitting is stored as no choice. */
export function setMarkdownTableView(view: MarkdownTableView): void {
  if (view === 'fit') {
    safeStorageRemove(TABLE_VIEW_KEY);
  } else {
    safeStorageSet(TABLE_VIEW_KEY, view);
  }
}
