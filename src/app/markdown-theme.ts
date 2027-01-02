// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's display theme: which theme is chosen, the user's own
 * themes, and what any theme is shown with: the line spacing, the width of the
 * text and how wide tables are shown. Per-browser preferences
 * kept in `localStorage` only, never in a file: they change how Markdown is
 * shown, not the Markdown text. The themes themselves (built-in settings,
 * validation, the theme file format) are `src/core/markdown/theme.ts`.
 */
import {
  BUILT_IN_MARKDOWN_THEMES,
  builtInMarkdownTheme,
  cleanThemeName,
  isBuiltInMarkdownTheme,
  isMarkdownLineSpacing,
  MARKDOWN_TEXT_WIDTHS,
  ownMarkdownWidth,
  readThemeSettings,
  type BuiltInMarkdownTheme,
  type MarkdownLineSpacing,
  type MarkdownTableView,
  type MarkdownTextWidth,
  type MarkdownThemeSettings,
  type MarkdownThemeSpec,
} from '../core/markdown/theme';
import { t } from './i18n';
import { safeStorageGet, safeStorageRemove, safeStorageSet } from './storage';

const KEY = 'refrain-csv-html.markdownTheme';
const USER_THEMES_KEY = 'refrain-csv-html.markdownThemes';
const LINE_SPACING_KEY = 'refrain-csv-html.markdownLineSpacing';
const TEXT_WIDTH_KEY = 'refrain-csv-html.markdownTextWidth';
const TABLE_VIEW_KEY = 'refrain-csv-html.markdownTableView';

/** The most themes of their own a user keeps; importing or creating more is refused. */
export const MAX_USER_MARKDOWN_THEMES = 50;

/**
 * Themes of earlier releases, by what took their place: the easy-reading
 * look is now the standard one, the paper page is the book theme, and every
 * theme now has a dark appearance of its own, which the app's dark theme
 * shows.
 */
const RENAMED: Record<string, BuiltInMarkdownTheme> = {
  reading: 'standard',
  paper: 'book',
  dark: 'standard',
};

/** A theme the user made or imported: its settings, a name, and an id of its own (`user-…`). */
export interface UserMarkdownTheme extends MarkdownThemeSpec {
  id: string;
}

/** A theme as the views and the editor use it. */
export interface MarkdownThemeEntry extends MarkdownThemeSpec {
  id: string;
  builtIn: boolean;
}

function isUserThemeId(value: unknown): value is string {
  return typeof value === 'string' && /^user-[a-z0-9]{1,24}$/.test(value);
}

