// SPDX-License-Identifier: MIT
/**
 * `warnProtectedAndOfferUnlock` (src/app/commands/shared.ts): the shared
 * offer behind both `AppState.warnBlocked` (wired in the app shell to cover
 * every mutation entry point, including the Markdown/JSON worksheet
 * textareas — see #541) and the commands that guard a protected file
 * themselves (`FileIoCommands.ensureRsf`, covered in commands.test.ts). A
 * protected book asks through the protection banner, never a dialog
 * (design system D-57); a locked worksheet asks in a dialog. This file
 * exercises both scopes directly.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { warnProtectedAndOfferUnlock } from '../../../src/app/commands/shared';
import { t } from '../../../src/app/i18n';
import { RsfDocument } from '../../../src/core/rsf/document';
import { doc } from '../../support/helpers';

function stubConfirm(result: boolean) {
  return vi.fn(async (..._args: string[]) => result);
}

describe('warnProtectedAndOfferUnlock', () => {
  it('asks the banner to start editing a protected book, never a dialog, and unprotects it', async () => {
    const state = new AppState();
    const tab = state.addTab('a.csv', doc('a\n'), null, true);
    const confirm = stubConfirm(true);
    const requestEditing = vi.fn(async () => true);

    expect(await warnProtectedAndOfferUnlock({ confirm, requestEditing } as never, state, tab, 'book')).toBe(
      true,
    );

    expect(requestEditing).toHaveBeenCalledWith(tab);
    expect(confirm).not.toHaveBeenCalled();
    expect(tab.readOnly).toBe(false);
  });

  it('leaves a protected book untouched when the person keeps it protected', async () => {
    const state = new AppState();
    const tab = state.addTab('a.csv', doc('a\n'), null, true);
    const requestEditing = vi.fn(async () => false);

    expect(await warnProtectedAndOfferUnlock({ requestEditing } as never, state, tab, 'book')).toBe(false);

    expect(tab.readOnly).toBe(true);
  });

  it('warns about a locked worksheet (naming it, not the book) and unlocks it when confirmed', async () => {
    const state = new AppState();
    const workbook = RsfDocument.blank('a.rsf', 3, 3, 'Budget');
    const tab = state.addTab('a.rsf', workbook, null);
    state.setSheetLocked(tab, workbook.activeSheetId, true);
    const confirm = stubConfirm(true);

    await warnProtectedAndOfferUnlock({ confirm } as never, state, tab, 'sheet');

    expect(confirm).toHaveBeenCalledWith(
      t('dialog.warnProtected.sheetTitle'),
      t('dialog.warnProtected.sheetMessage', { name: 'Budget' }),
      t('dialog.warnProtected.unlock'),
      t('dialog.warnProtected.cancel'),
    );
    expect(workbook.activeSheet.locked).toBe(false);
  });

  it('leaves a locked worksheet untouched when the warning is declined', async () => {
    const state = new AppState();
    const workbook = RsfDocument.blank('a.rsf', 3, 3, 'Budget');
    const tab = state.addTab('a.rsf', workbook, null);
    state.setSheetLocked(tab, workbook.activeSheetId, true);

    await warnProtectedAndOfferUnlock({ confirm: stubConfirm(false) } as never, state, tab, 'sheet');

    expect(workbook.activeSheet.locked).toBe(true);
  });

  it('unlocks the named worksheet rather than the active one', async () => {
    const state = new AppState();
    const workbook = RsfDocument.blank('a.rsf', 3, 3, 'Budget');
    const other = workbook.createWorksheet('Notes', 3, 3);
    workbook.insertSheetAt(1, other);
    const tab = state.addTab('a.rsf', workbook, null);
    state.setSheetLocked(tab, other.id, true);
    const confirm = stubConfirm(true);

    expect(await warnProtectedAndOfferUnlock({ confirm } as never, state, tab, 'sheet', other.id)).toBe(true);

    expect(confirm.mock.calls[0]?.[1]).toBe(t('dialog.warnProtected.sheetMessage', { name: 'Notes' }));
    expect(other.locked).toBe(false);
  });
});
