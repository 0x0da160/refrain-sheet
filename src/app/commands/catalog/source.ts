// SPDX-License-Identifier: MIT
/**
 * The JSON and YAML sheets' own commands (`source.*`, Format > JSON and
 * YAML): indent the text the standard way, check its syntax, format it
 * automatically on leaving the editor (a setting kept in the file), and open
 * the preview. They act on the active sheet's editor through
 * `Commands.sourceEditors` (`../source-port.ts`). The data toolbar is built
 * from these (design system D-52).
 */
import { isWorkbook } from '../../../core/editor-document';
import { t } from '../../i18n';
import type { DataSheetKind, SourceSheetPort } from '../source-port';
import type { CommandContext, CommandSpec } from './types';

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
function sourceEditorOf(ctx: CommandContext): SourceSheetPort | null {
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

export const SOURCE_COMMANDS = {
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
    const doc = ctx.tab?.doc;
    if (isWorkbook(doc)) {
      doc.setAutoFormatSource(!doc.autoFormatSource);
      ctx.state.emit('doc');
    }
  }, false),
  'source.preview': sourceCommand((editor, ctx) => {
    editor.setPreviewShown(!editor.previewShown());
    ctx.state.emit('view');
  }),
} satisfies Record<string, CommandSpec>;