/** The user's own themes, in the order they were made; unreadable entries are left out. */
export function getUserMarkdownThemes(): UserMarkdownTheme[] {
  let data: unknown;
  try {
    data = JSON.parse(safeStorageGet(USER_THEMES_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(data)) {
    return [];
  }
  const seen = new Set<string>();
  const out: UserMarkdownTheme[] = [];
  for (const item of data.slice(0, MAX_USER_MARKDOWN_THEMES)) {
    const record = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const id = record.id;
    if (!isUserThemeId(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push({ id, name: cleanThemeName(record.name) || id, ...readThemeSettings(record) });
  }
  return out;
}

function saveUserMarkdownThemes(themes: readonly UserMarkdownTheme[]): void {
  if (themes.length === 0) {
    safeStorageRemove(USER_THEMES_KEY);
  } else {
    safeStorageSet(USER_THEMES_KEY, JSON.stringify(themes));
  }
}

/** A built-in theme with its localized name. */
function builtInMarkdownThemeEntry(id: BuiltInMarkdownTheme): MarkdownThemeEntry {
  return { id, builtIn: true, name: t(`dialog.markdownEditor.theme.${id}`), ...builtInMarkdownTheme(id) };
}

/** Every theme there is: the built-in ones, then the user's own. */
export function listMarkdownThemes(): MarkdownThemeEntry[] {
  return [
    ...BUILT_IN_MARKDOWN_THEMES.map(builtInMarkdownThemeEntry),
    ...getUserMarkdownThemes().map((theme) => ({ ...theme, builtIn: false })),
  ];
}

/** The chosen theme's id: a built-in one, or one of the user's that still exists. */
export function getMarkdownThemeId(): string {
  const stored = safeStorageGet(KEY);
  if (isBuiltInMarkdownTheme(stored)) {
    return stored;
  }
  if (stored !== null && stored in RENAMED) {
    return RENAMED[stored];
  }
  if (isUserThemeId(stored) && getUserMarkdownThemes().some((theme) => theme.id === stored)) {
    return stored;
  }
  return 'standard';
}

/** Choose a theme by id; the standard one is stored as no choice. */
export function setMarkdownThemeId(id: string): void {
  if (id === 'standard' || !(isBuiltInMarkdownTheme(id) || isUserThemeId(id))) {
    safeStorageRemove(KEY);
  } else {
    safeStorageSet(KEY, id);
  }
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

/** The chosen theme, whole. */
export function getMarkdownTheme(): MarkdownThemeEntry {
  return findMarkdownTheme(getMarkdownThemeId()) ?? builtInMarkdownThemeEntry('standard');
}

/** A theme by id, or null when there is none. */
export function findMarkdownTheme(id: string): MarkdownThemeEntry | null {
  if (isBuiltInMarkdownTheme(id)) {
    return builtInMarkdownThemeEntry(id);
  }
  const user = getUserMarkdownThemes().find((theme) => theme.id === id);
  return user ? { ...user, builtIn: false } : null;
}

/**
 * `name`, or `name (2)`, `name (3)`… the first that no theme has yet, so a
 * copy or an import never takes the name of a theme already there.
 */
function uniqueThemeName(name: string, exceptId?: string): string {
  const taken = new Set(
    listMarkdownThemes()
      .filter((theme) => theme.id !== exceptId)
      .map((theme) => theme.name),
  );
  const base = cleanThemeName(name) || t('dialog.markdownTheme.untitled');
  if (!taken.has(base)) {
    return base;
  }
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

function newUserThemeId(): string {
  const random = Math.floor(Math.random() * 36 ** 6)
    .toString(36)
    .padStart(6, '0');
  return `user-${Date.now().toString(36)}${random}`;
}

/**
 * Add a theme of the user's own (a copy, a new one, or an imported one),
 * named so no other theme has its name. Null when the user already has
 * {@link MAX_USER_MARKDOWN_THEMES}.
 */
export function addUserMarkdownTheme(
  name: string,
  settings: MarkdownThemeSettings,
): UserMarkdownTheme | null {
  const themes = getUserMarkdownThemes();
  if (themes.length >= MAX_USER_MARKDOWN_THEMES) {
    return null;
  }
  let id = newUserThemeId();
  while (themes.some((theme) => theme.id === id)) {
    id = newUserThemeId();
  }
  const theme: UserMarkdownTheme = { id, name: uniqueThemeName(name), ...readThemeSettings(settings) };
  saveUserMarkdownThemes([...themes, theme]);
  return theme;
}

/** Change one of the user's themes: its settings, and its name when given (made unique). */
export function updateUserMarkdownTheme(id: string, settings: MarkdownThemeSettings, name?: string): void {
  saveUserMarkdownThemes(
    getUserMarkdownThemes().map((theme) =>
      theme.id === id
        ? {
            id,
            name: name === undefined ? theme.name : uniqueThemeName(name, id),
            ...readThemeSettings(settings),
          }
        : theme,
    ),
  );
}

/** Delete one of the user's themes; when it was the chosen one, the standard theme is chosen. */
export function deleteUserMarkdownTheme(id: string): void {
  saveUserMarkdownThemes(getUserMarkdownThemes().filter((theme) => theme.id !== id));
  if (safeStorageGet(KEY) === id) {
    safeStorageRemove(KEY);
  }
}
