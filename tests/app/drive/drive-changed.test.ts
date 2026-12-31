// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** A Google Drive file changed there while a tab has it open: a save asks before it overwrites that change. */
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
import { t } from '../../../src/app/i18n';
import type { UiPort } from '../../../src/app/ports/ui-port';
import { recordRecentDriveFile } from '../../../src/app/recent-drive-files';
import { AppState } from '../../../src/app/state';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { stubUi } from '../../support/stub-ui';

/** jsdom's Blob is read with its FileReader alone. */
const textOf = (blob: FormDataEntryValue | null): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob as Blob);
  });

/** Google Drive, as far as the app asks anything of it. Other content makes another version of a file. */
class FakeDrive {
  readonly files = new Map<string, { name: string; text: string; version: number }>();
  /** What was asked of it: `look`, `read`, `write` or `make`, and the file. */
  readonly asked: string[] = [];
  /** Whether it says which version of a file is the current one. */
  givesVersions = true;
  /** The status it answers the next look at a file with, instead of what it knows. */
  refusal: number | null = null;
  /** What happens as soon as it has answered. */
  afterwards: (() => void) | null = null;

  /** Somebody else puts `text` in the file. */
  change(id: string, text: string): void {
    const file = this.files.get(id)!;
    Object.assign(file, { text, version: file.version + 1 });
  }

  readonly fetch = async (url: string, { method = 'GET', body }: RequestInit): Promise<Response> => {
    const { pathname, searchParams } = new URL(url);
    const id = /\/files\/(.+)$/.exec(pathname)?.[1] ?? `new-${this.files.size}`;
    const what = { GET: searchParams.has('alt') ? 'read' : 'look', PATCH: 'write', POST: 'make' }[method]!;
    this.asked.push(`${what} ${id}`);
    if (what === 'look' && this.refusal) {
      return Response.json({ error: { message: 'Not now' } }, { status: this.refusal });
    }
    if (body instanceof FormData) {
      const { name } = JSON.parse(await textOf(body.get('metadata'))) as { name?: string };
      const before = this.files.get(id) ?? { name: 'Untitled', version: 0 };
      const text = await textOf(body.get('file'));
      this.files.set(id, { name: name ?? before.name, text, version: before.version + 1 });
    }
    const { name, text, version } = this.files.get(id)!;
    const asked = searchParams.get('fields')?.split(',') ?? [];
    const known = { id, name, ...(this.givesVersions && { headRevisionId: `${id}-v${version}` }) };
    const answer =
      what === 'read'
        ? new Response(text)
        : Response.json(Object.fromEntries(Object.entries(known).filter(([field]) => asked.includes(field))));
    this.afterwards?.();
    return answer;
  };
}

let drive: FakeDrive;
beforeEach(() => {
  localStorage.clear();
  drive = new FakeDrive();
  drive.files.set('d1', { name: 'a.csv', text: 'a,b\n', version: 1 });
  vi.stubGlobal('fetch', drive.fetch);
});
afterEach(() => vi.unstubAllGlobals());

type Answer = Awaited<ReturnType<UiPort['confirmChangedOnDrive']>>;

/** `a.csv` of Google Drive opened, with its first cell made `mine`. The question gets `answers` in turn. */
async function openEdited(...answers: Answer[]) {
  const ui = stubUi({
    chooseRecentFile: async (entries) => entries[0].id,
    confirmChangedOnDrive: vi.fn(async () => answers.shift()!),
    promptDriveName: vi.fn(async () => 'copy.csv'),
  });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  recordRecentDriveFile('d1', 'a.csv');
  await commands.run('file.openRecent');
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  state.editCell(tab, 0, 0, 'mine');
  drive.asked.length = 0;
  const save = (): Promise<boolean> => commands.save(tab, KEEP_SAVE_OPTIONS);
  return { ui, state, tab, save, question: vi.mocked(ui.confirmChangedOnDrive) };
}

