// SPDX-License-Identifier: MIT
/** Cell formatting commands (`format.*`). */
import { t } from '../../i18n';
import { mergeBlocked, mergeCells, unmergeBlocked, unmergeCells } from '../merged-cells';
import { promptRowHeight } from '../row-height';
import type { AppState, Tab } from '../../state';
import { xlsxViewOf } from '../../state/xlsx-view';
import { cellsOrMarkdown, markdownMark } from './markdown';
import { hasCellSelection, hasSelection, sceneOf, type CommandContext, type CommandSpec } from './types';

/**
 * Why cell formatting does not apply here, or null when it does. Formatting
 * needs an RSF sheet of cells: a CSV has none (and, unlike sort/filter, no
 * dialog to run and explain the conversion from — toggling Bold there would
 * silently do nothing), a Markdown/JSON/YAML/text sheet has no cells, grid
 * paper's squares take no formatting, and picked shapes are formatted in
 * their own panel rather than the cell under them.
 */
export function formattingBlocked(ctx: CommandContext): string | null {
  switch (sceneOf(ctx.tab)) {
    case 'none':
      return null;
    case 'csv':
      return t('menu.format.csvOnlyTooltip');
    case 'text':
      return t('menu.format.textSheetTooltip');
    case 'paper':
      return t('menu.format.paperTooltip');
    case 'grid':
      return ctx.tab && ctx.state.objectSelection.selected(ctx.tab).length > 0
        ? t('menu.format.objectsTooltip')
        : null;
  }
}

/** A cell-formatting command: enabled only on selected cells of an RSF sheet of cells (see {@link formattingBlocked}). */
export function workbookFormatting(run: CommandSpec['run']): CommandSpec {
  return {
    enabled: (ctx) => sceneOf(ctx.tab) === 'grid' && hasSelection(ctx) && formattingBlocked(ctx) === null,
    disabledReason: formattingBlocked,
    run,
  };
}

/** A cell-formatting command that the selection itself can rule out: `blocked` says why. */
function onCells(
  blocked: (state: AppState, tab: Tab) => string | null,
  run: CommandSpec['run'],
): CommandSpec {
  const cells = workbookFormatting(run);
  const reason = ({ state, tab }: CommandContext): string | null => tab && blocked(state, tab);
  return {
    enabled: (ctx) => cells.enabled?.(ctx) === true && reason(ctx) === null,
    disabledReason: (ctx) => formattingBlocked(ctx) ?? reason(ctx),
    run,
  };
}

/**
 * Bold or Italic: on the selected cells, or on the selected text of a
 * Markdown sheet's formatted view (the same Format menu item and toolbar
 * button in both).
 */
const mark = (kind: 'strong' | 'em', cells: CommandSpec): CommandSpec =>
  cellsOrMarkdown(cells, markdownMark(kind));

/** An ellipsis at the edge of the cell, which a `.xlsx` file has nowhere to keep. */
const cellEllipsis = workbookFormatting(({ tab, parts }) => tab && parts.format.setLongText(tab, 'ellipsis'));
const textEllipsis: CommandSpec = {
  ...cellEllipsis,
  enabled: (ctx) => !xlsxViewOf(ctx.tab?.doc) && (cellEllipsis.enabled?.(ctx) ?? true),
  disabledReason: (ctx) =>
    xlsxViewOf(ctx.tab?.doc)
      ? t('menu.format.textEllipsisTooltip')
      : (cellEllipsis.disabledReason?.(ctx) ?? null),
};

export const FORMAT_COMMANDS = {
  'format.bold': mark(
    'strong',
    workbookFormatting(({ tab, commands }) => tab && commands.toggleBold(tab)),
  ),
  'format.italic': mark(
    'em',
    workbookFormatting(({ tab, commands }) => tab && commands.toggleItalic(tab)),
  ),
  'format.underline': workbookFormatting(({ tab, commands }) => tab && commands.toggleUnderline(tab)),
  'format.strikethrough': workbookFormatting(({ tab, parts }) => tab && parts.format.toggleStrike(tab)),
  'format.doubleUnderline': workbookFormatting(
    ({ tab, parts }) => tab && parts.format.toggleDoubleUnderline(tab),
  ),
  'format.superscript': workbookFormatting(
    ({ tab, parts }) => tab && parts.format.toggleScript(tab, 'super'),
  ),
  'format.subscript': workbookFormatting(({ tab, parts }) => tab && parts.format.toggleScript(tab, 'sub')),
  'format.textLayout': workbookFormatting(({ tab, parts }) => tab && parts.format.promptTextLayout(tab)),
  'format.textOverflow': workbookFormatting(({ tab, parts }) => tab && parts.format.setLongText(tab, 'cut')),
  'format.textEllipsis': textEllipsis,
  'format.textWrap': workbookFormatting(({ tab, parts }) => tab && parts.format.setLongText(tab, 'wrap')),
  'format.alignLeft': workbookFormatting(
    ({ tab, commands }) => tab && commands.setHorizontalAlign(tab, 'left'),
  ),
  'format.alignCenter': workbookFormatting(
    ({ tab, commands }) => tab && commands.setHorizontalAlign(tab, 'center'),
  ),
  'format.alignRight': workbookFormatting(
    ({ tab, commands }) => tab && commands.setHorizontalAlign(tab, 'right'),
  ),
  'format.alignTop': workbookFormatting(({ tab, parts }) => tab && parts.format.setVerticalAlign(tab, 'top')),
  'format.alignMiddle': workbookFormatting(
    ({ tab, parts }) => tab && parts.format.setVerticalAlign(tab, 'middle'),
  ),
  'format.alignBottom': workbookFormatting(
    ({ tab, parts }) => tab && parts.format.setVerticalAlign(tab, 'bottom'),
  ),
  'format.rowHeight': workbookFormatting(({ tab, state, ui }) => tab && promptRowHeight(state, ui, tab)),
  'format.mergeCells': onCells(mergeBlocked, ({ tab, state, ui }) => tab && mergeCells(state, ui, tab)),
  'format.unmergeCells': onCells(unmergeBlocked, ({ tab, state, ui }) => tab && unmergeCells(state, ui, tab)),
  'format.textColor': workbookFormatting(({ tab, commands }) => tab && commands.promptTextColor(tab)),
  'format.backgroundColor': workbookFormatting(
    ({ tab, commands }) => tab && commands.promptBackgroundColor(tab),
  ),
  'format.borders': workbookFormatting(({ tab, commands }) => tab && commands.promptBorders(tab)),
  'format.font': workbookFormatting(({ tab, commands }) => tab && commands.promptFont(tab)),
  'format.numberFormat': workbookFormatting(({ tab, commands }) => tab && commands.promptNumberFormat(tab)),
  'format.clear': workbookFormatting(({ tab, commands }) => tab && commands.clearFormatting(tab)),
  'format.presetNumber': workbookFormatting(
    ({ tab, parts }) => tab && parts.format.applyNumberPreset(tab, 'number'),
  ),
  'format.presetCurrency': workbookFormatting(
    ({ tab, parts }) => tab && parts.format.applyNumberPreset(tab, 'currency'),
  ),
  'format.presetPercent': workbookFormatting(
    ({ tab, parts }) => tab && parts.format.applyNumberPreset(tab, 'percent'),
  ),
  // Stays clickable on a CSV tab: running it explains that it needs an RSF
  // spreadsheet document and offers to convert right there.
  'format.conditionalFormatting': {
    enabled: hasCellSelection,
    run: ({ tab, commands }) => tab && commands.conditionalFormatDialog(tab),
  },
} satisfies Record<string, CommandSpec>;
