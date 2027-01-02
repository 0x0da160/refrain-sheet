// SPDX-License-Identifier: MIT
/**
 * The commands that act on cells, and so have nothing to act on in a Markdown,
 * JSON, YAML or text sheet. They are off there and say why, rather than run
 * and do nothing (D-121). What works on all the sheets of a file, such as
 * Recalculate, stays on while any of them has cells.
 */
import { isWorkbook } from '../../../core/editor-document';
import { t } from '../../i18n';
import { hasSaveOptions } from '../../table-format';
import { sceneOf, type CommandContext, type CommandSpec } from './types';

const noCellsInFront = ({ tab }: CommandContext): boolean => sceneOf(tab) === 'text';

const noCellsInFile = ({ tab }: CommandContext): boolean =>
  tab !== null && isWorkbook(tab.doc) && tab.doc.sheets.every(({ kind }) => kind !== 'grid');

/** A Markdown, JSON, YAML or text file, as long as Save writes it back: it keeps nothing about a sheet. */
const keepsOnlyText = ({ tab }: CommandContext): boolean =>
  tab !== null && tab.textFile !== null && hasSaveOptions(tab);

type Lacks = (ctx: CommandContext) => boolean;

function offWhere(lacks: Lacks, reason: string): <T extends CommandSpec>(spec: T) => T {
  return (spec) => ({
    ...spec,
    enabled: (ctx: CommandContext) => !lacks(ctx) && (spec.enabled?.(ctx) ?? true),
    disabledReason: (ctx: CommandContext) => (lacks(ctx) ? t(reason) : (spec.disabledReason?.(ctx) ?? null)),
  });
}

/** `spec` for the cells of the sheet in front. */
export const onCells = offWhere(noCellsInFront, 'menu.textSheetTooltip');

/** `spec` for a file any sheet of which has cells. */
export const inFileWithCells = offWhere(noCellsInFile, 'menu.noCellsInFileTooltip');

/** `spec` for what a file of text alone has no place for, such as the name of its sheet. */
export const inFileOfSheets = offWhere(keepsOnlyText, 'menu.textFileOnlyTooltip');
