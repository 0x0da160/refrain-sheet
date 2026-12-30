// SPDX-License-Identifier: MIT
/**
 * Edit > Select for a text (`cursors.*`): when the commands run, and what they
 * say when no cursor was added. What the editor does is in
 * `tests/ui/source/cursors.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import { Commands, type CommandId } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import type { CursorsAdded, TextLinesPort } from '../../../src/app/ports/source-port';
import { AppState } from '../../../src/app/state';
import { RsfDocument } from '../../../src/core/rsf/document';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

function setup(result: CursorsAdded = 'added') {
  const state = new AppState();
  const ui = stubUi();
  const commands = new Commands(state, ui, null as unknown as Document);
  const addCursors = vi.fn(() => result);
  state.addTab('a.txt', RsfDocument.fromSourceText('a.txt', 'text', 'a a', 'a', 'en'), null);
  commands.textLines = () => ({ addCursors }) as unknown as TextLinesPort;
  return { state, ui, commands, addCursors };
}

describe('Edit > Select in a text', () => {
  it.each([
    ['cursors.nextSame', 'nextSame'],
    ['cursors.allSame', 'allSame'],
    ['cursors.above', 'above'],
    ['cursors.below', 'below'],
    ['cursors.lineEnds', 'lineEnds'],
    ['cursors.rectangle', 'rectangle'],
  ] as const)('%s adds cursors, without a word when it worked', async (command, add) => {
    const { ui, commands, addCursors } = setup();
    await commands.run(command);
    expect(addCursors).toHaveBeenCalledExactlyOnceWith(add);
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it.each([
    ['cursors.nextSame', 'none', 'There is no other match in this text.'],
    ['cursors.allSame', 'noWord', 'Select some text first, or put the cursor on a word.'],
    ['cursors.allSame', 'tooMany', 'more than 10,000 cursors'],
    ['cursors.lineEnds', 'none', 'Select two or more lines first.'],
    ['cursors.rectangle', 'none', 'Select two or more lines first.'],
  ] as const satisfies ReadonlyArray<readonly [CommandId, CursorsAdded, string]>)(
    '%s says why when it adds none (%s)',
    async (command, result, message) => {
      const { ui, commands } = setup(result);
      await commands.run(command);
      expect(ui.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(message), 'info');
    },
  );

  it('says nothing at the first or last line, where there is none to add', async () => {
    const { ui, commands } = setup('none');
    await commands.run('cursors.above');
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('is for a text shown as its lines, protected or not', () => {
    const { state, commands } = setup();
    state.setReadOnly(state.activeTab!, true);
    expect(commands.isEnabled('cursors.nextSame')).toBe(true);
    commands.textLines = () => null;
    expect(commands.disabledReason('cursors.nextSame')).toBe(t('menu.markdown.textViewTooltip'));
    state.addTab('a.csv', doc('a,b\n'), null);
    expect(commands.disabledReason('cursors.nextSame')).toBe(t('cursors.onlyTextTooltip'));
  });
});
