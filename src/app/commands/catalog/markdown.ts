// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's own commands (`markdown.*`): show the formatted view
 * or the Markdown text and choose the display theme and line spacing (View > Markdown),
 * change the kind of a paragraph, make a bulleted list and mark code (Format
 * > Markdown), and add a link or a table (Insert > Link… and Table); and
 * edit, export and import display themes (`../markdown-themes.ts`). They act
 * on the active Markdown sheet's editor through `Commands.markdownEditor`
 * (`../../ports/markdown-port.ts`); Bold and Italic are the shared
 * `format.bold`/`format.italic` (see `./format.ts`), and the preview is the
 * shared `view.preview` (see `./preview.ts`). The Markdown toolbar is built
 * from these (design system D-52).
 */
import { isWorkbook } from '../../../core/editor-document';
import { BUILT_IN_MARKDOWN_THEMES, type BuiltInMarkdownTheme } from '../../../core/markdown/theme';
import {
  chooseMarkdownLineSpacing,
  chooseMarkdownTheme,
  exportMarkdownTheme,
  importMarkdownThemes,
} from '../markdown-themes';
import { t } from '../../i18n';
import { sceneOfDocument } from '../../scene';
import type { MarkdownEditorPort, MarkdownMark } from '../../ports/markdown-port';
import type { CommandContext, CommandSpec } from './types';

/** The active Markdown sheet's editor, or null when no Markdown sheet is active. */
export function markdownEditorOf(ctx: CommandContext): MarkdownEditorPort | null {
  return sceneOfDocument(ctx.tab?.doc) === 'markdown' ? ctx.commands.markdownEditor : null;
}

/** Whether the active sheet can be changed: not a protected file, not a locked sheet. */
function editable(ctx: CommandContext): boolean {
  const doc = ctx.tab?.doc;
  return ctx.tab !== null && !ctx.tab.readOnly && !(isWorkbook(doc) && doc.activeSheet.locked);
}

/**
 * Why a command that changes the Markdown text does not apply here, or null
 * when it does: it needs a Markdown sheet, one that can be changed, shown in
 * its formatted view (in the Markdown text, the marks are typed as they are).
 */
function markdownEditBlocked(ctx: CommandContext): string | null {
  if (sceneOfDocument(ctx.tab?.doc) !== 'markdown') {
    return t('menu.markdown.onlyMarkdownTooltip');
  }
  if (!editable(ctx)) {
    return t('menu.markdown.readOnlyTooltip');
  }
  return markdownEditorOf(ctx)?.formatted() ? null : t('menu.markdown.sourceTooltip');
}

/** What a command needs of the caret: nothing, a paragraph that has a kind, or text that takes marks and links. */
type CaretNeed = 'none' | 'block' | 'text';

function caretBlocked(editor: MarkdownEditorPort | null, need: CaretNeed): string | null {
  if (need === 'block' && editor?.blockKind() === null) {
    return t('menu.markdown.noBlockTooltip');
  }
  return need === 'text' && editor?.caretInText() === false ? t('menu.markdown.noTextTooltip') : null;
}

/** A command that changes the selected text or paragraph of the formatted view. */
function markdownEdit(
  run: (editor: MarkdownEditorPort, ctx: CommandContext) => unknown,
  need: CaretNeed = 'none',
): CommandSpec {
  const blocked = (ctx: CommandContext): string | null =>
    markdownEditBlocked(ctx) ?? caretBlocked(markdownEditorOf(ctx), need);
  return {
    enabled: (ctx) => blocked(ctx) === null,
    disabledReason: blocked,
    run: (ctx) => {
      const editor = markdownEditorOf(ctx);
      if (editor && blocked(ctx) === null) {
        return Promise.resolve(run(editor, ctx)).then(() => ctx.state.emit('view'));
      }
      return undefined;
    },
  };
}

/** A mark (bold, italic, code) toggled on the selected text of the formatted view. */
export function markdownMark(mark: MarkdownMark): CommandSpec {
  return markdownEdit((editor) => editor.toggleMark(mark), 'text');
}

/** A command about how the Markdown sheet is shown: needs a Markdown sheet, nothing more. */
function markdownView(run: (editor: MarkdownEditorPort, ctx: CommandContext) => unknown): CommandSpec {
  return {
    enabled: (ctx) => markdownEditorOf(ctx) !== null,
    disabledReason: () => t('menu.markdown.onlyMarkdownTooltip'),
    run: (ctx) => {
      const editor = markdownEditorOf(ctx);
      if (editor) {
        void run(editor, ctx);
        ctx.state.emit('view');
      }
    },
  };
}

function theme(choice: BuiltInMarkdownTheme): CommandSpec {
  return markdownView((_editor, ctx) => chooseMarkdownTheme(ctx, choice));
}

const THEME_COMMANDS = Object.fromEntries(
  BUILT_IN_MARKDOWN_THEMES.map((choice) => [`markdown.theme.${choice}`, theme(choice)]),
) as Record<`markdown.theme.${BuiltInMarkdownTheme}`, CommandSpec>;

export const MARKDOWN_COMMANDS = {
  'markdown.formatted': markdownView((editor) => editor.setFormatted(true)),
  'markdown.source': markdownView((editor) => editor.setFormatted(false)),
  'markdown.blockKind': markdownEdit(async (editor, ctx) => {
    const kind = await ctx.ui.chooseMarkdownBlockKind(editor.blockKind());
    if (kind) {
      editor.setBlockKind(kind);
    }
  }, 'block'),
  'markdown.bulletList': markdownEdit(
    (editor) => editor.setBlockKind(editor.blockKind() === 'bullets' ? 'paragraph' : 'bullets'),
    'block',
  ),
  'markdown.code': markdownMark('code'),
  'markdown.link': markdownEdit(async (editor, ctx) => {
    const current = editor.beginLink();
    if (current !== null) {
      editor.endLink(await ctx.ui.chooseMarkdownLink(current));
    }
  }, 'text'),
  'markdown.table': markdownEdit((editor) =>
    editor.insertTable(
      [1, 2, 3].map((n) => t('menu.markdown.tableColumn', { n })),
      2,
    ),
  ),
  ...THEME_COMMANDS,
  'markdown.lineSpacing': markdownView((_editor, ctx) => chooseMarkdownLineSpacing(ctx)),
  // The editor shows each change in the Markdown sheet, so it needs one; the
  // theme files hold only this browser's themes, so they move from any sheet
  // (the editor's own buttons keep working when another tab comes up).
  'markdown.themeEditor': markdownView((editor) => editor.editThemes()),
  'markdown.exportTheme': { run: (ctx) => exportMarkdownTheme(ctx) },
  'markdown.importTheme': { run: (ctx) => importMarkdownThemes(ctx) },
} satisfies Record<string, CommandSpec>;
