// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's own commands (`markdown.*`): show the formatted view
 * or the Markdown text and choose the display theme, the line spacing and how
 * wide the text and its tables are (View > Markdown), copy a block or the
 * document in another form (Edit > Copy As, see `../markdown-view.ts`),
 * change the kind of a paragraph, make a bulleted list and mark code (Format
 * > Markdown), add a link or a table (Insert > Link… and Table), and add or
 * delete the rows and columns of a table (also Insert > Rows & Columns,
 * whose commands act on the cells of the other sheets, see `./sheet.ts`); and
 * edit, export and import display themes (`../markdown-themes.ts`). They act
 * on the active Markdown sheet's editor through `Commands.markdownEditor`
 * (`../../ports/markdown-port.ts`); Bold and Italic are the shared
 * `format.bold`/`format.italic` (see `./format.ts`), and the preview is the
 * shared `view.preview` (see `./preview.ts`). The Markdown toolbar is built
 * from these (design system D-52).
 */
import { isWorkbook } from '../../../core/editor-document';
import { canEditTable, type MarkdownTableEdit } from '../../../core/markdown/table-edit';
import { BUILT_IN_MARKDOWN_THEMES, type BuiltInMarkdownTheme } from '../../../core/markdown/theme';
import {
  chooseMarkdownLineSpacing,
  chooseMarkdownTheme,
  exportMarkdownTheme,
  importMarkdownThemes,
} from '../markdown-themes';
import { chooseMarkdownTableView, chooseMarkdownTextWidth, copyMarkdownAs } from '../markdown-view';
import { isPhoneWidth } from '../../phone-layout';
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

/** What a command needs of the caret: nothing, a paragraph that has a kind, text that takes marks and links, or a cell of a table. */
type CaretNeed = 'none' | 'block' | 'text' | 'table';

function caretBlocked(editor: MarkdownEditorPort | null, need: CaretNeed): string | null {
  if (need === 'block' && editor?.blockKind() === null) {
    return t('menu.markdown.noBlockTooltip');
  }
  if (need === 'table' && !editor?.tablePlace()) {
    return t('menu.markdown.noTableTooltip');
  }
  return need === 'text' && editor?.caretInText() === false ? t('menu.markdown.noTextTooltip') : null;
}

/**
 * A command that changes the selected text, paragraph or table of the
 * formatted view; `refused` says why it cannot be done just there.
 */
function markdownEdit(
  run: (editor: MarkdownEditorPort, ctx: CommandContext) => unknown,
  need: CaretNeed = 'none',
  refused: (editor: MarkdownEditorPort) => string | null = () => null,
): CommandSpec {
  const blocked = (ctx: CommandContext): string | null => {
    const editor = markdownEditorOf(ctx);
    return markdownEditBlocked(ctx) ?? caretBlocked(editor, need) ?? (editor && refused(editor));
  };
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

/**
 * A row or column added or deleted: `cells` does it to a sheet of cells; on a
 * Markdown sheet it is done to the table that the caret is in.
 */
export function cellsOrMarkdownTable(edit: MarkdownTableEdit, cells: CommandSpec): CommandSpec {
  const inTable = markdownEdit(
    (editor) => editor.editTable(edit),
    'table',
    (editor) => {
      const place = editor.tablePlace();
      return place && !canEditTable(edit, place) ? t('menu.markdown.lastLineTooltip') : null;
    },
  );
  return cellsOrMarkdown(cells, inTable);
}

/** A command that does `cells` to a sheet of cells and `markdown` to a Markdown sheet: the same menu item and toolbar button in both. */
export function cellsOrMarkdown(cells: CommandSpec, markdown: CommandSpec): CommandSpec {
  const pick = (ctx: CommandContext): CommandSpec =>
    sceneOfDocument(ctx.tab?.doc) === 'markdown' ? markdown : cells;
  return {
    enabled: (ctx) => pick(ctx).enabled?.(ctx) ?? true,
    disabledReason: (ctx) => pick(ctx).disabledReason?.(ctx) ?? null,
    run: (ctx) => pick(ctx).run(ctx),
  };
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

/** One of {@link markdownView}'s that some views cannot do: `refused` says why, or null when this one can. */
function markdownViewUnless(
  refused: (editor: MarkdownEditorPort) => string | null,
  run: (editor: MarkdownEditorPort, ctx: CommandContext) => Promise<void>,
): CommandSpec {
  const blocked = (ctx: CommandContext): string | null => {
    const editor = markdownEditorOf(ctx);
    return editor ? refused(editor) : t('menu.markdown.onlyMarkdownTooltip');
  };
  return {
    enabled: (ctx) => blocked(ctx) === null,
    disabledReason: blocked,
    run: async (ctx) => {
      const editor = markdownEditorOf(ctx);
      if (editor && blocked(ctx) === null) {
        await run(editor, ctx);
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
  'markdown.table': markdownEdit((editor) => editor.insertTable(3, 2)),
  'markdown.rowsAndColumns': markdownEdit(async (editor, ctx) => {
    const place = editor.tablePlace();
    const edit = place && (await ctx.ui.chooseMarkdownTableEdit(place));
    if (edit) {
      editor.editTable(edit);
    }
  }, 'table'),
  ...THEME_COMMANDS,
  'markdown.lineSpacing': markdownView((_editor, ctx) => chooseMarkdownLineSpacing(ctx)),
  // A phone has no room to spare beside the text, so every width would look the same there.
  'markdown.textWidth': markdownViewUnless(
    () => (isPhoneWidth() ? t('menu.markdown.textWidthPhoneTooltip') : null),
    (editor, ctx) => chooseMarkdownTextWidth(ctx, editor),
  ),
  'markdown.tableView': markdownViewUnless(
    (editor) => (editor.formatted() ? null : t('menu.markdown.formattedViewTooltip')),
    (editor, ctx) => chooseMarkdownTableView(ctx, editor),
  ),
  'markdown.copyAs': markdownViewUnless(
    () => null,
    (editor, ctx) => copyMarkdownAs(ctx, editor),
  ),
  // The editor shows each change in the Markdown sheet, so it needs one; the
  // theme files hold only this browser's themes, so they move from any sheet
  // (the editor's own buttons keep working when another tab comes up).
  'markdown.themeEditor': markdownView((editor) => editor.editThemes()),
  'markdown.exportTheme': { once: true, run: (ctx) => exportMarkdownTheme(ctx) },
  'markdown.importTheme': { once: true, run: (ctx) => importMarkdownThemes(ctx) },
} satisfies Record<string, CommandSpec>;
