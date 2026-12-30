// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Opening an encrypted `.rsf` file through `Commands`: the password is asked
 * for before anything is shown, a wrong or changed file asks again and opens
 * nothing, cancelling opens nothing, a plain `.rsf` file never asks, and a save
 * keeps an opened encrypted file encrypted under the same keys.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../../src/app/state';
import { openAgain, packOpenFiles } from '../../../src/app/commands/open-again';
import { Commands, type UiPort } from '../../../src/app/commands';
import type { PasswordRefusal } from '../../../src/app/ports/ui-port';
import { setLocale } from '../../../src/app/i18n';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { isWorkbook } from '../../../src/core/editor-document';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { openEncryptedRsf } from '../../../src/core/rsf/encrypted-file';
import { defaultRsfEncryptionDeps, isRsfEncryptedContainer } from '../../../src/core/rsf/encryption';
import {
  PASSWORD,
  MARKER,
  spyUi,
  plainBook,
  encryptedBook,
  openedFile,
  fileHandle,
  contains,
} from '../../support/encrypted-book';
import { stubUi } from '../../support/stub-ui';

function setup(ui: UiPort) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  return { state, commands };
}

function sheetsOf(tab: Tab) {
  if (!isWorkbook(tab.doc)) {
    throw new Error(`${tab.name} holds no workbook`);
  }
  return tab.doc.sheets;
}

function firstCell(tab: Tab): string {
  return sheetsOf(tab)[0].getValue(0, 0);
}

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  globalThis.localStorage?.clear();
  setLocale('en');
});

describe('opening an encrypted .rsf file', () => {
  it('asks for the password before showing anything, and opens with the right one', async () => {
    const promptFilePassword = vi
      .fn<(name: string, refused: PasswordRefusal | null) => Promise<string | null>>()
      .mockResolvedValueOnce('not the password')
      .mockResolvedValueOnce(PASSWORD);
    const ui = spyUi({ promptFilePassword });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', await encryptedBook())]);
    expect(promptFilePassword.mock.calls).toEqual([
      ['book.rsf', null],
      ['book.rsf', 'wrongOrDamaged'],
    ]);
    expect(state.tabs).toHaveLength(1);
    const opened = state.activeTab!;
    expect(isWorkbook(opened.doc)).toBe(true);
    expect(firstCell(opened)).toBe(MARKER);
    expect(opened.encryption).not.toBeNull();
    expect(ui.showMessage).not.toHaveBeenCalled();
  });

  it('opens nothing when the password prompt is cancelled', async () => {
    const promptFilePassword = vi.fn(async () => null);
    const ui = spyUi({ promptFilePassword });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', await encryptedBook())]);
    expect(promptFilePassword).toHaveBeenCalledTimes(1);
    expect(state.tabs).toHaveLength(0);
    expect(ui.showMessage).not.toHaveBeenCalled();
  });

  it('asks again after each wrong password, and opens nothing once cancelled', async () => {
    const promptFilePassword = vi
      .fn<(name: string, refused: PasswordRefusal | null) => Promise<string | null>>()
      .mockResolvedValueOnce('wrong one')
      .mockResolvedValueOnce('wrong two')
      .mockResolvedValueOnce(null);
    const ui = spyUi({ promptFilePassword });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', await encryptedBook())]);
    expect(promptFilePassword.mock.calls).toEqual([
      ['book.rsf', null],
      ['book.rsf', 'wrongOrDamaged'],
      ['book.rsf', 'wrongOrDamaged'],
    ]);
    expect(state.tabs).toHaveLength(0);
    expect(ui.showMessage).not.toHaveBeenCalled();
  });

  it('treats a damaged file like a wrong password: it asks again, and opens nothing once cancelled', async () => {
    const damaged = await encryptedBook();
    damaged[damaged.length - 1] ^= 0x01;
    const promptFilePassword = vi
      .fn<(name: string, refused: PasswordRefusal | null) => Promise<string | null>>()
      .mockResolvedValueOnce(PASSWORD)
      .mockResolvedValueOnce(null);
    const ui = spyUi({ promptFilePassword });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', damaged)]);
    expect(promptFilePassword.mock.calls).toEqual([
      ['book.rsf', null],
      ['book.rsf', 'wrongOrDamaged'],
    ]);
    expect(state.tabs).toHaveLength(0);
    expect(ui.showMessage).not.toHaveBeenCalled();
  });

  it('saves an opened encrypted file encrypted under the same password, without asking again', async () => {
    const written: Uint8Array[] = [];
    const current = { bytes: await encryptedBook() };
    const promptFilePassword = vi.fn(async () => PASSWORD);
    const ui = spyUi({ promptFilePassword });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', current.bytes, fileHandle(current, written))]);
    const tab = state.activeTab!;
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(promptFilePassword).toHaveBeenCalledTimes(1);
    expect(written).toHaveLength(1);
    const saved = written[0];
    expect(isRsfEncryptedContainer(saved)).toBe(true);
    expect(contains(saved, MARKER)).toBe(false);
    const reopened = await openEncryptedRsf(saved, PASSWORD, defaultRsfEncryptionDeps());
    expect(reopened.ok).toBe(true);
  });

  it('opens a plain .rsf file without asking for a password', async () => {
    const promptFilePassword = vi.fn(async () => null);
    const ui = spyUi({ promptFilePassword });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', plainBook())]);
    expect(promptFilePassword).not.toHaveBeenCalled();
    expect(state.activeTab!.encryption).toBeNull();
    expect(firstCell(state.activeTab!)).toBe(MARKER);
  });

  it('asks for the password again when an update reloaded the page, and leaves out a file not unlocked', async () => {
    const { state, commands } = setup(spyUi({ promptFilePassword: vi.fn(async () => PASSWORD) }));
    await commands.openFiles([openedFile('book.rsf', await encryptedBook())]);
    const packed = await packOpenFiles(spyUi(), state);

    const [unlocked, cancelled] = [new AppState(), new AppState()];
    const answering = stubUi({ promptFilePassword: vi.fn(async () => PASSWORD) });
    expect(await openAgain(answering, unlocked, document, packed)).toBe(1);
    expect(answering.promptFilePassword).toHaveBeenCalledWith('book.rsf', null);
    expect(firstCell(unlocked.activeTab!)).toBe(MARKER);
    expect(unlocked.activeTab!.encryption).toBeTruthy(); // so that a save stays encrypted
    expect(await openAgain(stubUi(), cancelled, document, packed)).toBe(0);
    expect(cancelled.tabs).toHaveLength(0);
  });
});
