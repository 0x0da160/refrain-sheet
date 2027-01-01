// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Save and Make Change Record… (`src/app/commands/change-record.ts`): the
 * record is made only with its save, its "before" from the bytes as opened
 * and its "after" from the bytes the save wrote, and nothing is saved when
 * the record could not be made. It says what of this is known to be in a
 * file, and lists only what its save wrote.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { OpenedFile } from '../../../src/app/file-access';
import type { FailedSave } from '../../../src/app/ports/ui-port';
import { logStep } from '../../../src/app/csv-step-log';
import { decodeBytes } from '../../../src/core/csv/encoding';
import { readChangeRecord, type ChangeRecordOptions } from '../../../src/core/csv/change-record';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import type { CsvStep } from '../../../src/core/csv/steps';
import { Disk, takeDownloads, withSaveDialog } from '../../support/disk';
import { enc, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const OPTIONS: ChangeRecordOptions = { note: 'Ticket 42', values: true, headingRow: true };

/** A CSV file whose record is asked for, on a disk unless `disk` is null, as a browser without one opens it. */
async function openEdited(
  bytes: Uint8Array,
  overrides: Partial<UiPort> = {},
  disk: Disk | null = new Disk('members.csv', bytes),
) {
  const ui = stubUi({
    reviewCsvChanges: vi.fn(async () => ({ kind: 'record' as const })),
    askChangeRecord: vi.fn(async () => ({ ...OPTIONS })),
    ...overrides,
  });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const size = bytes.length;
  const opened: OpenedFile = { name: 'members.csv', bytes, handle: disk?.handle ?? null, size };
  await commands.openFiles([{ ...opened, ...(disk && { stamp: { lastModified: 0, size } }) }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { disk: disk ?? new Disk('none'), ui, state, commands, tab };
}

/** What the offer dialog is told: the name of the file, that of the record, and what is known of the file. */
const offered = (ui: UiPort): unknown[] => vi.mocked(ui.offerChangeRecord).mock.calls[0].slice(0, 3);

/** The record the offer dialog would save: `write` called as its button would call it. */
async function writtenRecord(ui: UiPort): Promise<{ name: string; page: Document }> {
  const file = new Disk('the record');
  const dialog = withSaveDialog(file);
  const offer = vi.mocked(ui.offerChangeRecord);
  expect(offer).toHaveBeenCalledOnce();
  const [, record, , write] = offer.mock.calls[0];
  expect(await write()).toBe('Saved the change record as the record.');
  expect(dialog.mock.calls[0][0].suggestedName).toBe(record);
  return { name: record, page: new DOMParser().parseFromString(file.text, 'text/html') };
}

/** What `page` says its two hashes were worked out from. */
function sourcesOn(page: Document): Array<string | null> {
  const [, before, after] = page.querySelectorAll('table[aria-labelledby="files"] tbody tr:nth-child(2) > *');
  return [before.textContent, after.textContent];
}

/** The place of a cell in the file after the save, and before it, where its row may have been another. */
const at = (row: number, col: number, beforeRow = row) => ({ row, col, beforeRow, beforeCol: col });

const AS_OPENED = 'The file as it was opened or last saved';
const CHECKED = 'The saved file, found to hold what was written';
const DOWNLOADED = 'What was given to the browser to download (whether it was saved is not known)';

function recordJson(page: Document) {
  const read = readChangeRecord(page.getElementById('change-record')?.textContent ?? '');
  if (!('record' in read)) throw new Error(read.problem);
  return read.record;
}

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Check Import in the list of edited cells', () => {
  it('opens its panel, which checks the file as it is now, and saves nothing', async () => {
    const { disk, state, commands, tab } = await openEdited(utf8('id,name\n1,Ito\n'), {
      reviewCsvChanges: vi.fn(async () => ({ kind: 'check' as const })),
    });
    const openImportCheck = vi.fn();
    commands.panelActions = { openImportCheck } as unknown as Commands['panelActions'];
    state.editCell(tab, 1, 1, 'Sato');
    await commands.run('file.reviewChanges');
    expect(openImportCheck).toHaveBeenCalledWith('again');
    expect(disk.text).toBe('id,name\n1,Ito\n');
  });
});

describe('Save and Make Change Record…', () => {
  it('saves the file, then offers the record of that save', async () => {
    const bytes = utf8('id,name\r\n1, Yamada \r\n2,Sato\r\n3,Ito\r\n');
    const { disk, ui, state, commands, tab } = await openEdited(bytes, {
      importCheckSummary: vi.fn(() => ({ sheet: 'Members', rules: 0, cells: 0 })),
    });
    state.editCell(tab, 1, 1, 'Yamada');
    const trim = { tool: 'trim', columns: [{ index: 1 }] } as unknown as CsvStep;
    logStep(tab, tab.history.latest!, { step: trim, headerRow: true, unsavable: null });
    expect(state.deleteRows(tab, 3, 1)).toBe(true);

    await commands.run('file.reviewChanges');

    expect(ui.askChangeRecord).toHaveBeenCalledWith({ of: 'save', name: 'members.csv' });
    const written = disk.bytes;
    expect(disk.text).toBe('id,name\r\n1,Yamada\r\n2,Sato\r\n');
    expect(tab.doc.isDirty).toBe(false);
    expect(offered(ui)).toEqual(['members.csv', 'members.change.html', 'checked']);

    const { name, page } = await writtenRecord(ui);
    expect(name).toBe('members.change.html');
    const record = recordJson(page);
    expect(record.of).toBe('save');
    expect(record.before).toMatchObject({
      name: 'members.csv',
      sha256: sha256(bytes),
      bytes: bytes.length,
      rows: 4,
      lineEndings: 'crlf',
    });
    expect(record.after).toMatchObject({ sha256: sha256(written), bytes: written.length, rows: 3 });
    expect(record.cells).toEqual([{ ...at(1, 1), heading: 'name', before: ' Yamada ', after: 'Yamada' }]);
    expect(record.deletedRows).toEqual([{ row: 3, values: ['3', 'Ito'] }]);
    expect(record.steps).toEqual([{ tool: 'trim' }]);
    expect(record.check).toEqual({ sheet: 'Members', rules: 0, cells: 0 });
    expect(record.note).toBe('Ticket 42');
    expect(record.made).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(page.documentElement.lang).toBe('en');
    expect([...page.querySelectorAll('ol li')].map((li) => li.textContent)).toEqual(['Trim Spaces']);
    expect(sourcesOn(page)).toEqual([AS_OPENED, CHECKED]);
  });

  it('names deleted rows as the file has them, also after rows above went with an earlier save', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('id\n1\n2\n3\n'));
    state.deleteRows(tab, 1, 1);
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    const before = disk.bytes;
    state.deleteRows(tab, 2, 1);
    await commands.run('file.reviewChanges');
    const record = recordJson((await writtenRecord(ui)).page);
    expect(record.before).toMatchObject({ sha256: sha256(before), rows: 3 });
    expect(record.after).toMatchObject({ sha256: sha256(disk.bytes), rows: 2 });
    expect(record.deletedRows).toEqual([{ row: 2, values: ['3'] }]);
  });

  it('lists rows that Undo brought back from before the last save as added', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('id\n1\n2\n'));
    state.deleteRows(tab, 1, 1);
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    const before = disk.bytes;
    state.undo(tab);
    await commands.run('file.reviewChanges');
    expect(disk.text).toBe('id\n1\n2\n');
    const record = recordJson((await writtenRecord(ui)).page);
    expect(record.before).toMatchObject({ sha256: sha256(before), rows: 2 });
    expect(record.after).toMatchObject({ sha256: sha256(disk.bytes), rows: 3 });
    expect(record.addedRows).toEqual([{ row: 1, values: ['1'] }]);
    expect(record.counts).toMatchObject({ cells: 0, addedRows: 1, deletedRows: 0 });
  });

  it('lists added rows with what was typed in them, and sums the save up', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('id,name\n1,Ito\n2,Abe\n'));
    expect(state.insertRows(tab, 2, 1)).toBe(true);
    state.editCell(tab, 2, 0, '9');
    state.editCell(tab, 2, 1, 'Mori');
    state.editCell(tab, 3, 1, 'Abe, K.');
    await commands.run('file.reviewChanges');
    expect(disk.text).toBe('id,name\n1,Ito\n9,Mori\n2,"Abe, K."\n');
    const { page } = await writtenRecord(ui);
    const record = recordJson(page);
    expect(record.addedRows).toEqual([{ row: 2, values: ['9', 'Mori'] }]);
    expect(record.cells).toEqual([{ ...at(3, 1, 2), heading: 'name', before: 'Abe', after: 'Abe, K.' }]);
    const summary = [...page.querySelectorAll('ul:not(#results) li')].map((li) => li.textContent);
    expect(summary).toEqual(['Other values: 1 cell(s)', 'Rows: Added 1 row(s)']);
  });

  it('records what the file holds after the save, a character reference included', async () => {
    const bytes = enc('名前,値\r\n山田,1\r\n', 'shift_jis');
    const { disk, ui, state, commands, tab } = await openEdited(bytes, {
      confirmUnrepresentable: vi.fn(async () => true),
    });
    state.editCell(tab, 1, 1, '\u{1f600}');
    await commands.run('file.reviewChanges');
    expect(decodeBytes(disk.bytes, 'shift_jis')).toBe('名前,値\r\n山田,&#128512;\r\n');
    const record = recordJson((await writtenRecord(ui)).page);
    expect(record.cells).toEqual([{ ...at(1, 1), heading: '値', before: '1', after: '&#128512;' }]);
    expect(record.before.encoding).toBe('shift_jis');
  });

  it('leaves the values out when asked', async () => {
    const { ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      askChangeRecord: vi.fn(async () => ({ note: '', values: false, headingRow: false })),
    });
    state.editCell(tab, 1, 1, 'secret');
    await commands.run('file.reviewChanges');
    const { page } = await writtenRecord(ui);
    expect(recordJson(page).cells).toEqual([at(1, 1)]);
    expect(page.documentElement.outerHTML).not.toContain('secret');
  });

  it('saves nothing when the dialog is cancelled or the save does not happen', async () => {
    const cancelled = await openEdited(utf8('a,b\n1,2\n'), { askChangeRecord: vi.fn(async () => null) });
    cancelled.state.editCell(cancelled.tab, 1, 1, '3');
    await cancelled.commands.run('file.reviewChanges');
    expect(cancelled.disk.writes).toBe(0);
    expect(cancelled.ui.offerChangeRecord).not.toHaveBeenCalled();

    const refused = await openEdited(enc('名前\r\n山田\r\n', 'shift_jis'), {
      confirmUnrepresentable: vi.fn(async () => false),
    });
    refused.state.editCell(refused.tab, 1, 0, '\u{1f600}');
    await refused.commands.run('file.reviewChanges');
    expect(refused.disk.writes).toBe(0);
    expect(refused.ui.offerChangeRecord).not.toHaveBeenCalled();
    expect(refused.tab.doc.isDirty).toBe(true);
  });

  it('saves nothing when this browser cannot hash', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'));
    state.editCell(tab, 1, 1, '3');
    vi.stubGlobal('crypto', {});
    await commands.run('file.reviewChanges');
    expect(disk.writes).toBe(0);
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('cannot work out SHA-256'), 'error');
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
  });

  it('saves nothing when the record would be over 20 MB', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a\n1\n'));
    state.editCell(tab, 1, 0, 'x'.repeat(11 * 1024 * 1024));
    await commands.run('file.reviewChanges');
    expect(disk.writes).toBe(0);
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('larger than 20 MB'), 'warn');
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
  });
});

