// SPDX-License-Identifier: MIT
/**
 * Choosing a Markdown display theme and the line spacing it is shown at, and
 * moving themes in and out as files (`markdown.theme.*`,
 * `markdown.lineSpacing`, `markdown.exportTheme`, `markdown.importTheme`). The
 * themes and their storage are `../markdown-theme.ts`; the theme file format
 * is `src/core/markdown/theme.ts`, which reads only known settings with bounded
 * values from a file.
 */
import {
  MARKDOWN_THEME_FILE_MAX_BYTES,
  parseMarkdownThemeFile,
  serializeMarkdownTheme,
} from '../../core/markdown/theme';
import { pickFiles, requestSaveHandle, saveBytes } from '../file-access';
import { t } from '../i18n';
import {
  addUserMarkdownTheme,
  findMarkdownTheme,
  getMarkdownLineSpacing,
  getMarkdownTheme,
  setMarkdownLineSpacing,
  setMarkdownThemeId,
  type MarkdownThemeEntry,
} from '../markdown-theme';
import type { CommandContext } from './catalog/types';

/** The ending of a theme file's name; it is JSON, and opens as JSON too. */
const MARKDOWN_THEME_FILE_SUFFIX = '.mdtheme.json';

/** Choose theme `id` and show it in the Markdown sheet's views (when there is no such theme, the standard one). */
export function chooseMarkdownTheme(ctx: CommandContext, id: string): void {
  const theme = findMarkdownTheme(id) ?? findMarkdownTheme('standard');
  if (!theme) {
    return;
  }
  setMarkdownThemeId(theme.id);
  ctx.commands.markdownEditor?.applyTheme(theme.id, theme);
  ctx.state.emit('view');
}

/** Ask for the line spacing and show the Markdown sheet's views at it, in the theme they have now. */
export async function chooseMarkdownLineSpacing(ctx: CommandContext): Promise<void> {
  const spacing = await ctx.ui.chooseMarkdownLineSpacing(getMarkdownLineSpacing());
  if (spacing === null) {
    return;
  }
  setMarkdownLineSpacing(spacing);
  const theme = getMarkdownTheme();
  ctx.commands.markdownEditor?.applyTheme(theme.id, theme);
}

/** A file name for `theme`: its name with the characters file systems refuse replaced. */
export function markdownThemeFileName(theme: Pick<MarkdownThemeEntry, 'name'>): string {
  // eslint-disable-next-line no-control-regex
  const base = theme.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  return `${base || 'markdown-theme'}${MARKDOWN_THEME_FILE_SUFFIX}`;
}

/** Save the chosen theme as a theme file, where the user picks (or as a download). */
export async function exportMarkdownTheme(ctx: CommandContext): Promise<void> {
  const theme = getMarkdownTheme();
  const name = markdownThemeFileName(theme);
  const bytes = new TextEncoder().encode(serializeMarkdownTheme(theme));
  try {
    const handle = await requestSaveHandle(name, 'json');
    const outcome = await saveBytes(ctx.dom, name, bytes, handle, 'application/json');
    ctx.ui.notify(
      outcome.mode === 'download'
        ? t('notify.markdownTheme.downloaded', { name })
        : t('notify.markdownTheme.exported', { name: outcome.handle?.name ?? name }),
      'info',
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return;
    }
    throw err;
  }
}

/**
 * Read theme files the user picks, add each as a theme of their own (a name
 * already taken gets a number), and choose the last one read. A file that is
 * not a theme, too large or past the number of themes kept is named in a
 * warning and skipped. Resolves to the id of the theme chosen, or null.
 */
export async function importMarkdownThemes(ctx: CommandContext): Promise<string | null> {
  let files;
  try {
    files = await pickFiles(ctx.dom, MARKDOWN_THEME_FILE_MAX_BYTES, '.json,application/json');
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
  let chosen: string | null = null;
  const added: string[] = [];
  for (const file of files) {
    if (file.tooLarge) {
      ctx.ui.notify(t('notify.markdownTheme.notTheme', { name: file.name }), 'warn');
      continue;
    }
    const read = parseMarkdownThemeFile(new TextDecoder().decode(file.bytes));
    if ('problem' in read) {
      ctx.ui.notify(t('notify.markdownTheme.notTheme', { name: file.name }), 'warn');
      continue;
    }
    const name = read.theme.name || file.name.replace(/(\.mdtheme)?\.json$/i, '');
    const theme = addUserMarkdownTheme(name, read.theme);
    if (!theme) {
      ctx.ui.notify(t('notify.markdownTheme.tooMany'), 'warn');
      break;
    }
    chosen = theme.id;
    added.push(theme.name);
  }
  if (chosen !== null) {
    chooseMarkdownTheme(ctx, chosen);
    ctx.ui.notify(
      added.length === 1
        ? t('notify.markdownTheme.imported', { name: added[0] })
        : t('notify.markdownTheme.importedMany', { count: added.length }),
      'info',
    );
  }
  return chosen;
}