describe('a Google Drive file that was changed since it was opened', () => {
  it('stays as it is, with the changes of the tab unsaved, when the save is cancelled', async () => {
    const { ui, tab, save, question } = await openEdited('cancel');
    drive.change('d1', 'a,theirs\n');
    expect(await save()).toBe(false);
    expect(question).toHaveBeenCalledExactlyOnceWith('a.csv');
    expect(drive.asked).toEqual(['look d1']);
    expect(drive.files.get('d1')?.text).toBe('a,theirs\n');
    expect([tab.doc.isDirty, tab.lastSave]).toEqual([true, undefined]);
    expect(ui.notify).not.toHaveBeenCalledWith(expect.anything(), 'error');
  });

  it('is overwritten when asked to, and the next save asks nothing', async () => {
    const { state, tab, save, question } = await openEdited('overwrite');
    drive.change('d1', 'a,theirs\n');
    expect(await save()).toBe(true);
    expect(drive.files.get('d1')?.text).toBe('mine,b\n');
    state.editCell(tab, 0, 1, 'too');
    expect(await save()).toBe(true);
    expect(drive.files.get('d1')?.text).toBe('mine,too\n');
    expect(question).toHaveBeenCalledOnce();
  });

  it('stays as it is when the tab is saved as a new file, which is the file of the tab from then on', async () => {
    const { ui, state, tab, save, question } = await openEdited('saveAs');
    drive.change('d1', 'a,theirs\n');
    expect(await save()).toBe(true);
    expect(ui.promptDriveName).toHaveBeenCalledExactlyOnceWith('a.csv');
    state.editCell(tab, 0, 1, 'too');
    expect(await save()).toBe(true);
    expect([...drive.files.values()].map(({ name, text }) => [name, text])).toEqual([
      ['a.csv', 'a,theirs\n'],
      ['copy.csv', 'mine,too\n'],
    ]);
    expect([tab.name, tab.drive?.fileId]).toEqual(['copy.csv', 'new-1']);
    expect(question).toHaveBeenCalledOnce();
  });

  it('stays as it is when the new file is given no name', async () => {
    const { ui, tab, save } = await openEdited('saveAs');
    vi.mocked(ui.promptDriveName).mockResolvedValue(null);
    drive.change('d1', 'a,theirs\n');
    expect(await save()).toBe(false);
    expect(drive.asked).toEqual(['look d1']);
    expect([tab.name, tab.drive?.fileId, tab.doc.isDirty]).toEqual(['a.csv', 'd1', true]);
  });

  it('is asked about again when it is changed once more while the question is open', async () => {
    const { save, question } = await openEdited();
    question.mockImplementationOnce(async () => {
      drive.change('d1', 'a,more\n');
      return 'overwrite';
    });
    question.mockResolvedValueOnce('cancel');
    drive.change('d1', 'a,theirs\n');
    expect(await save()).toBe(false);
    expect(question).toHaveBeenCalledTimes(2);
    expect(drive.files.get('d1')?.text).toBe('a,more\n');
  });

  it('is noticed even when it is changed while it is being opened', async () => {
    drive.afterwards = () => {
      drive.afterwards = null;
      drive.change('d1', 'a,theirs\n');
    };
    const { save, question } = await openEdited('cancel');
    await save();
    expect(question).toHaveBeenCalledOnce();
  });

  it('is noticed when the change was saved from another window of the app', async () => {
    const here = await openEdited('cancel');
    const there = await openEdited();
    there.state.editCell(there.tab, 0, 1, 'there');
    expect(await there.save()).toBe(true);
    expect(there.question).not.toHaveBeenCalled();
    expect(await here.save()).toBe(false);
    expect(here.question).toHaveBeenCalledOnce();
    expect(drive.files.get('d1')?.text).toBe('mine,there\n');
  });
});

describe('a Google Drive file that was not changed', () => {
  it('is overwritten without a question, after one look at it', async () => {
    const { save, question } = await openEdited();
    expect(await save()).toBe(true);
    expect(drive.asked).toEqual(['look d1', 'write d1']);
    expect(question).not.toHaveBeenCalled();
  });

  it('keeps the name it was given on Google Drive meanwhile, and so does the tab', async () => {
    const { tab, save, question } = await openEdited();
    drive.files.get('d1')!.name = 'renamed.csv';
    expect(await save()).toBe(true);
    expect(drive.files.get('d1')).toMatchObject({ name: 'renamed.csv', text: 'mine,b\n' });
    expect([tab.name, tab.drive?.name]).toEqual(['renamed.csv', 'renamed.csv']);
    expect(question).not.toHaveBeenCalled();
  });

  it('is overwritten without a look when Google Drive does not say which version it is', async () => {
    drive.givesVersions = false;
    const { save } = await openEdited();
    expect(await save()).toBe(true);
    expect(drive.asked).toEqual(['write d1']);
  });
});

it('a Google Drive file that cannot be looked at is not overwritten', async () => {
  const { ui, tab, save } = await openEdited();
  drive.refusal = 503;
  expect(await save()).toBe(false);
  expect(drive.files.get('d1')?.text).toBe('a,b\n');
  expect(ui.notify).toHaveBeenLastCalledWith(t('notify.drive.apiFailed', { status: '503' }), 'error');
  expect([tab.doc.isDirty, tab.lastSave?.how]).toEqual([true, 'failed']);
});
