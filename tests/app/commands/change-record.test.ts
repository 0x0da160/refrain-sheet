// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Save and Make Change Record… (`src/app/commands/change-record.ts`): the
 * record is made only with its save, its "before" from the bytes as opened
 * and its "after" from the bytes the save wrote, and nothing is saved when
 * the record could not be made.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { OpenedFile } from '../../../src/app/file-access';
import { logStep } from '../../../src/app/csv-step-log';
import { decodeBytes } from '../../../src/core/csv/encoding';
import { readChangeRecord, type ChangeRecordOptions } from '../../../src/core/csv/change-record';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import type { CsvStep } from '../../../src/core/csv/steps';
import { enc, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const OPTIONS: ChangeRecordOptions = { note: 'Ticket 42', values: true, headingRow: true };

function fakeHandle(): { handle: FileSystemFileHandle; written: () => Uint8Array | null } {
  let captured: Uint8Array | null = null;
  const handle = {
    kind: 'file',
    name: 'members.csv',
    isSameEntry: async () => false,
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        captured = new Uint8Array(data);
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  return { handle, written: () => captured };
}

/** Stand in for the browser's save picker, keeping the record written through it. */
function stubSavePicker(): { name: () => string; bytes: () => Uint8Array | null } {
  let name = '';
  let bytes: Uint8Array | null = null;
  vi.stubGlobal(
    'showSaveFilePicker',
    vi.fn(async (options: { suggestedName: string }) => {
      name = options.suggestedName;
      return {
        name,
        createWritable: async () => ({
          write: async (data: Uint8Array) => {
            bytes = new Uint8Array(data);
          },
          close: async () => undefined,
        }),
      };
    }),
  );
  return { name: () => name, bytes: () => bytes };
}

async function openEdited(bytes: Uint8Array, overrides: Partial<UiPort> = {}) {
  const fake = fakeHandle();
  const ui = stubUi({
    reviewCsvChanges: vi.fn(async () => ({ kind: 'record' as const })),
    askChangeRecord: vi.fn(async () => ({ ...OPTIONS })),
    ...overrides,
  });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const opened: OpenedFile = { name: 'members.csv', bytes, handle: fake.handle, size: bytes.length };
  await commands.openFiles([opened]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { fake, ui, state, commands, tab };
}

/** The record the offer dialog would save: `write` called as its button would call it. */
async function writtenRecord(ui: UiPort): Promise<{ name: string; page: Document }> {
  const picker = stubSavePicker();
  const offer = vi.mocked(ui.offerChangeRecord);
  expect(offer).toHaveBeenCalledOnce();
  const [, record, write] = offer.mock.calls[0];
  expect(await write()).toBe(`Saved the change record as ${record}.`);
  const html = decodeBytes(picker.bytes()!, 'utf-8');
  return { name: picker.name(), page: new DOMParser().parseFromString(html, 'text/html') };
}

function recordJson(page: Document) {
  const read = readChangeRecord(page.getElementById('change-record')?.textContent ?? '');
  if (!('record' in read)) throw new Error(read.problem);
  return read.record;
}

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

describe('Save and Make Change Record…', () => {
  it('saves the file, then offers the record of that save', async () => {
    const bytes = utf8('id,name\r\n1, Yamada \r\n2,Sato\r\n3,Ito\r\n');
    const { fake, ui, state, commands, tab } = await openEdited(bytes, {
      importCheckSummary: vi.fn(() => ({ sheet: 'Members', rules: 0, cells: 0 })),
    });
    state.editCell(tab, 1, 1, 'Yamada');
    const trim = { tool: 'trim', columns: [{ index: 1 }] } as unknown as CsvStep;
    logStep(tab, tab.history.latest!, { step: trim, headerRow: true, unsavable: null });
    expect(state.deleteRows(tab, 3, 1)).toBe(true);

    await commands.run('file.reviewChanges');

    expect(ui.askChangeRecord).toHaveBeenCalledWith('members.csv');
    const written = fake.written()!;
    expect(decodeBytes(written, 'utf-8')).toBe('id,name\r\n1,Yamada\r\n2,Sato\r\n');
    expect(tab.doc.isDirty).toBe(false);
    expect(vi.mocked(ui.offerChangeRecord).mock.calls[0][0]).toBe('members.csv');

    const { name, page } = await writtenRecord(ui);
    expect(name).toBe('members.change.html');
    const record = recordJson(page);
    expect(record.before).toMatchObject({
      sha256: sha256(bytes),
      bytes: bytes.length,
      rows: 4,
      lineEndings: 'crlf',
    });
    expect(record.after).toMatchObject({ sha256: sha256(written), bytes: written.length, rows: 3 });
    expect(record.cells).toEqual([{ row: 1, col: 1, heading: 'name', before: ' Yamada ', after: 'Yamada' }]);
    expect(record.deletedRows).toEqual([{ row: 3, values: ['3', 'Ito'] }]);
    expect(record.steps).toEqual([{ tool: 'trim' }]);
    expect(record.check).toEqual({ sheet: 'Members', rules: 0, cells: 0 });
    expect(record.note).toBe('Ticket 42');
    expect(record.made).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(page.documentElement.lang).toBe('en');
    expect([...page.querySelectorAll('ol li')].map((li) => li.textContent)).toEqual(['Trim Spaces']);
  });

  it('names deleted rows as the file has them, also after rows above went with an earlier save', async () => {
    const { fake, ui, state, commands, tab } = await openEdited(utf8('id\n1\n2\n3\n'));
    state.deleteRows(tab, 1, 1);
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    const before = fake.written()!;
    state.deleteRows(tab, 2, 1);
    await commands.run('file.reviewChanges');
    const record = recordJson((await writtenRecord(ui)).page);
    expect(record.before).toMatchObject({ sha256: sha256(before), rows: 3 });
    expect(record.after).toMatchObject({ sha256: sha256(fake.written()!), rows: 2 });
    expect(record.deletedRows).toEqual([{ row: 2, values: ['3'] }]);
  });

  it('is refused for rows that Undo brought back from before the last save', async () => {
    const { ui, state, commands, tab } = await openEdited(utf8('id\n1\n2\n'));
    state.deleteRows(tab, 1, 1);
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    state.undo(tab);
    await commands.run('file.reviewChanges');
    expect(ui.askChangeRecord).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenLastCalledWith(t('csvChanges.recordRestoredRows'), 'warn');
    expect(tab.doc.isDirty).toBe(true);
  });

  it('records what the file holds after the save, a character reference included', async () => {
    const bytes = enc('名前,値\r\n山田,1\r\n', 'shift_jis');
    const { fake, ui, state, commands, tab } = await openEdited(bytes, {
      confirmUnrepresentable: vi.fn(async () => true),
    });
    state.editCell(tab, 1, 1, '\u{1f600}');
    await commands.run('file.reviewChanges');
    expect(decodeBytes(fake.written()!, 'shift_jis')).toBe('名前,値\r\n山田,&#128512;\r\n');
    const record = recordJson((await writtenRecord(ui)).page);
    expect(record.cells).toEqual([{ row: 1, col: 1, heading: '値', before: '1', after: '&#128512;' }]);
    expect(record.before.encoding).toBe('shift_jis');
  });

  it('leaves the values out when asked', async () => {
    const { ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'), {
      askChangeRecord: vi.fn(async () => ({ note: '', values: false, headingRow: false })),
    });
    state.editCell(tab, 1, 1, 'secret');
    await commands.run('file.reviewChanges');
    const { page } = await writtenRecord(ui);
    expect(recordJson(page).cells).toEqual([{ row: 1, col: 1 }]);
    expect(page.documentElement.outerHTML).not.toContain('secret');
  });

  it('saves nothing when the dialog is cancelled or the save does not happen', async () => {
    const cancelled = await openEdited(utf8('a,b\n1,2\n'), { askChangeRecord: vi.fn(async () => null) });
    cancelled.state.editCell(cancelled.tab, 1, 1, '3');
    await cancelled.commands.run('file.reviewChanges');
    expect(cancelled.fake.written()).toBeNull();
    expect(cancelled.ui.offerChangeRecord).not.toHaveBeenCalled();

    const refused = await openEdited(enc('名前\r\n山田\r\n', 'shift_jis'), {
      confirmUnrepresentable: vi.fn(async () => false),
    });
    refused.state.editCell(refused.tab, 1, 0, '\u{1f600}');
    await refused.commands.run('file.reviewChanges');
    expect(refused.fake.written()).toBeNull();
    expect(refused.ui.offerChangeRecord).not.toHaveBeenCalled();
    expect(refused.tab.doc.isDirty).toBe(true);
  });

  it('saves nothing when this browser cannot hash', async () => {
    const { fake, ui, state, commands, tab } = await openEdited(utf8('a,b\n1,2\n'));
    state.editCell(tab, 1, 1, '3');
    vi.stubGlobal('crypto', {});
    await commands.run('file.reviewChanges');
    expect(fake.written()).toBeNull();
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('cannot work out SHA-256'), 'error');
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
  });

  it('saves nothing when the record would be over 20 MB', async () => {
    const { fake, ui, state, commands, tab } = await openEdited(utf8('a\n1\n'));
    state.editCell(tab, 1, 0, 'x'.repeat(11 * 1024 * 1024));
    await commands.run('file.reviewChanges');
    expect(fake.written()).toBeNull();
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('larger than 20 MB'), 'warn');
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
  });
});
