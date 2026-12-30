// SPDX-License-Identifier: MIT
/** Find, replace, Go to Cell, and Go to Line (`search.*`). */
import { isWorkbook } from '../../../core/editor-document';
import { cellLabel, columnLabel, parseRef } from '../../../core/formula';
import { t } from '../../i18n';
import type { Tab } from '../../state';
import type { TextLinesPort } from '../../ports/source-port';
import { hasTab, sceneOf, withTab, type CommandContext, type CommandSpec } from './types';

/**
 * "Go to Cell…": jump the selection straight to any cell reference (e.g.
 * "B12"). Unlike Move Selected Cells, this only moves the selection — it works
 * on CSV tabs too, and nothing is written to the document, so it needs no
 * history entry. A workbook also takes the name of cells.
 */
async function promptAndGoToCell(ctx: CommandContext, tab: Tab): Promise<void> {
  const doc = tab.doc;
  const validate = (text: string): string | null => {
    const at = parseRef(text.trim());
    if (!at) {
      return ctx.parts.names.cellsOf(tab, text)
        ? null
        : t(isWorkbook(doc) ? 'goToCell.error.invalidOrName' : 'goToCell.error.invalid');
    }
    if (at.row >= doc.rowCount || at.col >= doc.columnCount) {
      return t('goToCell.error.outOfBounds', {
        rows: doc.rowCount,
        cols: columnLabel(doc.columnCount - 1),
      });
    }
    return null;
  };
  const current = ctx.state.selectedRange(tab);
  const suggestion = current ? cellLabel(current.top, current.left) : 'A1';
  const answer = await ctx.ui.promptGoToCell(suggestion, validate);
  if (answer === null) {
    return;
  }
  if (validate(answer) !== null || tab.doc !== doc) {
    return;
  }
  const at = parseRef(answer.trim());
  if (at) {
    ctx.commands.gridActions?.goToCell(at.row, at.col);
  } else {
    ctx.parts.names.goTo(tab, answer);
  }
}

/** The lines of the text sheet in front, or null when there is none, or a Markdown one that shows no lines. */
function linesOf(ctx: CommandContext): TextLinesPort | null {
  return sceneOf(ctx.tab) === 'text' ? (ctx.commands.textLines?.() ?? null) : null;
}

/** Why Go to Line does not apply here, or null when no file is open. */
function noLinesReason(ctx: CommandContext): string | null {
  const scene = sceneOf(ctx.tab);
  return scene === 'none'
    ? null
    : t(scene === 'text' ? 'goToLine.formattedTooltip' : 'goToLine.onlyTextTooltip');
}

/** "Go to Line…": put the caret at the start of a line of a text sheet. Protected text too: nothing changes. */
async function promptAndGoToLine(ctx: CommandContext): Promise<void> {
  const editor = linesOf(ctx);
  if (!editor) {
    // Its key was pressed where the menu would show it disabled.
    const reason = noLinesReason(ctx);
    if (reason) {
      ctx.commands.notify(reason);
    }
    return;
  }
  const caret = editor.caret();
  // Digits typed with a Japanese input method are full-width.
  const lineIn = (text: string): number | null => {
    const digits = text.normalize('NFKC').trim();
    const line = /^\d+$/.test(digits) ? Number(digits) : 0;
    return line >= 1 && line <= caret.lines ? line : null;
  };
  const answer = await ctx.ui.promptGoToLine(caret, (text) =>
    lineIn(text) === null ? t('goToLine.error', { lines: caret.lines }) : null,
  );
  const line = answer === null ? null : lineIn(answer);
  if (line !== null) {
    editor.goToLine(line);
  }
}

export const SEARCH_COMMANDS = {
  'search.find': { enabled: hasTab, run: (ctx) => ctx.ui.openFindBar(false) },
  'search.replace': { enabled: hasTab, run: (ctx) => ctx.ui.openFindBar(true) },
  'search.findNext': { enabled: hasTab, run: (ctx) => ctx.ui.findNext(1) },
  'search.findPrev': { enabled: hasTab, run: (ctx) => ctx.ui.findNext(-1) },
  'search.goToCell': {
    ...withTab(promptAndGoToCell, (_, tab) => sceneOf(tab) !== 'text'),
    disabledReason: (ctx) => (sceneOf(ctx.tab) === 'text' ? t('goToCell.onlyCellsTooltip') : null),
  },
  'search.goToLine': {
    enabled: (ctx) => linesOf(ctx) !== null,
    disabledReason: noLinesReason,
    run: promptAndGoToLine,
  },
} satisfies Record<string, CommandSpec>;
