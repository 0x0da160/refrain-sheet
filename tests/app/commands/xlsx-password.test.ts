// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** A password-protected `.xlsx` file through the commands: asked for, saved with the password it has, and told. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { PasswordRefusal, UiPort } from '../../../src/app/ports/ui-port';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { writeCompoundFile } from '../../../src/core/interchange/xlsx/encrypted/compound-file';
import { readEncryptedXlsx } from '../../../src/core/interchange/xlsx/encrypted/file';
import { fileHandle } from '../../support/encrypted-book';
import { agileFile, standardFile, storage, stream } from '../../support/encrypted-xlsx';
import { stubUi } from '../../support/stub-ui';
import { partsOf } from '../../support/xlsx-edits';
import { rowsXml, type TestBook, xlsxFile } from '../../support/xlsx-files';

const PASSWORD = 'open sesame';
const SHEET = 'xl/worksheets/sheet1.xml';
const BOOK: TestBook = { sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>', '<c><v>5</v></c>']]) }] };

/** The answers to the question for the password, one after another; none after the last. */
const typing = (...answers: string[]) =>
  vi.fn<(name: string, refused: PasswordRefusal | null) => Promise<string | null>>(
    async () => answers.shift() ?? null,
  );

async function open(bytes: Uint8Array, overrides: Partial<UiPort> = {}, name = 'book.xlsx') {
  const ui = stubUi(overrides);
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const disk = { bytes };
  const writes: Uint8Array[] = [];
  const handle = fileHandle(disk, writes);
  await commands.openFiles([{ name, bytes, handle, size: bytes.length }]);
  const tab = state.activeTab;
  if (tab) {
    state.setReadOnly(tab, false);
  }
  return { ui, state, commands, tab, writes };
}

const notices = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([text]) => text);

/** The parts of the workbook in a protected file. */
async function unlocked(bytes: Uint8Array, password = PASSWORD): Promise<Record<string, string>> {
  const file = readEncryptedXlsx(bytes);
  const opened = file?.ok ? await file.open(password) : null;
  if (!opened?.ok) {
    throw new Error('it does not open');
  }
  return partsOf(opened.bytes);
}

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.restoreAllMocks();
});

describe('a password-protected .xlsx file', () => {
  it('opens once the password is right, and is saved with it every time', async () => {
    const promptFilePassword = typing('sesame', PASSWORD);
    const { ui, state, commands, tab, writes } = await open(agileFile(await xlsxFile(BOOK), PASSWORD), {
      promptFilePassword,
    });
    expect(promptFilePassword.mock.calls).toEqual([
      ['book.xlsx', null],
      ['book.xlsx', 'wrong'],
    ]);
    expect(notices(ui)).toEqual([t('notify.xlsxOpenedWithPassword', { name: 'book.xlsx' })]);
    for (const input of ['7', '8']) {
      state.editCell(tab!, 0, 0, input);
      expect(await commands.save(tab!, KEEP_SAVE_OPTIONS)).toBe(true);
      const saved = writes[writes.length - 1];
      expect((await unlocked(saved))[SHEET]).toContain(`<v>${input}</v>`);
      expect([tab!.doc.isDirty, tab!.fileSize]).toEqual([false, saved.length]);
    }
    expect(writes).toHaveLength(2);
    expect(promptFilePassword).toHaveBeenCalledTimes(2);
  });

  it('opens nothing when the password is not given', async () => {
    const { ui, tab } = await open(agileFile(await xlsxFile(BOOK), PASSWORD), {
      promptFilePassword: typing('sesame'),
    });
    expect(tab).toBeNull();
    expect(notices(ui)).toEqual([]);
    expect(ui.showMessage).not.toHaveBeenCalled();
  });

  it('is told by its content when its name does not say what it is', async () => {
    const promptFilePassword = typing(PASSWORD);
    const { tab } = await open(
      standardFile(await xlsxFile(BOOK), PASSWORD),
      { promptFilePassword },
      'book.xlsm',
    );
    expect(tab?.xlsx?.hasPassword).toBe(true);
  });

  it('does not ask for the password Excel does not ask for either', async () => {
    const bytes = agileFile(await xlsxFile(BOOK), 'VelvetSweatshop');
    const { ui, state, commands, tab, writes } = await open(bytes);
    expect(ui.promptFilePassword).not.toHaveBeenCalled();
    expect(notices(ui)).toEqual([t('notify.xlsxOpened', { name: 'book.xlsx' })]);
    state.editCell(tab!, 0, 0, '7');
    expect(await commands.save(tab!, KEEP_SAVE_OPTIONS)).toBe(true);
    expect((await unlocked(writes[0], 'VelvetSweatshop'))[SHEET]).toContain('<v>7</v>');
    await commands.run('sheet.convert');
    expect(vi.mocked(ui.confirmConvert).mock.calls).toEqual([['command', 'book.xlsx', false]]);
  });

  it('says why one cannot be opened', async () => {
    const reasons: Array<[bytes: Uint8Array, reason: string]> = [
      [
        writeCompoundFile(storage('Root Entry', [stream('Workbook', new Uint8Array(5000))])),
        'dialog.xlsxInvalid.olderFormat',
      ],
      [
        writeCompoundFile(storage('Root Entry', [stream('EncryptedPackage', new Uint8Array(5000))])),
        'dialog.xlsxInvalid.encryption',
      ],
      [agileFile(new TextEncoder().encode('no workbook'), PASSWORD), 'dialog.xlsxInvalid.notAZip'],
    ];
    for (const [bytes, reason] of reasons) {
      const { ui, tab } = await open(bytes, { promptFilePassword: typing(PASSWORD) });
      expect(tab).toBeNull();
      expect(ui.showMessage).toHaveBeenCalledWith(
        t('dialog.xlsxInvalid.title'),
        t('dialog.xlsxInvalid.message', { name: 'book.xlsx', reason: t(reason) }),
      );
    }
  });

  it('says that an .rsf file made of it does not get the password', async () => {
    const bytes = agileFile(await xlsxFile(BOOK), PASSWORD);
    const chooseXlsxSave = vi.fn<UiPort['chooseXlsxSave']>(async () => null);
    const { ui, state, commands, tab } = await open(bytes, {
      promptFilePassword: typing(PASSWORD),
      chooseXlsxSave,
    });
    await commands.run('sheet.convert');
    expect(ui.confirmConvert).toHaveBeenCalledWith('command', 'book.xlsx', true);
    state.folders.createEmptyFolder(tab!, 'F'); // a change the file is not given
    await commands.save(tab!, KEEP_SAVE_OPTIONS);
    expect(chooseXlsxSave.mock.calls[0][0]).toMatchObject({ reason: 'part', losesPassword: true });

    const signed = { ...BOOK, parts: { '_xmlsignatures/sig1.xml': '<Signature/>' } };
    const other = await open(agileFile(await xlsxFile(signed), PASSWORD), {
      promptFilePassword: typing(PASSWORD),
    });
    expect(other.tab?.name).toBe('book.rsf');
    expect(vi.mocked(other.ui.showLossReport).mock.calls[0][0].rows).toEqual([
      { what: t('xlsxLoss.password'), count: 1, where: t('lossReport.wholeFile') },
    ]);
  });
});
