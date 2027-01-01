// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The change record of a file saved to Google Drive: Drive's own hash tells whether it holds what was sent. */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/app/drive/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/config')>()),
  driveConfigured: () => true,
}));
vi.mock('../../../src/app/drive/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/auth')>()),
  getAccessToken: async () => 'token',
}));

import { Commands } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { readChangeRecord } from '../../../src/core/csv/change-record';
import { Disk, withSaveDialog } from '../../support/disk';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Google Drive with the file `d1`, which keeps `held` of what it is sent, and says its hash as `hashOf` does. */
function fakeDrive(hashOf: (held: string) => string | undefined, keep = (sent: string): string => sent) {
  const held: string[] = [];
  const answer = vi.fn(async (url: string, { method, body }: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    expect([method, pathname]).toEqual(['PATCH', '/upload/drive/v3/files/d1']);
    // Drive gives only what it is asked for.
    expect(searchParams.get('fields')?.split(',')).toContain('sha256Checksum');
    const sent = await textOf((body as FormData).get('file') as Blob);
    held.push(keep(sent));
    return Response.json({ id: 'd1', name: 'members.csv', sha256Checksum: hashOf(keep(sent)) });
  });
  vi.stubGlobal('fetch', answer);
  return held;
}

/** jsdom's Blob is read with its FileReader alone. */
const textOf = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

/** `members.csv` from Google Drive with its cell 2 made 3, saved with its record. */
async function saveWithRecord() {
  const ui = stubUi({
    reviewCsvChanges: vi.fn(async () => ({ kind: 'record' as const })),
    askChangeRecord: vi.fn(async () => ({ note: '', values: true, headingRow: true })),
  });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = utf8('a,b\n1,2\n');
  await commands.openFiles([{ name: 'members.csv', bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  tab.drive = { fileId: 'd1', name: 'members.csv' };
  state.setReadOnly(tab, false);
  state.editCell(tab, 1, 1, '3');
  await commands.run('file.reviewChanges');
  return { ui, tab, offer: vi.mocked(ui.offerChangeRecord) };
}

const locale = getLocale();
beforeEach(() => {
  localStorage.clear();
  setLocale('en');
});
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

describe('the change record of a file on Google Drive', () => {
  it.each([
    ['the same hash', (held: string) => sha256(held).toUpperCase(), 'checked'],
    ['no hash', () => undefined, 'unchecked'],
  ])('says what is known of the file when Drive gives %s', async (_, hashOf, after) => {
    const held = fakeDrive(hashOf);
    const { tab, offer } = await saveWithRecord();
    expect(held).toEqual(['a,b\n1,3\n']);
    expect(offer.mock.calls[0].slice(0, 3)).toEqual(['members.csv', 'members.change.html', after]);
    expect(tab.doc.isDirty).toBe(false);

    const record = new Disk('members.change.html');
    withSaveDialog(record);
    await offer.mock.calls[0][3]();
    const page = new DOMParser().parseFromString(record.text, 'text/html');
    const [, , source] = page.querySelectorAll('table[aria-labelledby="files"] tbody tr:nth-child(2) > *');
    expect(source.textContent).toBe(t(`changeRecord.source.${after}` as 'changeRecord.source.checked'));
    const read = readChangeRecord(page.getElementById('change-record')!.textContent!);
    expect(read).toMatchObject({ record: { after: { sha256: sha256('a,b\n1,3\n') } } });
  });

  it('is not made when Drive holds something else, which is a save that failed', async () => {
    const held = fakeDrive(sha256, (sent) => sent.slice(0, 5));
    const { ui, tab, offer } = await saveWithRecord();
    expect(held).toEqual(['a,b\n1']);
    expect(offer).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.drive.unknownFailed'), 'error');
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.lastSave).toMatchObject({ how: 'failed', why: { key: 'notify.drive.unknownFailed' } });
  });
});
