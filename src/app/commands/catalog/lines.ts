// SPDX-License-Identifier: MIT
/**
 * Edit > Lines (`lines.*`): moving, duplicating and deleting the lines of a
 * text sheet, making them comments, sorting them, removing the ones that
 * repeat and the blanks at their ends, changing their indentation, and
 * numbering them. The text's editor makes the change (`TextLinesPort`), as one step of Undo.
 */
import { isWorkbook } from '../../../core/editor-document';
import { t } from '../../i18n';
import type { LineEdit, LinesEdited } from '../../ports/source-port';
import { textReason } from './source';
import { linesOf, sceneOf, type CommandContext, type CommandSpec } from './types';

/** Why the lines cannot be edited here, or null when they can. */
function blocked(ctx: CommandContext): string | null {
  return sceneOf(ctx.tab) === 'text' ? textReason(ctx) : t('lines.onlyTextTooltip');
}

const isMarkdown = ({ tab }: CommandContext): boolean =>
  isWorkbook(tab?.doc) && tab.doc.activeSheet.kind === 'markdown';

/** A command that runs `edit`; `report` words what it came to, for an edit that is not plain to see. */
function lineCommand(edit: LineEdit, report?: (done: LinesEdited) => string): CommandSpec {
  const reason = (ctx: CommandContext): string | null =>
    blocked(ctx) ??
    (edit === 'toggleComment' && linesOf(ctx)?.hasComments === false ? t('lines.noCommentsTooltip') : null);
  return {
    enabled: (ctx) => reason(ctx) === null,
    disabledReason: reason,
    run: (ctx) => {
      if (reason(ctx) !== null) {
        return;
      }
      const done = linesOf(ctx)?.editLines(edit, isMarkdown(ctx));
      if (done && report) {
        ctx.commands.notify(report(done));
      }
    },
  };
}

const number = (n: number): string => n.toLocaleString('en-US');

const sorted = ({ lines }: LinesEdited): string =>
  lines > 0 ? t('lines.sorted', { n: number(lines) }) : t('lines.alreadySorted');

const withoutRepeats = ({ lines }: LinesEdited): string =>
  lines > 0 ? t('lines.duplicatesRemoved', { n: number(lines) }) : t('lines.noDuplicates');

function trimmed({ lines, kept }: LinesEdited): string {
  if (lines === 0) {
    return kept > 0 ? t('lines.onlyBreaks', { kept: number(kept) }) : t('lines.nothingToTrim');
  }
  return kept > 0
    ? t('lines.trimmedButBreaks', { n: number(lines), kept: number(kept) })
    : t('lines.trimmed', { n: number(lines) });
}

/**
 * Asks how the text is indented, and indents it so from now on. A protected
 * text only shows its tabs in another width.
 */
async function changeIndentation(ctx: CommandContext): Promise<void> {
  const editor = linesOf(ctx);
  const doc = ctx.tab?.doc;
  if (!editor || !isWorkbook(doc) || doc.activeSheet.kind === 'grid') {
    return;
  }
  const choice = await ctx.ui.chooseIndentation({
    current: editor.indentation,
    kind: doc.activeSheet.kind,
    readOnly: textReason(ctx) !== null,
  });
  if (choice) {
    const lines = editor.changeIndentation(choice.indentation, choice.convert);
    ctx.state.emit('view');
    if (choice.convert) {
      ctx.commands.notify(
        lines > 0 ? t('indentation.changed', { n: number(lines) }) : t('indentation.unchanged'),
      );
    }
  }
}

/** Asks what to count from, and puts a number at each cursor, or at the start of each line selected. */
async function insertNumbers(ctx: CommandContext): Promise<void> {
  const editor = linesOf(ctx);
  if (!editor || blocked(ctx) !== null) {
    return;
  }
  const places = editor.numberPlaces();
  if (places.count < 2) {
    ctx.commands.notify(t('numbers.onePlace'));
    return;
  }
  const texts = await ctx.ui.chooseNumbers(places);
  if (texts) {
    editor.insertAtPlaces(texts);
  }
}

export const LINE_COMMANDS = {
  'lines.moveUp': lineCommand('moveUp'),
  'lines.moveDown': lineCommand('moveDown'),
  'lines.duplicate': lineCommand('duplicate'),
  'lines.delete': lineCommand('delete'),
  'lines.toggleComment': lineCommand('toggleComment'),
  'lines.sortAscending': lineCommand('sortAscending', sorted),
  'lines.sortDescending': lineCommand('sortDescending', sorted),
  'lines.removeDuplicates': lineCommand('removeDuplicates', withoutRepeats),
  'lines.trimEnds': lineCommand('trimEnds', trimmed),
  'lines.indentation': {
    enabled: (ctx) => linesOf(ctx) !== null,
    disabledReason: (ctx) =>
      linesOf(ctx)
        ? null
        : t(sceneOf(ctx.tab) === 'text' ? 'menu.markdown.textViewTooltip' : 'lines.onlyTextTooltip'),
    run: changeIndentation,
  },
  'lines.numbers': {
    enabled: (ctx) => blocked(ctx) === null,
    disabledReason: blocked,
    run: insertNumbers,
  },
} satisfies Record<string, CommandSpec>;
