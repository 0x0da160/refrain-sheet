// SPDX-License-Identifier: MIT
/**
 * Copying out of the Markdown sheet and how wide it is shown (`markdown.copyAs`,
 * `markdown.textWidth`, `markdown.tableView`). Each asks in a small list first.
 * None of them changes the document, so they work in a protected file too. The
 * widths are kept in this browser (`../markdown-theme.ts`).
 */
import { parseMarkdown, type MarkdownBlock } from '../../core/markdown';
import { blocksToBacklog } from '../../core/markdown/backlog';
import { copiedAsFormatted } from '../../core/markdown/formatted-copy';
import type { MarkdownTextWidth } from '../../core/markdown/theme';
import { writeClipboard } from '../clipboard-write';
import { t } from '../i18n';
import {
  getMarkdownTableView,
  getMarkdownTextWidth,
  getMarkdownTheme,
  setMarkdownTableView,
  setMarkdownTextWidth,
} from '../markdown-theme';
import type { MarkdownEditorPort } from '../ports/markdown-port';
import type { MarkdownCopyChoice } from '../ports/ui-port';
import type { CommandContext } from './catalog/types';

/** What the clipboard gets for `blocks`, written in the source as `source`. */
function copyOf(
  format: MarkdownCopyChoice['format'],
  blocks: readonly MarkdownBlock[],
  source: string,
): { text: string; html: string | null } {
  switch (format) {
    case 'formatted':
      return copiedAsFormatted(blocks);
    case 'markdown':
      return { text: source, html: null };
    case 'backlog':
      return { text: blocksToBacklog(blocks), html: null };
  }
}

/** Edit > Copy As > Copy Table or Document As…: the picked block, or the whole document, to the clipboard. */
export async function copyMarkdownAs(ctx: CommandContext, editor: MarkdownEditorPort): Promise<void> {
  const picked = editor.pickedBlock();
  const isTable = picked?.block.type === 'table';
  const choice = await ctx.ui.chooseMarkdownCopy(picked && (isTable ? 'table' : 'text'));
  if (choice === null) {
    return;
  }
  const { scope, format } = choice;
  const source = editor.source();
  const { text, html } =
    scope === 'block' && picked
      ? copyOf(format, [picked.block], picked.source)
      : copyOf(format, parseMarkdown(source), source);
  try {
    await writeClipboard(ctx.dom, text, html);
  } catch {
    ctx.ui.notify(t('notify.clipboardBlocked'), 'warn');
    return;
  }
  const what = scope === 'document' ? 'document' : isTable ? 'table' : 'block';
  ctx.ui.notify(t(`notify.markdownCopied.${what}.${format}`), 'info');
}

/** Show the Markdown sheet's text at `width`, and remember it. */
export function showMarkdownTextWidth(editor: MarkdownEditorPort | null, width: MarkdownTextWidth): void {
  setMarkdownTextWidth(width);
  const theme = getMarkdownTheme();
  editor?.applyTheme(theme.id, theme);
}

/** View > Markdown > Text Width…. */
export async function chooseMarkdownTextWidth(
  ctx: CommandContext,
  editor: MarkdownEditorPort,
): Promise<void> {
  const width = await ctx.ui.chooseMarkdownTextWidth(getMarkdownTextWidth());
  if (width !== null) {
    showMarkdownTextWidth(editor, width);
  }
}

/** View > Markdown > Table View…. */
export async function chooseMarkdownTableView(
  ctx: CommandContext,
  editor: MarkdownEditorPort,
): Promise<void> {
  const canEnlarge = editor.pickedBlock()?.block.type === 'table';
  const view = await ctx.ui.chooseMarkdownTableView(getMarkdownTableView(), canEnlarge);
  if (view === 'enlarge') {
    editor.enlargeTable();
  } else if (view !== null) {
    setMarkdownTableView(view);
    editor.refreshTables();
  }
}
