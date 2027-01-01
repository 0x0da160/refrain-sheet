// SPDX-License-Identifier: MIT
/**
 * Choosing a Markdown display theme and the line spacing it is shown at
 * (`markdown.theme.*`, `markdown.lineSpacing`). The themes are
 * `src/core/markdown/theme.ts`; the choice is kept by `../markdown-theme.ts`.
 */
import type { BuiltInMarkdownTheme } from '../../core/markdown/theme';
import { getMarkdownLineSpacing, setMarkdownLineSpacing, setMarkdownThemeId } from '../markdown-theme';
import type { CommandContext } from './catalog/types';

/** Choose theme `id` and show it in the Markdown sheet's views. */
export function chooseMarkdownTheme(ctx: CommandContext, id: BuiltInMarkdownTheme): void {
  setMarkdownThemeId(id);
  ctx.commands.markdownEditor?.applyTheme();
  ctx.state.emit('view');
}

/** Ask for the line spacing and show the Markdown sheet's views at it, in the theme they have now. */
export async function chooseMarkdownLineSpacing(ctx: CommandContext): Promise<void> {
  const spacing = await ctx.ui.chooseMarkdownLineSpacing(getMarkdownLineSpacing());
  if (spacing === null) {
    return;
  }
  setMarkdownLineSpacing(spacing);
  ctx.commands.markdownEditor?.applyTheme();
}
