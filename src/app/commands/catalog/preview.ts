// SPDX-License-Identifier: MIT
/**
 * View > Preview (`view.preview`): the panel beside a Markdown, JSON or YAML
 * sheet's text, opened and closed by one command whichever of them is
 * active, so the View menu and the toolbars offer one Preview. A Markdown
 * sheet shows it beside its Markdown text only: the formatted view already
 * shows the result.
 */
import { t } from '../../i18n';
import { markdownEditorOf } from './markdown';
import { sourceEditorOf } from './source';
import type { CommandContext, CommandSpec } from './types';

/** What the preview command acts on: the active sheet's own preview, or null where there is none. */
function previewOf(ctx: CommandContext): { shown(): boolean; setShown(shown: boolean): void } | null {
  const markdown = markdownEditorOf(ctx);
  if (markdown) {
    return markdown.formatted()
      ? null
      : { shown: () => markdown.previewShown(), setShown: (shown) => markdown.setPreviewShown(shown) };
  }
  const source = sourceEditorOf(ctx);
  return source
    ? { shown: () => source.previewShown(), setShown: (shown) => source.setPreviewShown(shown) }
    : null;
}

export const PREVIEW_COMMANDS = {
  'view.preview': {
    enabled: (ctx) => previewOf(ctx) !== null,
    disabledReason: (ctx) =>
      markdownEditorOf(ctx) ? t('menu.markdown.previewTooltip') : t('menu.view.previewTooltip'),
    run: (ctx) => {
      const preview = previewOf(ctx);
      if (preview) {
        preview.setShown(!preview.shown());
        ctx.state.emit('view');
      }
    },
  },
} satisfies Record<string, CommandSpec>;