describe('what a change record says of its files', () => {
  it('says that a download may not have been saved, also when it is the file before', async () => {
    const downloads = takeDownloads();
    const { ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {}, null);
    vi.stubGlobal('showSaveFilePicker', undefined);
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(downloads).toEqual(['members.csv']);
    expect(offered(ui)).toEqual(['members.csv', 'members.change.html', 'downloaded']);
    const first = (await writtenRecord(ui)).page;
    expect(sourcesOn(first)).toEqual([AS_OPENED, DOWNLOADED]);
    expect(recordJson(first).after.sha256).toBe(sha256(utf8('a,b\n1,3\n')));

    vi.stubGlobal('showSaveFilePicker', undefined);
    vi.mocked(ui.offerChangeRecord).mockClear();
    state.editCell(tab, 1, 1, '4');
    await commands.run('file.reviewChanges');
    const second = (await writtenRecord(ui)).page;
    expect(sourcesOn(second)).toEqual([DOWNLOADED, DOWNLOADED]);
    expect(recordJson(second).before.sha256).toBe(sha256(utf8('a,b\n1,3\n')));
  });

  it('is made of a download that the user chose when the file could not be written', async () => {
    const downloads = takeDownloads();
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      chooseAfterFailedSave: vi.fn(async () => 'download' as const),
    });
    disk.errors = [new DOMException('', 'NoModificationAllowedError')];
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(downloads).toEqual(['members.csv']);
    const { page } = await writtenRecord(ui);
    expect(sourcesOn(page)).toEqual([AS_OPENED, DOWNLOADED]);
    expect(recordJson(page)).toMatchObject({
      before: { sha256: sha256(disk.bytes) },
      after: { sha256: sha256(utf8('a,b\n1,3\n')) },
      cells: [{ ...at(1, 1), before: '2', after: '3' }],
    });
    expect(tab.doc.isDirty).toBe(true);
  });

  it('is what a saved file is read again for, not an ordinary save', async () => {
    const { disk, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'));
    state.editCell(tab, 1, 1, '3');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect([disk.writes, disk.reads]).toEqual([1, 0]);
    state.editCell(tab, 1, 1, '4');
    await commands.run('file.reviewChanges');
    expect([disk.writes, disk.reads]).toEqual([2, 1]);
  });

  it('says so when the saved file cannot be read again', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'));
    disk.afterWrite = () => (disk.isThere = false);
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(offered(ui)).toEqual(['members.csv', 'members.change.html', 'unchecked']);
    const { page } = await writtenRecord(ui);
    expect(sourcesOn(page)).toEqual([
      AS_OPENED,
      'What was written to the file (the file could not be checked afterwards)',
    ]);
    expect(recordJson(page).after.sha256).toBe(sha256(disk.bytes));
  });

  it('is not made when the saved file holds something else: the save has failed', async () => {
    const asked: FailedSave[] = [];
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      chooseAfterFailedSave: vi.fn(async (failed) => {
        asked.push(failed);
        return 'keep' as const;
      }),
      confirmChangedOnDisk: vi.fn(async () => 'cancel' as const),
    });
    // As long as what was written, so that only its bytes tell.
    disk.afterWrite = () => disk.touch(utf8('a,b\n1,9\n'));
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(asked).toEqual([
      {
        of: 'tab',
        name: 'members.csv',
        reason: 'differs',
        details: '',
        original: 'overwritten',
        next: ['retry'],
      },
    ]);
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.lastSave).toMatchObject({ how: 'failed', why: { key: 'dialog.saveFailed.reason.differs' } });
    // What is in the file now is not written over by a later save without a question.
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledExactlyOnceWith('members.csv');
    expect([disk.writes, disk.text]).toEqual([1, 'a,b\n1,9\n']);
  });

  it('is made once trying again wrote the file, which asks nothing more', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      chooseAfterFailedSave: vi.fn(async () => 'retry' as const),
      confirmChangedOnDisk: vi.fn(async () => 'cancel' as const),
    });
    disk.afterWrite = () => {
      disk.afterWrite = null;
      disk.touch(utf8('a,b\n1,9\n'));
    };
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(ui.chooseAfterFailedSave).toHaveBeenCalledOnce();
    expect(ui.confirmChangedOnDisk).not.toHaveBeenCalled();
    expect(offered(ui)).toEqual(['members.csv', 'members.change.html', 'checked']);
    expect([disk.writes, disk.text]).toEqual([2, 'a,b\n1,3\n']);
    const { page } = await writtenRecord(ui);
    expect(recordJson(page).after.sha256).toBe(sha256(disk.bytes));
  });

  it('leaves a change made right after that check to be noticed by the next save', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      confirmChangedOnDisk: vi.fn(async () => 'cancel' as const),
    });
    disk.afterWrite = () => {
      disk.afterLook = () => {
        disk.afterLook = null;
        disk.touch(utf8('from,elsewhere\n'));
      };
    };
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(offered(ui)).toEqual(['members.csv', 'members.change.html', 'checked']);
    state.editCell(tab, 1, 1, '4');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledOnce();
    expect(disk.text).toBe('from,elsewhere\n');
  });

  it('names the file that was picked when its own could not be written', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      chooseAfterFailedSave: vi.fn(async () => 'saveAs' as const),
    });
    disk.errors = [new DOMException('', 'NoModificationAllowedError')];
    const picked = new Disk('for Ann.csv');
    withSaveDialog(picked);
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(picked.text).toBe('a,b\n1,3\n');
    expect(offered(ui)).toEqual(['for Ann.csv', 'for Ann.change.html', 'checked']);
    const { page } = await writtenRecord(ui);
    expect(recordJson(page)).toMatchObject({
      before: { name: 'members.csv' },
      after: { name: 'for Ann.csv' },
    });
    expect(sourcesOn(page)).toEqual([AS_OPENED, CHECKED]);
  });
});

