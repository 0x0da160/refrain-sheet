// SPDX-License-Identifier: MIT
/**
 * Edit > Select for a text sheet (`cursors.*`): more cursors, so that one
 * change goes in at several places. They only select, so a protected text has
 * them too, to copy from.
 */
import { MAX_CURSORS } from '../../../core/source/occurrences';
import { t } from '../../i18n';
import type { AddCursors, CursorsAdded } from '../../ports/source-port';
import { linesOf, sceneOf, type CommandContext, type CommandSpec } from './types';

function blocked(ctx: CommandContext): string | null {
  if (linesOf(ctx)) {
    return null;
  }
  return t(sceneOf(ctx.tab) === 'text' ? 'menu.markdown.textViewTooltip' : 'cursors.onlyTextTooltip');
}

/** A command that adds cursors, and says why when it cannot; `none` is what to say when there is nowhere to add one. */
function cursorCommand(add: AddCursors, none: string | null): CommandSpec {
  const said: Record<CursorsAdded, string | null> = {
    added: null,
    none,
    noWord: 'cursors.noWord',
    tooMany: 'cursors.tooMany',
  };
  return {
    enabled: (ctx) => blocked(ctx) === null,
    disabledReason: blocked,
    run: (ctx) => {
      const message = said[linesOf(ctx)?.addCursors(add) ?? 'added'];
      if (message) {
        ctx.commands.notify(t(message, { n: MAX_CURSORS.toLocaleString('en-US') }));
      }
    },
  };
}

export const CURSOR_COMMANDS = {
  'cursors.nextSame': cursorCommand('nextSame', 'cursors.noMore'),
  'cursors.allSame': cursorCommand('allSame', 'cursors.noMore'),
  'cursors.above': cursorCommand('above', null),
  'cursors.below': cursorCommand('below', null),
  'cursors.lineEnds': cursorCommand('lineEnds', 'cursors.oneLine'),
  'cursors.rectangle': cursorCommand('rectangle', 'cursors.oneLine'),
} satisfies Record<string, CommandSpec>;
