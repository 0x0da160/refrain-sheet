// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Make Change Record… of two compared files (`src/app/commands/compare/record.ts`):
 * it holds the hash of each file, of the very bytes that were compared, so a
 * file with edits is saved first, or no record is made.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import type { CompareRequest } from '../../../src/app/commands/compare/run';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { UiPort } from '../../../src/app/ports/ui-port';
import { AppState } from '../../../src/app/state';
import type { ComparedFile } from '../../../src/app/state/comparisons';
import {
  CHANGE_RECORD_MAX_BYTES,
  readChangeRecord,
  type ChangeRecord,
  type ChangeRecordOptions,
} from '../../../src/core/csv/change-record';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk, withSaveDialog } from '../../support/disk';
import { doc, enc, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const OPTIONS: ChangeRecordOptions = { note: 'Ticket 7', values: true, headingRow: true };
const AS_TABLES: CompareRequest = { as: 'table' };

const BEFORE = 'id,name,town\nN1,Ann,Rome\nN2,Bob,Oslo\nN3,Cy,Bern\n';
const AFTER = 'id,name,town\nN1,Ann,Rome\nN2,Rob,Oslo\nN4,Di,Kyiv\n';

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(overrides: Partial<UiPort> = {}) {
  const ui = stubUi({ askChangeRecord: vi.fn(async () => ({ ...OPTIONS })), ...overrides });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const save = vi.spyOn(commands, 'save');
  return { ui, state, commands, save };
}

/** A file that was only read to be compared. */
const readOnly = (name: string, bytes: Uint8Array): ComparedFile => ({
  tab: null,
  loaded: { doc: doc(bytes), file: { name, bytes, handle: null, size: bytes.length }, textFile: null },
  sheetId: null,
  read: null,
});

/** A file that is open, on a disk of its own. */
function opened(state: AppState, name: string, content: string): { file: ComparedFile; disk: Disk } {
  const bytes = utf8(content);
  const disk = new Disk(name, bytes);
  const tab = state.addTab(name, doc(bytes), disk.handle);
  tab.diskStamp = { lastModified: 0, size: bytes.length };
  return { file: { tab, loaded: null, sheetId: null, read: null }, disk };
}

/** The page that the dialog would save, as its HTML, and the record in it. */
async function offered(ui: UiPort): Promise<{ html: string; record: ChangeRecord }> {
  const offer = vi.mocked(ui.offerChangeRecord);
  expect(offer).toHaveBeenCalledOnce();
  const file = new Disk('the record');
  withSaveDialog(file);
  await offer.mock.calls[0][3]();
  const json = /<script type="application\/json" id="change-record">(.*?)<\/script>/s.exec(file.text)?.[1];
  const read = readChangeRecord(json ?? '');
  if (!('record' in read)) throw new Error(read.problem);
  return { html: file.text, record: read.record };
}

/** What the page says to a reader. */
const textOf = (html: string): string => new DOMParser().parseFromString(html, 'text/html').body.textContent;

describe('the change record of two files', () => {
  it('holds the hash of each, how they were matched, and all that differs', async () => {
    const { ui, state, commands, save } = setup();
    const after = enc(AFTER.replaceAll('\n', '\r\n'), 'shift_jis');
    const comparison = state.comparisons.open(readOnly('old.csv', utf8(BEFORE)), readOnly('new.csv', after));
    await commands.compare.makeRecord(comparison, AS_TABLES);

    expect(save).not.toHaveBeenCalled();
    expect(ui.askChangeRecord).toHaveBeenCalledWith({
      of: 'comparison',
      before: 'old.csv',
      after: 'new.csv',
    });
    expect(vi.mocked(ui.offerChangeRecord).mock.calls[0].slice(0, 3)).toEqual([
      ...['new.csv', 'new.change.html', 'compared'],
    ]);
    const { html, record } = await offered(ui);
    expect(record).toMatchObject({
      ...{ of: 'comparison', note: 'Ticket 7', steps: [], leftOut: [], check: null },
      before: { name: 'old.csv', sha256: sha256(utf8(BEFORE)), rows: 4, lineEndings: 'lf' },
      after: { name: 'new.csv', sha256: sha256(after), bytes: after.length, lineEndings: 'crlf' },
      matching: { by: 'columns', columns: [{ col: 0, heading: 'id' }], repeated: 0 },
      cells: [{ row: 2, col: 1, heading: 'name', key: ['N2'], before: 'Bob', after: 'Rob' }],
      addedRows: [{ row: 3, values: ['N4', 'Di', 'Kyiv'] }],
      deletedRows: [{ row: 3, values: ['N3', 'Cy', 'Bern'] }],
    });
    // The same words as beside the comparison.
    const text = textOf(html);
    expect(text).toContain('Found 1 cell(s) with another value, 1 row(s) added, 1 row(s) removed.');
    expect(text).toContain('Rows with the same "id" were compared with each other.');
    expect(text).toContain('Other values: "name" 1 cell(s)');
    expect(text).toContain(t('changeRecord.source.read'));
  });

  it('is of the files as they are saved first, when they have edits', async () => {
    const { ui, state, commands, save } = setup();
    const [before, after] = [opened(state, 'a.csv', BEFORE), opened(state, 'b.csv', AFTER)];
    const comparison = state.comparisons.open(before.file, after.file);
    state.editCell(after.file.tab!, 2, 1, 'Robert');
    await commands.compare.makeRecord(comparison, AS_TABLES);

    expect(vi.mocked(ui.confirm).mock.calls[0].slice(0, 2)).toEqual([
      'Save Before Making the Record?',
      t('changeRecord.saveFirst.message', { names: '"b.csv"' }),
    ]);
    expect(save.mock.calls.map(([tab]) => tab)).toEqual([after.file.tab]);
    expect(after.disk.text).toBe(AFTER.replace('Rob', 'Robert'));
    const { html, record } = await offered(ui);
    expect(record.after.sha256).toBe(sha256(after.disk.bytes));
    expect(record.cells).toMatchObject([{ before: 'Bob', after: 'Robert' }]);
    expect(textOf(html)).toContain(t('changeRecord.source.opened'));
  });

  it('is not made when the user does not save, or the file could not be written', async () => {
    const { ui, state, commands, save } = setup({ confirm: vi.fn(async () => false) });
    const { file } = opened(state, 'b.csv', AFTER);
    const comparison = state.comparisons.open(readOnly('a.csv', utf8(BEFORE)), file);
    state.editCell(file.tab!, 2, 1, 'Robert');
    await commands.compare.makeRecord(comparison, AS_TABLES);
    expect(save).not.toHaveBeenCalled();

    vi.mocked(ui.confirm).mockResolvedValue(true);
    save.mockResolvedValue(undefined as never);
    await commands.compare.makeRecord(comparison, AS_TABLES);
    expect(save).toHaveBeenCalledOnce();
    expect(ui.askChangeRecord).not.toHaveBeenCalled();
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
  });

  it('is not made where the browser cannot work out a hash, which is said before anything is saved', async () => {
    vi.stubGlobal('crypto', {});
    const { ui, state, commands } = setup();
    const { file } = opened(state, 'b.csv', AFTER);
    state.editCell(file.tab!, 2, 1, 'Robert');
    const comparison = state.comparisons.open(readOnly('a.csv', utf8(BEFORE)), file);
    await commands.compare.makeRecord(comparison, AS_TABLES);
    expect(ui.notify).toHaveBeenCalledWith(t('changeRecord.needsWebCrypto'), 'error');
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
  });

  it('is not made when the user closes the dialog', async () => {
    const { ui, state, commands } = setup({ askChangeRecord: vi.fn(async () => null) });
    const comparison = state.comparisons.open(
      readOnly('a.csv', utf8(BEFORE)),
      readOnly('b.csv', utf8(AFTER)),
    );
    await commands.compare.makeRecord(comparison, AS_TABLES);
    expect(ui.offerChangeRecord).not.toHaveBeenCalled();
  });

  it('says of a workbook that is open that its file was not looked at', async () => {
    const { ui, state, commands } = setup();
    const book = RsfDocument.fromValues(
      'b.rsf',
      ',',
      AFTER.trim()
        .split('\n')
        .map((row) => row.split(',')),
      3,
    );
    const tab = state.addTab('b.rsf', book, null);
    const sheetId = book.activeSheetId;
    const comparison = state.comparisons.open(readOnly('a.csv', utf8(BEFORE)), {
      ...{ tab, loaded: null, sheetId, read: null },
    });
    await commands.compare.makeRecord(comparison, AS_TABLES);
    // A workbook need not be saved for it: no hash could be its file's anyway.
    expect(ui.confirm).not.toHaveBeenCalled();
    const { html, record } = await offered(ui);
    expect(record.after).toEqual({
      ...{ name: 'b.rsf', sheet: book.activeSheet.name, rows: 4 },
      ...{ sha256: null, bytes: null, encoding: null, bom: null, lineEndings: null },
    });
    expect(textOf(html)).toContain(t('changeRecord.source.open'));
    expect(textOf(html)).toContain(t('compare.verdict.only.table'));
  });

  it('leaves the values out, and names the columns that were not compared', async () => {
    const { ui, state, commands } = setup({
      askChangeRecord: vi.fn(async () => ({ ...OPTIONS, values: false })),
    });
    const comparison = state.comparisons.open(
      readOnly('a.csv', utf8(BEFORE)),
      readOnly('b.csv', utf8(AFTER)),
    );
    await commands.compare.makeRecord(comparison, { ...AS_TABLES, skip: new Set(['=town']) });
    const { html, record } = await offered(ui);
    expect(record).toMatchObject({
      ...{ values: false, leftOut: [{ col: 2, heading: 'town' }] },
      addedRows: [{ row: 3 }],
    });
    for (const value of ['Rob', 'Kyiv', 'N2']) expect(html).not.toContain(value);
    expect(textOf(html)).toContain('Not compared: "town".');
  });

  it('carries the result of Check Import for the file after', async () => {
    const check = { sheet: 'Members', rules: 1, cells: 2 };
    const { ui, state, commands } = setup({ importCheckSummary: vi.fn(() => check) });
    const { file } = opened(state, 'b.csv', AFTER);
    await commands.compare.makeRecord(
      state.comparisons.open(readOnly('a.csv', utf8(BEFORE)), file),
      AS_TABLES,
    );
    expect(ui.importCheckSummary).toHaveBeenCalledWith(file.tab);
    expect((await offered(ui)).record.check).toEqual(check);
  });

  it('lists as many of very much as its size lets in, and counts them all', async () => {
    const { ui, state, commands } = setup();
    const long = 'x'.repeat(4000);
    const text = (end: string): string =>
      ['id,text', ...Array.from({ length: 2000 }, (_, i) => `N${i},${long}${end}${i}`), ''].join('\n');
    const comparison = state.comparisons.open(
      readOnly('a.csv', utf8(text('a'))),
      readOnly('b.csv', utf8(text('b'))),
    );
    await commands.compare.makeRecord(comparison, AS_TABLES);
    const { html, record } = await offered(ui);
    expect(utf8(html).length).toBeLessThanOrEqual(CHANGE_RECORD_MAX_BYTES);
    expect(record.counts.cells).toBe(2000);
    expect(record.cells.length).toBeGreaterThan(300);
    expect(record.cells.length).toBeLessThan(2000);
    const listed = record.cells.length.toLocaleString('en');
    expect(html).toContain(`The first ${listed} of 2,000 are listed.`);
  });
});