describe('a change record and other changes and saves', () => {
  it('lists only what was written when the file is edited meanwhile', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n5,6\n'));
    // Typed while the file is written.
    disk.afterWrite = () => {
      state.editCell(tab, 1, 1, 'later');
      state.editCell(tab, 2, 0, 'later');
    };
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(disk.text).toBe('a,b\n1,3\n5,6\n');
    const record = recordJson((await writtenRecord(ui)).page);
    expect(record.cells).toEqual([{ ...at(1, 1), heading: 'b', before: '2', after: '3' }]);
    expect(record.after.sha256).toBe(sha256(disk.bytes));
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.doc.getValue(1, 1)).toBe('later');
  });

  it('waits for a save under way, and says so when that leaves nothing to record', async () => {
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'));
    state.editCell(tab, 1, 1, '3');
    const saving = commands.save(tab, KEEP_SAVE_OPTIONS);
    await commands.run('file.reviewChanges');
    await saving;
    expect(ui.askChangeRecord).not.toHaveBeenCalled();
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenLastCalledWith(
      t('changeRecord.nothingLeft', { name: 'members.csv' }),
      'info',
    );
    expect(disk.writes).toBe(1);
  });

  it('is not made of changes that were saved while its question was open', async () => {
    let save = async (): Promise<unknown> => undefined;
    const { disk, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      askChangeRecord: vi.fn(async () => {
        void save();
        return { ...OPTIONS };
      }),
    });
    save = () => commands.save(tab, KEEP_SAVE_OPTIONS);
    state.editCell(tab, 1, 1, '3');
    await commands.run('file.reviewChanges');
    expect(disk.writes).toBe(1);
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenLastCalledWith(
      t('changeRecord.nothingLeft', { name: 'members.csv' }),
      'info',
    );
  });
});
