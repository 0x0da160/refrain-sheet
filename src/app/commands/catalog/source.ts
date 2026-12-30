// SPDX-License-Identifier: MIT
/**
 * The JSON and YAML sheets' own commands (`source.*`, Format > JSON and
 * YAML): indent the text the standard way, check its syntax, and format it
 * automatically on leaving the editor (a setting kept in the file); and show
 * a JSON file as a table (`FileOpening.editJsonAsTable`). The others act
 * on the active sheet's editor through `Commands.sourceEditors`
 * (`../../ports/source-port.ts`); the preview is the shared `view.preview` (see
 * `./preview.ts`). The data toolbar is built from these (design system D-52).
 */
import { KEEP_SAVE_OPTIONS } from '../../../core/csv/serializer';
import { isWorkbook } from '../../../core/editor-document';
import { t } from '../../i18n';
import type { DataSheetKind, SourceSheetPort } from '../../ports/source-port';
import { changeSetting, formatWithoutSettings } from './sheet';
import { linesOf, type CommandContext, type CommandSpec } from './types';

/** The kind of the active sheet when its text is data (JSON or YAML), else null. */
function dataKindOf(ctx: CommandContext): DataSheetKind | null {
  const doc = ctx.tab?.doc;
  if (!isWorkbook(doc)) {
    return null;
  }
  const kind = doc.activeSheet.kind;
  return kind === 'json' || kind === 'yaml' ? kind : null;
}

/** The active JSON or YAML sheet's editor, or null when neither is active. */
export function sourceEditorOf(ctx: CommandContext): SourceSheetPort | null {
  const kind = dataKindOf(ctx);
  return kind === null ? null : (ctx.commands.sourceEditors[kind] ?? null);
}

const onlyData = (): string => t('menu.source.onlyDataTooltip');

/** A command that needs a JSON or YAML sheet, nothing more. */
function sourceCommand(run: (editor: SourceSheetPort, ctx: CommandContext) => void): CommandSpec {
  return {
    enabled: (ctx) => sourceEditorOf(ctx) !== null,
    disabledReason: onlyData,
    run: (ctx) => {
      const editor = sourceEditorOf(ctx);
      if (editor) {
        run(editor, ctx);
      }
    },
  };
}

/**
 * Why the file cannot be changed here, or null: a protected file refuses
 * every change, a locked sheet only changes to its text (`sheetToo`).
 */
function readOnlyReason(ctx: CommandContext, sheetToo: boolean): string | null {
  const doc = ctx.tab?.doc;
  const locked = isWorkbook(doc) && doc.activeSheet.locked;
  if (sheetToo) {
    return ctx.tab?.readOnly || locked ? t('menu.source.readOnlyTooltip') : null;
  }
  return ctx.tab?.readOnly ? t('menu.source.protectedTooltip') : null;
}

/** Why the characters and lines of the text in front cannot be changed, or null when they can. */
export function textReason(ctx: CommandContext): string | null {
  return linesOf(ctx) === null ? t('menu.markdown.textViewTooltip') : readOnlyReason(ctx, true);
}

/**
 * A command that changes the file: it also needs one that can be changed.
 * `sheetToo`: a locked sheet refuses it too, not only a protected file.
 */
function sourceChange(
  run: (editor: SourceSheetPort, ctx: CommandContext) => void,
  sheetToo: boolean,
): CommandSpec {
  const blocked = (ctx: CommandContext): string | null =>
    sourceEditorOf(ctx) === null ? onlyData() : readOnlyReason(ctx, sheetToo);
  return {
    enabled: (ctx) => blocked(ctx) === null,
    disabledReason: blocked,
    run: (ctx) => {
      const editor = sourceEditorOf(ctx);
      if (editor && blocked(ctx) === null) {
        run(editor, ctx);
      }
    },
  };
}

/** Whether the tab holds a JSON file as text: one a table can be made of, unlike a JSON sheet in a spreadsheet file. */
const isJsonFile = (ctx: CommandContext): boolean => ctx.tab?.textFile?.kind === 'json';

export const SOURCE_COMMANDS = {
  // The table takes the place of the text, so what follows is saved into the same file.
  'source.editAsTable': {
    enabled: isJsonFile,
    disabledReason: () => t('menu.source.onlyJsonFileTooltip'),
    run: async (ctx) => {
      const { tab, commands, parts } = ctx;
      if (tab && isJsonFile(ctx)) {
        await parts.fileIo.opening.editJsonAsTable(tab, () => commands.save(tab, KEEP_SAVE_OPTIONS));
      }
    },
  },
  'source.format': sourceChange((editor) => editor.format(), true),
  'source.checkSyntax': sourceCommand((editor, ctx) => {
    if (editor.checkSyntax()) {
      ctx.commands.notify(
        t(dataKindOf(ctx) === 'yaml' ? 'sourceCheck.validYaml' : 'sourceCheck.validJson'),
        'info',
      );
    }
  }),
  // A setting kept in the file, not an edit of its text: a locked sheet
  // still allows it, and it is not undone with the text.
  'source.autoFormat': sourceChange((_editor, ctx) => {
    const { tab } = ctx;
    const doc = tab?.doc;
    if (tab && isWorkbook(doc)) {
      const on = !doc.autoFormatSource;
      changeSetting(ctx, tab, doc, () => doc.setAutoFormatSource(on));
      if (on && formatWithoutSettings(tab) !== null) {
        ctx.ui.notify(t('notify.autoFormatUntilClosed'), 'info');
      }
    }
  }, false),
} satisfies Record<string, CommandSpec>;
