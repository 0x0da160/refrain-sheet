// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { t, type LocaleId } from '../../../src/app/i18n';
import type { OpenedFile } from '../../../src/app/file-access';
import { importJsonTables } from '../../../src/app/commands/json-table';
import type { FileIoCommands } from '../../../src/app/commands/file-io';
import { setSuppressHistoryCapWarning } from '../../../src/app/settings';
import { installOpenFilesChannel, uninstallOpenFilesChannel } from '../../../src/app/open-elsewhere';
import { compileQuery } from '../../../src/core/search';
import { decodeBytes } from '../../../src/core/csv/encoding';
import { encodeRsf } from '../../support/rsf-single-sheet';
import { buildXlsxExport, type XlsxSheetInput } from '../../../src/core/interchange/xlsx/export';
import { asCsv, enc, utf8 } from '../../support/helpers';
import type { RsfDocument } from '../../../src/core/rsf/document';
import { isWorkbook } from '../../../src/core/editor-document';
import { stubUi as sharedStubUi, PLAIN_CSV_EXPORT } from '../../support/stub-ui';
import { pauseBetweenPresses } from '../../support/presses';

// Simulates a hosted build with Drive sync configured and a cached access
// token, without going through the real Google Identity Services sign-in.
vi.mock('../../../src/app/drive/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/app/drive/config')>();
  return { ...actual, driveConfigured: () => true };
});
vi.mock('../../../src/app/drive/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/app/drive/auth')>();
  return { ...actual, getAccessToken: vi.fn(async () => 'test-token') };
});

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return sharedStubUi({
    chooseExportCsv: vi.fn(async () => ({ ...PLAIN_CSV_EXPORT })),
    ...overrides,
  });
}

function opened(name: string, bytes: Uint8Array, handle: FileSystemFileHandle | null = null): OpenedFile {
  return { name, bytes, handle, size: bytes.length };
}

interface FakeHandle {
  handle: FileSystemFileHandle;
  written: () => Uint8Array | null;
}

function fakeHandle(options: { failWrite?: boolean } = {}): FakeHandle {
  let captured: Uint8Array | null = null;
  const handle = {
    kind: 'file',
    name: 'fake.csv',
    isSameEntry: async () => false,
    createWritable: async () => {
      if (options.failWrite) {
        throw new DOMException('denied', 'NotAllowedError');
      }
      return {
        write: async (data: Uint8Array) => {
          captured = new Uint8Array(data);
        },
        close: async () => undefined,
      };
    },
  } as unknown as FileSystemFileHandle;
  return { handle, written: () => captured };
}

/**
 * A handle backed by a tiny in-memory "disk": `getFile` reports the current
 * modification time and size, a write through the handle updates both, and
 * `touch` simulates another browser tab or app saving the same file.
 */
function diskHandle(name: string, initial: Uint8Array) {
  let bytes = initial;
  let modified = 1000;
  let writes = 0;
  const handle = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    getFile: async () => ({ lastModified: modified, size: bytes.length }),
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        bytes = new Uint8Array(data);
      },
      close: async () => {
        modified += 1;
        writes += 1;
      },
    }),
  } as unknown as FileSystemFileHandle;
  const stamp = () => ({ lastModified: modified, size: bytes.length });
  return {
    handle,
    opened: (): OpenedFile => ({ name, bytes, handle, size: bytes.length, stamp: stamp() }),
    touch: (next: Uint8Array) => {
      bytes = next;
      modified += 100;
    },
    bytes: () => bytes,
    writes: () => writes,
  };
}

/** What the browser's Save dialog is asked for: the name it suggests and the file type it offers. */
interface SaveDialogOptions {
  suggestedName: string;
  types: Array<{ description: string }>;
}

/**
 * Stands in for the browser's Save dialog: the "user" names the file `chosen`,
 * and that file is an in-memory disk the save writes into.
 */
function withSaveDialog(chosen: string) {
  const disk = diskHandle(chosen, new Uint8Array(0));
  const dialog = vi.fn(async (_options: SaveDialogOptions) => disk.handle);
  vi.stubGlobal('showSaveFilePicker', dialog);
  return { disk, dialog };
}

function setup(ui: UiPort = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  return { state, commands, ui };
}

const KEEP = { encoding: 'keep', bom: 'keep', lineEnding: 'keep' } as const;

describe('opening files', () => {
  it('opens a file into a new active tab', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('x,y\n'))]);
    expect(state.tabs.length).toBe(1);
    expect(state.activeTab?.name).toBe('a.csv');
  });

  it('shows validation results and honours Cancel', async () => {
    const ui = stubUi({ confirmValidation: vi.fn(async () => false) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('bad.csv', utf8('a,"unclosed\n'))]);
    expect(ui.confirmValidation).toHaveBeenCalledOnce();
    expect(state.tabs.length).toBe(0);
  });

  it('opens a file whose rows differ in length without asking: the status bar says so', async () => {
    const { ui, state, commands } = setup();
    await commands.openFiles([opened('uneven.csv', utf8('a,b\n1\n2,3,4\n'))]);
    expect(ui.confirmValidation).not.toHaveBeenCalled();
    expect(asCsv(state.activeTab!.doc).diagnostics).toHaveLength(2);
    // With something else that is not certain, all of them are listed.
    await commands.openFiles([opened('bad.csv', utf8('a,b\n1\n2,"unclosed\n'))]);
    expect(ui.confirmValidation).toHaveBeenCalledOnce();
  });

  it('opens malformed files losslessly when the user chooses Open Anyway', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('bad.csv', utf8('a,"unclosed\n'))]);
    expect(state.tabs.length).toBe(1);
  });

  it('activates the existing tab when the same file is opened twice', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('x\n'))]);
    await commands.openFiles([opened('b.csv', utf8('y\n'))]);
    await commands.openFiles([opened('a.csv', utf8('x\n'))]);
    expect(state.tabs.length).toBe(2);
    expect(state.activeTab?.name).toBe('a.csv');
  });

  it('refuses files over the 512 MiB limit', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const file = { name: 'huge.csv', bytes: utf8('tiny'), handle: null, size: 513 * 1024 * 1024 };
    await commands.openFiles([file]);
    expect(state.tabs.length).toBe(0);
    expect(ui.showMessage).toHaveBeenCalledOnce();
  });

  it('asks which kind to open a file whose name and content do not say, and opens nothing when cancelled', async () => {
    const chooseFileType = vi.fn(async () => null);
    const ui = stubUi({ chooseFileType });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('image.png', utf8('a,b\n'))]);
    expect(chooseFileType).toHaveBeenCalledWith('image.png', 'open');
    expect(state.tabs.length).toBe(0);
  });

  it('opens a file whose name and content do not say as the kind the user picks', async () => {
    const chooseFileType = vi.fn(async () => 'markdown' as const);
    const { state, commands } = setup(stubUi({ chooseFileType }));
    await commands.openFiles([opened('notes.dat', utf8('# Title\n'))]);
    expect(state.tabs.length).toBe(1);
    expect(state.activeTab?.name).toBe('notes.dat');
    expect(state.activeTab?.textFile?.kind).toBe('markdown');
  });

  it('does not ask for a file whose name already says what it is', async () => {
    const chooseFileType = vi.fn(async () => null);
    const { state, commands } = setup(stubUi({ chooseFileType }));
    await commands.openFiles([opened('plain.csv', utf8('a,b\n1,2\n')), opened('notes.md', utf8('# T\n'))]);
    expect(chooseFileType).not.toHaveBeenCalled();
    expect(state.tabs.length).toBe(2);
  });

  it('defaults an opened file to read-only protection (issue #443)', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('x,y\n'))]);
    const tab = state.activeTab!;
    expect(tab.readOnly).toBe(true);
    expect(state.editCell(tab, 0, 0, 'z')).toBe(false);
    expect(tab.doc.isDirty).toBe(false);
    // The status bar / File menu toggle unlocks it explicitly.
    state.setReadOnly(tab, false);
    expect(state.editCell(tab, 0, 0, 'z')).toBe(true);
  });
});

describe('opening a file that is already open', () => {
  it('switches to the tab instead of opening an .rsf file twice in this window', async () => {
    const bytes = encodeRsf({
      name: 'Sheet1',
      delimiter: ',',
      rowCount: 1,
      columnCount: 1,
      cells: [[0, 0, 'hi']],
    });
    const disk = diskHandle('doc.rsf', bytes);
    (disk.handle as unknown as { isSameEntry: (o: unknown) => Promise<boolean> }).isSameEntry = async (o) =>
      o === disk.handle;
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([disk.opened()]);
    await commands.openFiles([disk.opened()]);
    expect(state.tabs).toHaveLength(1);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.sameFile', { name: 'doc.rsf' }), 'info');
  });

  it('opens a file from another folder that has the same name and content', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const [here, there] = [1, 2].map(() => diskHandle('a.csv', utf8('a,b\n')));
    await commands.openFiles([here.opened(), there.opened()]);
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTab?.handle).toBe(there.handle);
    expect(ui.notify).not.toHaveBeenCalledWith(t('notify.sameFile', { name: 'a.csv' }), 'info');
  });

  it('goes by the name and content when the browser cannot tell whether it is the same file', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const disk = diskHandle('a.csv', utf8('a,b\n'));
    disk.handle.isSameEntry = async () => {
      throw new DOMException('another context');
    };
    await commands.openFiles([disk.opened(), disk.opened(), opened('a.csv', utf8('a,b\n'))]);
    expect(state.tabs).toHaveLength(1);
    expect(ui.notify).toHaveBeenCalledTimes(2);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.sameFile', { name: 'a.csv' }), 'info');
  });

  it('refuses a file another browser tab has open, for .csv and .rsf alike', async () => {
    // The "other tab" answers yes to every query.
    const channel = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      postMessage: (m: unknown) => {
        const { id } = m as { id: string };
        setTimeout(() => channel.onmessage?.({ data: { kind: 'open-here', id } } as MessageEvent), 0);
      },
    };
    installOpenFilesChannel(
      () => [],
      () => channel,
    );
    try {
      const ui = stubUi();
      const { state, commands } = setup(ui);
      const csv = diskHandle('a.csv', utf8('a,b\n'));
      const rsf = diskHandle(
        'doc.rsf',
        encodeRsf({ name: 'S', delimiter: ',', rowCount: 1, columnCount: 1, cells: [] }),
      );
      await commands.openFiles([csv.opened(), rsf.opened()]);
      expect(state.tabs).toHaveLength(0);
      expect(ui.notify).toHaveBeenCalledWith(t('notify.openInAnotherTab', { name: 'a.csv' }), 'warn');
      expect(ui.notify).toHaveBeenCalledWith(t('notify.openInAnotherTab', { name: 'doc.rsf' }), 'warn');
      // A file without a handle cannot be recognised and still opens.
      await commands.openFiles([opened('b.csv', utf8('x\n'))]);
      expect(state.tabs).toHaveLength(1);
    } finally {
      uninstallOpenFilesChannel();
    }
  });
});

describe('saving', () => {
  it('overwrites through a File System Access handle and resets the baseline', async () => {
    const fake = fakeHandle();
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('a,b\n'), fake.handle)]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, 'X');
    const ok = await commands.save(tab, KEEP);
    expect(ok).toBe(true);
    expect(decodeBytes(fake.written()!, 'utf-8')).toBe('X,b\n');
    expect(tab.doc.isDirty).toBe(false);
    // Undo reaches past the save, and the next save writes what it brought back.
    state.undo(tab);
    expect(tab.doc.isDirty).toBe(true);
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(decodeBytes(fake.written()!, 'utf-8')).toBe('a,b\n');
  });

  describe('the edited cells before saving', () => {
    async function openEdited(ui: UiPort) {
      const fake = fakeHandle();
      const { state, commands } = setup(ui);
      await commands.openFiles([opened('a.csv', utf8('a,b\n1,2\n'), fake.handle)]);
      const tab = state.activeTab!;
      state.setReadOnly(tab, false);
      return { fake, state, commands, tab };
    }

    it('opens only for an edited CSV file that has an original to compare with', async () => {
      const { state, commands, tab } = await openEdited(stubUi());
      expect(commands.isEnabled('file.reviewChanges')).toBe(false);
      state.editCell(tab, 1, 1, '3');
      expect(commands.isEnabled('file.reviewChanges')).toBe(true);
      tab.neverSaved = true;
      expect(commands.isEnabled('file.reviewChanges')).toBe(false);
    });

    it('saves the file as it is when Save is chosen, and never asks on a save', async () => {
      const ui = stubUi({ reviewCsvChanges: vi.fn(async () => ({ kind: 'save' as const })) });
      const { fake, state, commands, tab } = await openEdited(ui);
      state.editCell(tab, 1, 1, '3');
      await commands.run('file.reviewChanges');
      expect(ui.reviewCsvChanges).toHaveBeenCalledWith(tab, expect.any(Function));
      expect(decodeBytes(fake.written()!, 'utf-8')).toBe('a,b\n1,3\n');
      expect(tab.doc.isDirty).toBe(false);

      state.editCell(tab, 0, 0, 'z');
      await commands.save(tab, KEEP);
      expect(ui.reviewCsvChanges).toHaveBeenCalledOnce();
    });

    it('goes to the cell chosen in the list', async () => {
      const ui = stubUi({ reviewCsvChanges: vi.fn(async () => ({ kind: 'goTo' as const, row: 1, col: 1 })) });
      const { state, commands, tab } = await openEdited(ui);
      const goToCell = vi.fn();
      commands.gridActions = {
        autoFitSelectedColumns: vi.fn(),
        autoFitAllColumns: vi.fn(),
        refitColumns: vi.fn(async () => {}),
        fitFilterHeadings: vi.fn(),
        goToCell,
        commitTyping: vi.fn(),
        finishTyping: vi.fn(() => true),
      };
      state.editCell(tab, 1, 1, '3');
      await commands.run('file.reviewChanges');
      expect(goToCell).toHaveBeenCalledWith(1, 1);
      expect(tab.doc.isDirty).toBe(true);
    });
  });

  describe('when the file changed on disk since it was opened', () => {
    async function openEdited(ui: UiPort, name = 'a.csv', bytes = utf8('a,b\n')) {
      const disk = diskHandle(name, bytes);
      const { state, commands } = setup(ui);
      await commands.openFiles([disk.opened()]);
      const tab = state.activeTab!;
      state.setReadOnly(tab, false);
      state.editCell(tab, 0, 0, 'X');
      return { disk, state, commands, tab };
    }

    it('saves without asking when nothing else wrote the file, including a second save', async () => {
      const ui = stubUi();
      const { disk, state, commands, tab } = await openEdited(ui);
      expect(await commands.save(tab, KEEP)).toBe(true);
      state.editCell(tab, 0, 1, 'Y');
      expect(await commands.save(tab, KEEP)).toBe(true);
      expect(ui.confirmChangedOnDisk).not.toHaveBeenCalled();
      expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('X,Y\n');
    });

    it('asks, and Cancel leaves the other edit on disk and this tab unsaved', async () => {
      const ui = stubUi({ confirmChangedOnDisk: vi.fn(async () => 'cancel' as const) });
      const { disk, commands, tab } = await openEdited(ui);
      disk.touch(utf8('other,tab\n'));
      expect(await commands.save(tab, KEEP)).toBe(false);
      expect(ui.confirmChangedOnDisk).toHaveBeenCalledWith('a.csv');
      expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('other,tab\n');
      expect(tab.doc.isDirty).toBe(true);
    });

    it('overwrites when the user chooses Overwrite, and does not ask again next time', async () => {
      const ui = stubUi({ confirmChangedOnDisk: vi.fn(async () => 'overwrite' as const) });
      const { disk, state, commands, tab } = await openEdited(ui);
      disk.touch(utf8('other,tab\n'));
      expect(await commands.save(tab, KEEP)).toBe(true);
      expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('X,b\n');
      state.editCell(tab, 0, 1, 'Y');
      expect(await commands.save(tab, KEEP)).toBe(true);
      expect(ui.confirmChangedOnDisk).toHaveBeenCalledOnce();
    });

    it('Save As writes a different file and switches the tab to it, leaving the changed file alone', async () => {
      const copy = diskHandle('a-copy.csv', new Uint8Array(0));
      const g = globalThis as { showSaveFilePicker?: unknown };
      const prev = g.showSaveFilePicker;
      g.showSaveFilePicker = vi.fn(async () => copy.handle);
      try {
        const ui = stubUi({ confirmChangedOnDisk: vi.fn(async () => 'saveAs' as const) });
        const { disk, commands, tab } = await openEdited(ui);
        disk.touch(utf8('other,tab\n'));
        expect(await commands.save(tab, KEEP)).toBe(true);
        expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('other,tab\n');
        expect(decodeBytes(copy.bytes(), 'utf-8')).toBe('X,b\n');
        expect(tab.handle).toBe(copy.handle);
        expect(tab.name).toBe('a-copy.csv');
      } finally {
        if (prev === undefined) delete g.showSaveFilePicker;
        else g.showSaveFilePicker = prev;
      }
    });

    it('asks before overwriting an .rsf file too', async () => {
      const ui = stubUi({ confirmChangedOnDisk: vi.fn(async () => 'cancel' as const) });
      const bytes = encodeRsf({
        name: 'Sheet1',
        delimiter: ',',
        rowCount: 2,
        columnCount: 2,
        cells: [[0, 0, 'hi']],
      });
      const { disk, commands, tab } = await openEdited(ui, 'doc.rsf', bytes);
      disk.touch(utf8('newer'));
      expect(await commands.save(tab, KEEP)).toBe(false);
      expect(ui.confirmChangedOnDisk).toHaveBeenCalledWith('doc.rsf');
      expect(disk.writes()).toBe(0);
    });
  });

  it('falls back to a download save when no handle exists and reports it', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a,b\n'))]);
    const ok = await commands.save(state.activeTab!, KEEP);
    expect(ok).toBe(true);
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    const messages = (ui.notify as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(messages.some((m) => m.includes('was not overwritten'))).toBe(true);
  });

  it('asks when writing is denied, and downloads nothing unless that is chosen', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    const fake = fakeHandle({ failWrite: true });
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a,b\n'), fake.handle)]);
    const ok = await commands.save(state.activeTab!, KEEP);
    expect(ok).toBe(false);
    expect(ui.chooseAfterFailedSave).toHaveBeenCalledOnce();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('overwrites the associated Drive file instead of saving locally (issue #429)', async () => {
    const fake = fakeHandle();
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a,b\n'), fake.handle)]);
    const tab = state.activeTab!;
    tab.drive = { fileId: 'drive-file-1', name: 'a.csv' };
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, 'X');

    const calls: Array<{ url: string; method?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, method: init.method });
        return new Response(JSON.stringify({ id: 'drive-file-1', name: 'a.csv' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    try {
      const ok = await commands.save(tab, KEEP);

      expect(ok).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0].method).toBe('PATCH');
      expect(calls[0].url).toContain('/drive-file-1');
      // Neither the local file-system handle nor a browser download fired.
      expect(fake.written()).toBeNull();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(tab.doc.isDirty).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('cancels the save when characters are unrepresentable and the user declines', async () => {
    const fake = fakeHandle();
    const ui = stubUi({ confirmUnrepresentable: vi.fn(async () => false) });
    const { state, commands } = setup(ui);
    // Real Japanese content so the file is detected as Shift_JIS.
    await commands.openFiles([opened('a.csv', enc('名前,値\n', 'shift_jis'), fake.handle)]);
    expect(asCsv(state.activeTab!.doc).encoding).toBe('shift_jis');
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 1, '😀');
    const ok = await commands.save(tab, KEEP);
    expect(ok).toBe(false);
    expect(fake.written()).toBeNull();
    expect(tab.doc.isDirty).toBe(true);
  });

  it('replaces unrepresentable characters with NCRs when the user continues, and reports it', async () => {
    const fake = fakeHandle();
    const ui = stubUi({ confirmUnrepresentable: vi.fn(async () => true) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', enc('名前,値\n', 'shift_jis'), fake.handle)]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 1, '😀');
    const ok = await commands.save(tab, KEEP);
    expect(ok).toBe(true);
    expect(decodeBytes(fake.written()!, 'shift_jis')).toBe('名前,&#128512;\n');
    expect(ui.notifyNcr).toHaveBeenCalledWith([{ row: 0, col: 1, count: 1 }]);
  });

  it('warns before saving when edited cells originally held undecodable bytes', async () => {
    const fake = fakeHandle();
    const ui = stubUi({ confirmUndecodableEdit: vi.fn(async () => false) });
    const { state, commands } = setup(ui);
    const bytes = new Uint8Array([...utf8('a,'), 0xff, ...utf8('\n')]);
    await commands.openFiles([opened('a.csv', bytes, fake.handle)]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    // Reinterpret as UTF-8 so the 0xff byte is undecodable.
    state.setBaseline(tab, asCsv(tab.doc).reinterpret({ encoding: 'utf-8' }));
    state.editCell(tab, 0, 1, 'clean');
    const ok = await commands.save(tab, KEEP);
    expect(ok).toBe(false);
    expect(ui.confirmUndecodableEdit).toHaveBeenCalledWith([{ row: 0, col: 1 }]);
    expect(fake.written()).toBeNull();
  });
});

describe('closing tabs', () => {
  it('cancel keeps the dirty tab open', async () => {
    const ui = stubUi({ confirmUnsaved: vi.fn(async () => 'cancel' as const) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a\n'))]);
    state.setReadOnly(state.activeTab!, false);
    state.editCell(state.activeTab!, 0, 0, 'X');
    await commands.closeTab(state.activeTab!);
    expect(state.tabs.length).toBe(1);
  });

  it('discard closes without saving', async () => {
    const ui = stubUi({ confirmUnsaved: vi.fn(async () => 'discard' as const) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a\n'))]);
    state.setReadOnly(state.activeTab!, false);
    state.editCell(state.activeTab!, 0, 0, 'X');
    await commands.closeTab(state.activeTab!);
    expect(state.tabs.length).toBe(0);
  });

  it('save saves and then closes', async () => {
    const fake = fakeHandle();
    const ui = stubUi({ confirmUnsaved: vi.fn(async () => 'save' as const) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a\n'), fake.handle)]);
    state.setReadOnly(state.activeTab!, false);
    state.editCell(state.activeTab!, 0, 0, 'X');
    await commands.closeTab(state.activeTab!);
    expect(state.tabs.length).toBe(0);
    expect(decodeBytes(fake.written()!, 'utf-8')).toBe('X\n');
  });

  it('clean tabs close without confirmation', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a\n'))]);
    await commands.closeTab(state.activeTab!);
    expect(state.tabs.length).toBe(0);
    expect(ui.confirmUnsaved).not.toHaveBeenCalled();
  });
});

describe('new document', () => {
  it('opens a blank unsaved RSF in a new active tab without touching others', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('x,y\n'))]);
    const csvTab = state.activeTab!;
    await commands.run('file.new');
    expect(state.tabs.length).toBe(2);
    const tab = state.activeTab!;
    expect(tab.id).not.toBe(csvTab.id);
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.name.endsWith('.rsf')).toBe(true);
    // New documents are unsaved until the first save.
    expect(tab.doc.isDirty).toBe(true);
    // The original CSV tab is untouched (undo-safe).
    expect(csvTab.doc.kind).toBe('csv');
    expect(csvTab.doc.isDirty).toBe(false);
    // A newly created blank document starts editable, unlike the opened
    // existing file above (issue #443).
    expect(csvTab.readOnly).toBe(true);
    expect(tab.readOnly).toBe(false);
  });

  it('gives successive new documents distinct default names', async () => {
    const { state, commands } = setup();
    await commands.run('file.new');
    pauseBetweenPresses();
    await commands.run('file.new');
    expect(state.tabs.map((t) => t.name)).toEqual(['untitled.rsf', 'untitled-2.rsf']);
  });
});

describe('convert to RSF command', () => {
  it('opens the converted sheet in a new tab and preserves the source CSV tab', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('data.csv', utf8('a,b\n1,2\n'))]);
    const csvTab = state.activeTab!;
    state.setReadOnly(csvTab, false);
    // An unsaved edit must be carried into the conversion (current state).
    state.editCell(csvTab, 0, 0, 'X');
    await commands.run('sheet.convert');

    expect(ui.confirmConvert).toHaveBeenCalledWith('command', 'data.csv');
    expect(state.tabs.length).toBe(2);
    const rcsvTab = state.activeTab!;
    expect(rcsvTab.id).not.toBe(csvTab.id);
    expect(rcsvTab.doc.kind).toBe('rsf');
    expect(rcsvTab.name).toBe('data.rsf');
    expect(rcsvTab.doc.getValue(0, 0)).toBe('X');
    expect(rcsvTab.doc.isDirty).toBe(true);
    // Source CSV tab (and its edits) stay put.
    expect(state.tabs[0].id).toBe(csvTab.id);
    expect(csvTab.doc.kind).toBe('csv');
    expect(csvTab.doc.getValue(0, 0)).toBe('X');
    // The loading indicator was raised during conversion.
    const busyLabels = (ui.setBusy as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(busyLabels.some((l) => typeof l === 'string' && l.length > 0)).toBe(true);
    expect(busyLabels[busyLabels.length - 1]).toBeNull();
  });

  it('declining the confirmation leaves the CSV unchanged and opens no tab', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('data.csv', utf8('a,b\n'))]);
    await commands.run('sheet.convert');
    expect(state.tabs.length).toBe(1);
    expect(state.activeTab!.doc.kind).toBe('csv');
  });

  it('is enabled only for a not-yet-converted CSV document', async () => {
    const { commands } = setup();
    await commands.run('file.new');
    expect(commands.isEnabled('sheet.convert')).toBe(false); // already RSF
    await commands.openFiles([opened('c.csv', utf8('a,b\n'))]);
    expect(commands.isEnabled('sheet.convert')).toBe(true);
  });
});

describe('read-only protection (issue #443)', () => {
  it('ensureRsf refuses the implicit CSV -> RSF conversion on a protected tab while it stays protected', async () => {
    const ui = stubUi({ requestEditing: vi.fn(async () => false) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a,b\n'))]);
    const tab = state.activeTab!;
    expect(tab.readOnly).toBe(true);
    const result = await commands.ensureRsf(tab, 'formula');
    expect(result).toBeNull();
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
  });

  it('ensureRsf asks to start editing the protected book, without a dialog (#541, D-57)', async () => {
    const ui = stubUi({ requestEditing: vi.fn(async () => false) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a,b\n'))]);
    const tab = state.activeTab!;

    const result = await commands.ensureRsf(tab, 'formula');
    expect(result).toBeNull();
    expect(ui.requestEditing).toHaveBeenCalledTimes(1);
    expect(ui.requestEditing).toHaveBeenCalledWith(tab);
    expect(ui.confirm).not.toHaveBeenCalled();
    // Keeping it protected leaves the tab exactly as protected as before.
    expect(tab.readOnly).toBe(true);
    expect(tab.doc.kind).toBe('csv');
  });

  it('ensureRsf goes on to the conversion prompt once the person starts editing', async () => {
    const ui = stubUi({ requestEditing: vi.fn(async () => true) });
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a,b\n'))]);
    const tab = state.activeTab!;

    const result = await commands.ensureRsf(tab, 'formula');
    expect(tab.readOnly).toBe(false);
    // The action that needed RSF is not dropped: it continues to the usual prompt.
    expect(ui.confirmConvert).toHaveBeenCalledTimes(1);
    expect(result).not.toBeNull();
    expect(tab.doc.kind).toBe('rsf');
  });

  it('file.toggleProtect flips the active tab and back', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('a,b\n'))]);
    const tab = state.activeTab!;
    expect(tab.readOnly).toBe(true);
    await commands.run('file.toggleProtect');
    expect(tab.readOnly).toBe(false);
    await commands.run('file.toggleProtect');
    expect(tab.readOnly).toBe(true);
  });
});

describe('sheet timezone command', () => {
  it('is enabled only for an RSF (spreadsheet) tab', async () => {
    const { commands } = setup();
    await commands.run('file.new');
    expect(commands.isEnabled('sheet.timezone')).toBe(true);
    await commands.openFiles([opened('c.csv', utf8('a,b\n'))]);
    expect(commands.isEnabled('sheet.timezone')).toBe(false);
  });

  it('applies the chosen timezone, recalculates, and notifies', async () => {
    const ui = stubUi({ chooseTimezone: vi.fn(async () => 'Asia/Tokyo') });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    const before = tab.doc.timezone;
    await commands.run('sheet.timezone');
    expect(ui.chooseTimezone).toHaveBeenCalledWith(before, null);
    expect(tab.doc.timezone).toBe('Asia/Tokyo');
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('Asia/Tokyo'), 'info');
  });

  it('cancelling leaves the timezone unchanged and does not notify', async () => {
    const ui = stubUi({ chooseTimezone: vi.fn(async () => null) });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    const before = tab.doc.timezone;
    await commands.run('sheet.timezone');
    expect(tab.doc.timezone).toBe(before);
    expect(ui.notify).not.toHaveBeenCalled();
  });
});

describe('sheet display language command', () => {
  it('is enabled only for an RSF (spreadsheet) tab', async () => {
    const { commands } = setup();
    await commands.run('file.new');
    expect(commands.isEnabled('sheet.displayLanguage')).toBe(true);
    await commands.openFiles([opened('c.csv', utf8('a,b\n'))]);
    expect(commands.isEnabled('sheet.displayLanguage')).toBe(false);
  });

  it('applies the chosen display language, recalculates, and notifies', async () => {
    const ui = stubUi({ chooseDisplayLanguage: vi.fn(async (): Promise<LocaleId | null> => 'ja') });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    const before = tab.doc.displayLanguage;
    await commands.run('sheet.displayLanguage');
    expect(ui.chooseDisplayLanguage).toHaveBeenCalledWith(before, null);
    expect(tab.doc.displayLanguage).toBe('ja');
    expect(ui.notify).toHaveBeenCalledWith(expect.any(String), 'info');
  });

  it('cancelling leaves the display language unchanged and does not notify', async () => {
    const ui = stubUi({ chooseDisplayLanguage: vi.fn(async () => null) });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    const before = tab.doc.displayLanguage;
    await commands.run('sheet.displayLanguage');
    expect(tab.doc.displayLanguage).toBe(before);
    expect(ui.notify).not.toHaveBeenCalled();
  });
});

describe('sheet version history commands', () => {
  it('is enabled only for an RSF (spreadsheet) tab', async () => {
    const { commands } = setup();
    await commands.run('file.new');
    expect(commands.isEnabled('sheet.versionHistory')).toBe(true);
    await commands.openFiles([opened('c.csv', utf8('a,b\n'))]);
    expect(commands.isEnabled('sheet.versionHistory')).toBe(false);
  });

  it('clearVersionHistory is enabled only once a snapshot has been recorded', async () => {
    const { state, commands } = setup();
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    expect(commands.isEnabled('sheet.clearVersionHistory')).toBe(false);
    tab.doc.toBytes();
    expect(commands.isEnabled('sheet.clearVersionHistory')).toBe(true);
  });

  it('applies the chosen enabled state and notifies', async () => {
    const ui = stubUi({
      chooseVersionHistory: vi.fn(async () => ({
        kind: 'save' as const,
        enabled: false,
        maxOverride: undefined,
      })),
    });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    expect(tab.doc.historyEnabled).toBe(true);
    await commands.run('sheet.versionHistory');
    expect(ui.chooseVersionHistory).toHaveBeenCalledWith(true, undefined, [], expect.anything());
    expect(tab.doc.historyEnabled).toBe(false);
    expect(ui.notify).toHaveBeenCalledWith(expect.any(String), 'info');
  });

  it('applies a chosen retained-snapshot cap override and notifies distinctly from enabled/disabled', async () => {
    const ui = stubUi({
      chooseVersionHistory: vi.fn(async () => ({ kind: 'save' as const, enabled: true, maxOverride: 5 })),
    });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    await commands.run('sheet.versionHistory');
    expect(tab.doc.historyMaxOverride).toBe(5);
    expect(ui.notify).toHaveBeenCalledWith(expect.any(String), 'info');
  });

  it('cancelling the version history dialog changes nothing and does not notify', async () => {
    const ui = stubUi({ chooseVersionHistory: vi.fn(async () => null) });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    await commands.run('sheet.versionHistory');
    expect(tab.doc.historyEnabled).toBe(true);
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('restoring a snapshot asks for confirmation and, once confirmed, replaces content and clears undo/redo', async () => {
    const ui = stubUi({
      chooseVersionHistory: vi.fn(async () => ({ kind: 'restore' as const, index: 0 })),
      confirm: vi.fn(async () => true),
    });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    tab.doc.setCell(0, 0, 'v1');
    tab.doc.toBytes(); // snapshot 0
    tab.doc.setCell(0, 0, 'v2');
    tab.history.push({
      label: 'edit',
      ops: [{ type: 'cells', changes: [{ row: 0, col: 0, before: 'v1', after: 'v2' }] }],
    });
    expect(tab.history.canUndo).toBe(true);

    await commands.run('sheet.versionHistory');
    expect(ui.confirm).toHaveBeenCalled();
    expect(tab.doc.getValue(0, 0)).toBe('v1');
    expect(tab.history.canUndo).toBe(false);
    expect(ui.notify).toHaveBeenCalledWith(expect.any(String), 'info');
  });

  it.each([
    ['v1', 0],
    ['v2', 1],
  ])(
    'goes back to %s when it is picked, though the file was saved since the list was shown',
    async (picked, index) => {
      const ui = stubUi({
        chooseVersionHistory: vi.fn(async () => {
          // The panel stays open beside the sheet. This save deletes v1, the oldest of the two it shows.
          doc.setCell(0, 0, 'v3');
          doc.toBytes();
          return { kind: 'restore' as const, index };
        }),
        confirm: vi.fn(async () => true),
      });
      const { state, commands } = setup(ui);
      await commands.run('file.new');
      const doc = state.activeTab!.doc as RsfDocument;
      doc.setHistoryMaxOverride(2);
      for (const value of ['v1', 'v2']) {
        doc.setCell(0, 0, value);
        doc.toBytes();
      }
      await commands.run('sheet.versionHistory');
      expect(doc.getValue(0, 0)).toBe(picked);
    },
  );

  it('declining the restore confirmation changes nothing', async () => {
    const ui = stubUi({
      chooseVersionHistory: vi.fn(async () => ({ kind: 'restore' as const, index: 0 })),
      confirm: vi.fn(async () => false),
    });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    tab.doc.setCell(0, 0, 'v1');
    tab.doc.toBytes();
    tab.doc.setCell(0, 0, 'v2');
    await commands.run('sheet.versionHistory');
    expect(tab.doc.getValue(0, 0)).toBe('v2');
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('confirming clearVersionHistory discards every recorded snapshot', async () => {
    const ui = stubUi({ confirm: vi.fn(async () => true) });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    tab.doc.toBytes();
    expect(tab.doc.history.length).toBe(1);
    await commands.run('sheet.clearVersionHistory');
    expect(ui.confirm).toHaveBeenCalled();
    expect(tab.doc.history).toEqual([]);
    expect(ui.notify).toHaveBeenCalledWith(expect.any(String), 'info');
  });

  it('declining the clearVersionHistory confirmation keeps recorded snapshots', async () => {
    const ui = stubUi({ confirm: vi.fn(async () => false) });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (tab.doc.kind !== 'rsf') throw new Error('expected an RSF document');
    tab.doc.toBytes();
    await commands.run('sheet.clearVersionHistory');
    expect(tab.doc.history.length).toBe(1);
    expect(ui.notify).not.toHaveBeenCalled();
  });
});

describe('the question before a save that deletes old versions', () => {
  beforeEach(() => {
    setSuppressHistoryCapWarning(false);
  });

  /** An RSF file that keeps `max` versions and has `kept` of them, with one change since the newest. */
  async function changedFile(max: number | null, kept: number, answer: boolean) {
    const fake = fakeHandle();
    const ui = stubUi({ confirmHistoryCapExceeded: vi.fn(async () => answer) });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    const doc = tab.doc as RsfDocument;
    tab.handle = fake.handle;
    const save = () => commands.save(tab, KEEP);
    for (let version = 1; version <= kept; version++) {
      doc.setCell(0, 0, `v${version}`);
      await save();
    }
    doc.setHistoryMaxOverride(max);
    doc.setCell(0, 0, 'changed');
    const saved = fake.written();
    return { ui, commands, doc, name: tab.name, save, wrote: () => fake.written() !== saved };
  }

  it('says how many go, and Cancel writes nothing and keeps them all', async () => {
    const { ui, doc, name, save, wrote } = await changedFile(2, 2, false);
    const before = doc.history;
    expect(await save()).toBe(false);
    expect(ui.confirmHistoryCapExceeded).toHaveBeenCalledExactlyOnceWith(name, 2, 1);
    expect(wrote()).toBe(false);
    expect(doc.history).toBe(before);
    expect(doc.isDirty).toBe(true);
  });

  it('deletes that many once it is confirmed: several after the limit was lowered', async () => {
    const { ui, doc, name, save, wrote } = await changedFile(2, 5, true);
    expect(await save()).toBe(true);
    expect(ui.confirmHistoryCapExceeded).toHaveBeenCalledExactlyOnceWith(name, 2, 4);
    expect(doc.history).toHaveLength(2);
    expect(wrote()).toBe(true);
  });

  it('is not asked when the save adds no version, and so deletes none', async () => {
    const { ui, doc, save, wrote } = await changedFile(2, 2, false);
    doc.setCell(0, 0, 'v2');
    expect(doc.isDirty).toBe(true);
    expect(await save()).toBe(true);
    expect(ui.confirmHistoryCapExceeded).not.toHaveBeenCalled();
    expect(doc.history).toHaveLength(2);
    expect(wrote()).toBe(true);
  });

  it.each([
    ['there is room for one more', 3],
    ['the limit is the most a file can have', null],
  ])('is not asked while %s', async (_, max) => {
    const { ui, save } = await changedFile(max, 2, false);
    expect(await save()).toBe(true);
    expect(ui.confirmHistoryCapExceeded).not.toHaveBeenCalled();
  });

  it('is not asked again in this browser once it is turned off', async () => {
    setSuppressHistoryCapWarning(true);
    const { ui, doc, save } = await changedFile(2, 2, false);
    expect(await save()).toBe(true);
    expect(ui.confirmHistoryCapExceeded).not.toHaveBeenCalled();
    expect(doc.history).toHaveLength(2);
  });

  it('is asked again once File > Settings… turns it on again', async () => {
    setSuppressHistoryCapWarning(true);
    const { ui, commands, save } = await changedFile(2, 2, false);
    vi.mocked(ui.chooseSettings).mockImplementation(async (current) => {
      expect(current.askBeforeDroppingVersions).toBe(false);
      return { ...current, askBeforeDroppingVersions: true };
    });
    await commands.run('app.settings');
    expect(await save()).toBe(false);
    expect(ui.confirmHistoryCapExceeded).toHaveBeenCalledOnce();
  });
});

describe('opening files by format', () => {
  it('opens a current .rsf container as a spreadsheet tab', async () => {
    const { state, commands } = setup();
    const bytes = encodeRsf({
      name: 'Sheet1',
      delimiter: ',',
      rowCount: 2,
      columnCount: 2,
      cells: [[0, 0, 'hi']],
    });
    await commands.openFiles([opened('doc.rsf', bytes)]);
    const tab = state.activeTab!;
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.name).toBe('doc.rsf');
    expect(tab.doc.getValue(0, 0)).toBe('hi');
  });

  it('refuses a file in the older binary format with a clear message, opening no tab', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    // The first bytes of the binary container earlier releases wrote.
    const bytes = new Uint8Array([0x52, 0x43, 0x53, 0x56, 2, 0, 0, 0, ...new Array(16).fill(0)]);
    await commands.openFiles([opened('old.rcsv', bytes)]);
    expect(state.tabs).toHaveLength(0);
    expect(ui.showMessage).toHaveBeenCalledWith(
      t('dialog.rsfInvalid.title'),
      t('dialog.rsfInvalid.message', { name: 'old.rcsv', reason: t('dialog.rsfInvalid.legacyFormat') }),
    );
  });

  it('opens a .xlsx workbook with every worksheet, under its own name and with nothing to save', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const sheets: XlsxSheetInput[] = [
      { name: 'Alpha', rows: [['a', 'b']] },
      { name: 'Beta', rows: [['c']] },
    ];
    const { bytes } = (await buildXlsxExport(sheets))!;
    await commands.openFiles([opened('book.xlsx', bytes)]);
    const tab = state.activeTab!;
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.name).toBe('book.xlsx');
    expect(tab.handle).toBeNull();
    expect(tab.doc.isDirty).toBe(false);
    expect(ui.confirm).not.toHaveBeenCalled(); // the "not a CSV" prompt must not fire for .xlsx
    if (tab.doc.kind === 'rsf') {
      expect(tab.doc.sheets.map((s) => s.name)).toEqual(['Alpha', 'Beta']);
      expect(tab.doc.getSheetDisplayValue(tab.doc.sheets[0].id, 0, 0)).toBe('a');
    }
    const notes = (ui.notify as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(notes).toEqual([t('notify.xlsxOpened', { name: 'book.xlsx' })]);
  });

  it('reports an unreadable .xlsx without creating a tab', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('broken.xlsx', utf8('not actually a zip'))]);
    expect(state.tabs).toHaveLength(0);
    expect(ui.showMessage).toHaveBeenCalledWith(
      expect.stringContaining('XLSX'),
      expect.stringContaining('broken.xlsx'),
    );
  });
});

describe('opening and saving Markdown, JSON, YAML, and text files', () => {
  it('shows the tab again once it knows its kind, so the status bar names it', async () => {
    const { state, commands } = setup(stubUi());
    const seen: Array<string | null> = [];
    state.subscribe((event) => {
      if (event === 'tabs') {
        seen.push(state.activeTab?.textFile?.kind ?? null);
      }
    });
    await commands.openFiles([diskHandle('notes.md', utf8('# Hi\n')).opened()]);
    expect(seen[seen.length - 1]).toBe('markdown');
  });

  it.each([
    ['notes.md', 'markdown'],
    ['data.json', 'json'],
    ['ci.yml', 'yaml'],
    ['memo.txt', 'text'],
    ['query.sql', 'text'],
    ['app.log', 'text'],
  ] as const)('opens %s in the %s editor with its own name and handle', async (name, kind) => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const disk = diskHandle(name, utf8('hello\n'));
    await commands.openFiles([disk.opened()]);
    const tab = state.activeTab!;
    expect(tab.name).toBe(name);
    expect(tab.handle).toBe(disk.handle);
    expect(tab.textFile?.kind).toBe(kind);
    expect(ui.confirm).not.toHaveBeenCalled();
    const doc = tab.doc.kind === 'rsf' ? tab.doc : null;
    expect(doc?.sheets).toHaveLength(1);
    expect(doc?.sheets[0].kind).toBe(kind);
    expect(doc?.sheets[0].getValue(0, 0)).toBe('hello\n');
    expect(doc?.isDirty).toBe(false);
  });

  it('saves the edited text back into the same file, keeping CRLF', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const disk = diskHandle('ci.yaml', utf8('a: 1\r\nb: 2\r\n'));
    await commands.openFiles([disk.opened()]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, 'a: 1\nb: 3\n');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('a: 1\r\nb: 3\r\n');
    expect(tab.name).toBe('ci.yaml');
    expect(tab.doc.isDirty).toBe(false);
    expect(ui.explainRsfSave).not.toHaveBeenCalled();
    // A second save after another edit still goes to the same file without asking.
    state.editCell(tab, 0, 0, 'a: 2\n');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('a: 2\r\n');
    expect(ui.confirmChangedOnDisk).not.toHaveBeenCalled();
  });

  it('remembers the size of the file it opened and of each save, for the status bar', async () => {
    const { state, commands } = setup();
    const disk = diskHandle('ci.yaml', utf8('a: 1\n'));
    await commands.openFiles([disk.opened()]);
    const tab = state.activeTab!;
    expect(tab.fileSize).toBe(5);
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, 'a: 12\n');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(tab.fileSize).toBe(6);
  });

  it('changes only the edited line of a text file with mixed line endings and broken characters', async () => {
    const { state, commands } = setup();
    const bytes = (edited: string) =>
      Uint8Array.from([...utf8(`設定ファイル\r\n${edited}\nc `), 0xe3, 0x81, 13, 10]);
    const disk = diskHandle('app.txt', bytes('b'));
    await commands.openFiles([disk.opened()]);
    const tab = state.activeTab!;
    expect(tab.textFile).toMatchObject({ lineEnding: 'crlf', mixedLineEndings: true, undecodable: true });
    state.setReadOnly(tab, false);
    for (const edited of ['b2', 'b3']) {
      state.editCell(tab, 0, 0, `設定ファイル\n${edited}\nc \ufffd\n`);
      expect(await commands.save(tab, KEEP)).toBe(true);
      expect(Array.from(disk.bytes())).toEqual(Array.from(bytes(edited)));
    }
    expect(tab.doc.isDirty).toBe(false);
  });

  it('File > Save with Options writes a text file in the chosen encoding, and later saves keep it', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const disk = diskHandle('app.txt', utf8('設定\r\nb\n'));
    await commands.openFiles([disk.opened()]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, '設定\nb😀\n');
    expect(commands.isEnabled('file.saveOptions')).toBe(true);

    // The question names the encoding that was chosen; Cancel writes nothing.
    vi.mocked(ui.chooseSaveOptions).mockResolvedValue({ ...KEEP, encoding: 'shift_jis' });
    vi.mocked(ui.confirmUnrepresentable).mockResolvedValueOnce(false);
    await commands.run('file.saveOptions');
    expect(ui.confirmUnrepresentable).toHaveBeenCalledWith(t('encoding.shift_jis'), { chars: ['😀'] });
    expect(disk.writes()).toBe(0);
    expect(tab.textFile?.encoding).toBe('utf-8');

    state.editCell(tab, 0, 0, '設定\nb2\n');
    pauseBetweenPresses();
    await commands.run('file.saveOptions');
    expect(decodeBytes(disk.bytes(), 'shift_jis')).toBe('設定\r\nb2\n');
    expect(tab.doc.isDirty).toBe(false);
    state.editCell(tab, 0, 0, '設定\nb3\n');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(decodeBytes(disk.bytes(), 'shift_jis')).toBe('設定\r\nb3\n');

    // With a second sheet, Save writes a new .rsf file, which has no options.
    if (tab.doc.kind === 'rsf') {
      tab.doc.insertSheetAt(1, tab.doc.createWorksheet('Sheet2'));
    }
    expect(commands.isEnabled('file.saveOptions')).toBe(false);
  });

  it('Encoding & Line Endings sets the format for the next save, and writes nothing itself (D-121)', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    for (const [name, text] of [
      ['app.txt', '設定\r\nb\n'],
      ['a.csv', '設定,1\r\nb,2\r\n'],
    ]) {
      const disk = diskHandle(name, utf8(text));
      await commands.openFiles([disk.opened()]);
      const tab = state.activeTab!;
      state.setReadOnly(tab, false);
      vi.mocked(ui.chooseWrittenFormat).mockResolvedValueOnce({
        ...KEEP,
        encoding: 'shift_jis',
        lineEnding: 'lf',
      });
      pauseBetweenPresses();
      await commands.run('file.writtenFormat');
      expect(disk.writes()).toBe(0);
      expect(tab.doc.isDirty).toBe(true);

      // What the file has already is nothing to save, so choosing it again takes the choice back.
      vi.mocked(ui.chooseWrittenFormat).mockResolvedValueOnce({ ...KEEP, encoding: 'utf-8' });
      pauseBetweenPresses();
      await commands.run('file.writtenFormat');
      expect(tab.doc.isDirty).toBe(false);

      vi.mocked(ui.chooseWrittenFormat).mockResolvedValueOnce({
        ...KEEP,
        encoding: 'shift_jis',
        lineEnding: 'lf',
      });
      pauseBetweenPresses();
      await commands.run('file.writtenFormat');
      // Work goes on, and the plain Save writes it that way.
      state.editCell(tab, 0, 0, name === 'a.csv' ? '設定2' : '設定2\nb\n');
      pauseBetweenPresses();
      await commands.run('file.save');
      expect(decodeBytes(disk.bytes(), 'shift_jis')).toBe(name === 'a.csv' ? '設定2,1\nb,2\n' : '設定2\nb\n');
      expect(tab.doc.isDirty).toBe(false);
      expect(tab.saveAs).toBeNull();
    }
  });

  it('File > New Markdown / JSON / YAML opens an empty editor that saves as UTF-8 text', async () => {
    const { state, commands } = setup();
    await commands.run('file.newJson');
    const tab = state.activeTab!;
    expect(tab.name).toBe('untitled.json');
    expect(tab.textFile).toMatchObject({ kind: 'json', encoding: 'utf-8', bom: false, lineEnding: 'lf' });
    expect(tab.doc.isDirty).toBe(false);
    expect(tab.fileSize).toBeNull();
    pauseBetweenPresses();
    await commands.run('file.newJson');
    expect(state.activeTab!.name).toBe('untitled-2.json');
    await commands.run('file.newMarkdown');
    expect(state.activeTab!.name).toBe('untitled.md');
    await commands.run('file.newYaml');
    expect(state.activeTab!.name).toBe('untitled.yaml');
    const yaml = state.activeTab!;
    state.editCell(yaml, 0, 0, 'a: 1\n');
    expect(await commands.save(yaml, KEEP)).toBe(true);
    expect(yaml.fileSize).toBe(5);
    expect(yaml.textFile?.savedText).toBe('a: 1\n');
    await commands.run('file.newText');
    const text = state.activeTab!;
    expect(text.name).toBe('untitled.txt');
    expect(text.textFile).toMatchObject({ kind: 'text', encoding: 'utf-8', lineEnding: 'lf' });
    expect(isWorkbook(text.doc) && text.doc.activeSheet.kind).toBe('text');
  });

  it('saves a new .rsf file instead once a second sheet is added, leaving the original alone', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const disk = diskHandle('notes.md', utf8('# hi\n'));
    await commands.openFiles([disk.opened()]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    if (tab.doc.kind === 'rsf') {
      tab.doc.insertSheetAt(1, tab.doc.createWorksheet('Sheet2'));
    }
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('# hi\n');
    expect(disk.writes()).toBe(0);
    expect(tab.name).toBe('notes.rsf');
    expect(tab.handle).toBeNull();
    expect(tab.textFile).toBeNull();
    expect(ui.notify).toHaveBeenCalledWith(t('notify.textFileAsRsf', { name: 'notes.md' }), 'warn');
  });

  describe('saving a new Markdown, JSON, YAML, or text file', () => {
    let downloads: MockInstance;
    beforeEach(() => {
      // A download is an anchor click on an object URL; neither may happen.
      URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = vi.fn();
      downloads = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {});
    });
    afterEach(() => {
      downloads.mockRestore();
      vi.unstubAllGlobals();
    });

    it.each([
      ['file.newMarkdown', 'untitled.md', 'Markdown', 'notes.md'],
      ['file.newJson', 'untitled.json', 'JSON', 'data.json'],
      ['file.newYaml', 'untitled.yaml', 'YAML', 'ci.yaml'],
      ['file.newText', 'untitled.txt', 'Text', 'memo.txt'],
    ] as const)(
      '%s: the first save asks for the file name, and later saves overwrite that file',
      async (command, suggested, description, chosen) => {
        const { disk, dialog } = withSaveDialog(chosen);
        const ui = stubUi();
        const { state, commands } = setup(ui);
        await commands.run(command);
        const tab = state.activeTab!;
        expect(tab.handle).toBeNull();
        state.editCell(tab, 0, 0, 'こんにちは\n');

        // The dialog has to open inside the user's click, so it is open before
        // the save has awaited anything, and nothing is written until it is answered.
        const first = commands.save(tab, KEEP);
        expect(dialog).toHaveBeenCalledTimes(1);
        expect(dialog.mock.calls[0][0].suggestedName).toBe(suggested);
        expect(dialog.mock.calls[0][0].types[0].description).toBe(description);
        expect(disk.writes()).toBe(0);
        expect(await first).toBe(true);

        expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('こんにちは\n');
        expect(tab.handle).toBe(disk.handle);
        expect(tab.name).toBe(chosen);
        expect(tab.fileSize).toBe(disk.bytes().length);
        expect(tab.doc.isDirty).toBe(false);
        expect(ui.notify).toHaveBeenLastCalledWith(t('notify.savedAs', { name: chosen }), 'info');

        // The second save goes into the same file: no dialog, no download.
        state.editCell(tab, 0, 0, 'second\n');
        expect(await commands.save(tab, KEEP)).toBe(true);
        expect(ui.notify).toHaveBeenLastCalledWith(t('notify.savedOverwrite'), 'info');
        expect(dialog).toHaveBeenCalledTimes(1);
        expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('second\n');
        expect(disk.writes()).toBe(2);
        expect(ui.confirmChangedOnDisk).not.toHaveBeenCalled();
        expect(downloads).not.toHaveBeenCalled();
      },
    );

    it('cancelling the Save dialog saves nothing and leaves the new file unsaved', async () => {
      const dialog = vi.fn(async () => {
        throw new DOMException('The user aborted a request.', 'AbortError');
      });
      vi.stubGlobal('showSaveFilePicker', dialog);
      const ui = stubUi();
      const { state, commands } = setup(ui);
      await commands.run('file.newMarkdown');
      const tab = state.activeTab!;
      state.editCell(tab, 0, 0, '# Draft\n');
      expect(await commands.save(tab, KEEP)).toBe(false);
      expect(dialog).toHaveBeenCalledTimes(1);
      expect(tab.handle).toBeNull();
      expect(tab.name).toBe('untitled.md');
      expect(tab.doc.isDirty).toBe(true);
      expect(downloads).not.toHaveBeenCalled();
      expect(ui.notify).not.toHaveBeenCalled();
      // The next save asks again.
      expect(await commands.save(tab, KEEP)).toBe(false);
      expect(dialog).toHaveBeenCalledTimes(2);
    });

    it('closing a changed new file and choosing Save asks for its name before it closes', async () => {
      const { disk, dialog } = withSaveDialog('notes.md');
      const ui = stubUi({ confirmUnsaved: vi.fn(async () => 'save' as const) });
      const { state, commands } = setup(ui);
      await commands.run('file.newMarkdown');
      const tab = state.activeTab!;
      state.editCell(tab, 0, 0, 'draft\n');
      await commands.closeTab(tab);
      expect(dialog).toHaveBeenCalledTimes(1);
      expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('draft\n');
      expect(state.tabs).toHaveLength(0);
    });

    it('downloads under the tab name when the browser has no Save dialog', async () => {
      vi.stubGlobal('showSaveFilePicker', undefined);
      const ui = stubUi();
      const { state, commands } = setup(ui);
      await commands.run('file.newMarkdown');
      const tab = state.activeTab!;
      state.editCell(tab, 0, 0, '# Hi\n');
      expect(await commands.save(tab, KEEP)).toBe(true);
      expect(downloads).toHaveBeenCalledTimes(1);
      expect(tab.handle).toBeNull();
      expect(tab.doc.isDirty).toBe(false);
      expect(ui.notify).toHaveBeenCalledWith(t('notify.savedDownload', { name: 'untitled.md' }), 'info');
    });

    it('a file opened with its own handle still saves into it without the Save dialog', async () => {
      const { dialog } = withSaveDialog('other.md');
      const { state, commands } = setup();
      const disk = diskHandle('notes.md', utf8('# hi\n'));
      await commands.openFiles([disk.opened()]);
      const tab = state.activeTab!;
      state.setReadOnly(tab, false);
      state.editCell(tab, 0, 0, '# hello\n');
      expect(await commands.save(tab, KEEP)).toBe(true);
      expect(dialog).not.toHaveBeenCalled();
      expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('# hello\n');
      expect(tab.name).toBe('notes.md');
    });
  });

  it('imports a .json array of objects as a table from File > Import JSON as Table', async () => {
    const { state, commands } = setup();
    const { parts } = commands as unknown as { parts: { fileIo: FileIoCommands } };
    await importJsonTables(parts.fileIo, [opened('rows.json', utf8('[{"a":1,"b":"x"},{"a":2,"b":"y"}]'))]);
    const tab = state.activeTab!;
    expect(tab.name).toBe('rows.rsf');
    expect(tab.textFile).toBeNull();
    expect(tab.doc.getValue(0, 1)).toBe('b');
    expect(tab.doc.getValue(1, 1)).toBe('x');
    expect(tab.doc.getValue(2, 0)).toBe('2');
  });

  it('says why a .json file is no table, with the way to the help on what is', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const { parts } = commands as unknown as { parts: { fileIo: FileIoCommands } };
    await importJsonTables(parts.fileIo, [opened('one.json', utf8('{"a":1}'))]);
    expect(state.tabs).toHaveLength(0);
    expect(ui.showMessage).toHaveBeenCalledWith(
      t('dialog.jsonInvalid.title'),
      expect.stringContaining(t('dialog.jsonInvalid.notAnArray')),
      'jsonTable',
    );
  });
});

describe('saving a new CSV file', () => {
  let downloads: MockInstance;
  beforeEach(() => {
    // A download is an anchor click on an object URL; neither may happen while the dialog is there.
    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    downloads = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {});
  });
  afterEach(() => {
    downloads.mockRestore();
    vi.unstubAllGlobals();
  });

  it('the first save asks for the file name, and later saves overwrite that file', async () => {
    const { disk, dialog } = withSaveDialog('sales.csv');
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.run('file.newCsv');
    const tab = state.activeTab!;
    expect(tab.handle).toBeNull();
    state.editCell(tab, 0, 0, 'item');

    // The dialog opens inside the save call, before anything is awaited, and nothing is written until it is answered.
    const first = commands.save(tab, KEEP);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(dialog.mock.calls[0][0].suggestedName).toBe('untitled.csv');
    expect(dialog.mock.calls[0][0].types[0].description).toBe('CSV');
    expect(disk.writes()).toBe(0);
    expect(await first).toBe(true);

    expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('item\n');
    expect(tab.handle).toBe(disk.handle);
    expect(tab.name).toBe('sales.csv');
    expect(tab.neverSaved).toBe(false);
    expect(tab.doc.isDirty).toBe(false);
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.savedAs', { name: 'sales.csv' }), 'info');

    // The second save goes into the same file: no dialog, no download.
    state.editCell(tab, 0, 0, 'items');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.savedOverwrite'), 'info');
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('items\n');
    expect(disk.writes()).toBe(2);
    expect(ui.confirmChangedOnDisk).not.toHaveBeenCalled();
    expect(downloads).not.toHaveBeenCalled();
  });

  it('a new TSV is separated by tabs and offered as a .tsv file, also after a column is added', async () => {
    const { disk, dialog } = withSaveDialog('sales.tsv');
    const { state, commands } = setup(stubUi());
    await commands.run('file.newTsv');
    const tab = state.activeTab!;
    expect(tab.name).toBe('untitled.tsv');
    state.editCell(tab, 0, 0, 'item');
    await commands.run('sheet.addColumn');
    state.editCell(tab, 0, 1, 'a,b');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(dialog.mock.calls[0][0]).toMatchObject({
      suggestedName: 'untitled.tsv',
      types: [{ description: 'TSV', accept: { 'text/tab-separated-values': ['.tsv'] } }],
    });
    expect(decodeBytes(disk.bytes(), 'utf-8')).toBe('item\ta,b\n');
    expect(asCsv(tab.doc).delimiter).toBe('\t');
  });

  it('cancelling the Save dialog saves nothing and leaves the new file unsaved', async () => {
    const dialog = vi.fn(async () => {
      throw new DOMException('The user aborted a request.', 'AbortError');
    });
    vi.stubGlobal('showSaveFilePicker', dialog);
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.run('file.newCsv');
    const tab = state.activeTab!;
    state.editCell(tab, 0, 0, 'draft');
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(tab.handle).toBeNull();
    expect(tab.name).toBe('untitled.csv');
    expect(tab.neverSaved).toBe(true);
    expect(tab.doc.isDirty).toBe(true);
    expect(downloads).not.toHaveBeenCalled();
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('downloads under the tab name when the browser has no Save dialog', async () => {
    vi.stubGlobal('showSaveFilePicker', undefined);
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.run('file.newCsv');
    const tab = state.activeTab!;
    state.editCell(tab, 0, 0, 'hi');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(downloads).toHaveBeenCalledTimes(1);
    expect(tab.handle).toBeNull();
    expect(tab.doc.isDirty).toBe(false);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.savedDownload', { name: 'untitled.csv' }), 'info');
  });

  it('a CSV that was opened without a file still downloads on save, as before', async () => {
    const { dialog } = withSaveDialog('other.csv');
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('people.csv', utf8('id,name\n1,Ann\n'))]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 1, 1, 'Bo');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(dialog).not.toHaveBeenCalled();
    expect(downloads).toHaveBeenCalledTimes(1);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.savedDownload', { name: 'people.csv' }), 'info');
  });

  it('says once that a file it cannot write to is downloaded, when that is chosen', async () => {
    const handle = {
      createWritable: async () => {
        throw new Error('not allowed');
      },
    } as unknown as FileSystemFileHandle;
    const ui = stubUi({ chooseAfterFailedSave: vi.fn(async () => 'download' as const) });
    const { state, commands } = setup(ui);
    await commands.openFiles([{ ...opened('people.csv', utf8('id,name\n1,Ann\n')), handle }]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 1, 1, 'Bo');
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(downloads).toHaveBeenCalledTimes(1);
    expect(vi.mocked(ui.notify).mock.calls).toEqual([
      [t('notify.savedDownloadInstead', { name: 'people.csv' }), 'info'],
    ]);
  });

  it('Save with Options names the download only when the browser has no Save dialog', async () => {
    withSaveDialog('sales.csv');
    const ui = stubUi();
    const { state, commands } = setup(ui);
    const { parts } = commands as unknown as { parts: { fileIo: FileIoCommands } };
    await commands.run('file.newCsv');
    const tab = state.activeTab!;
    await parts.fileIo.saveWithOptions(tab);
    expect(ui.chooseSaveOptions).toHaveBeenLastCalledWith(tab, null);

    vi.stubGlobal('showSaveFilePicker', undefined);
    await parts.fileIo.saveWithOptions(tab);
    expect(ui.chooseSaveOptions).toHaveBeenLastCalledWith(
      tab,
      t('save.downloadNote', { name: 'untitled.csv' }),
    );
  });
});

describe('adding sheets from CSV files', () => {
  it('adds each CSV file as a sheet after the active one, named after the file, as one undo step each', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const tab = state.activeTab!;
    const { parts } = commands as unknown as { parts: { fileIo: FileIoCommands } };
    await parts.fileIo.opening.addSheetsFromFiles(tab, [
      opened('顧客.csv', enc('名前,市\n山田,東京\n', 'shift_jis')),
      opened('Sheet1.csv', utf8('a,b\n')),
    ]);
    const doc = tab.doc as RsfDocument;
    expect(doc.sheets.map((s) => s.name)).toEqual(['Sheet1', '顧客', 'Sheet1 (2)']);
    expect(doc.sheetByName('顧客')!.getValue(1, 1)).toBe('東京');
    expect(doc.activeSheet.name).toBe('Sheet1 (2)');
    expect(ui.notify).toHaveBeenCalledWith(
      t('notify.fileSheetAdded', { name: '顧客', file: '顧客.csv' }),
      'info',
    );
    state.undo(tab);
    expect(doc.sheets.map((s) => s.name)).toEqual(['Sheet1', '顧客']);
  });

  it('hands over from the Add Sheet dialog to the CSV file chooser', async () => {
    const ui = stubUi({
      promptSheetName: vi.fn(async () => ({ name: '', kind: 'grid' as const, fromCsv: true as const })),
    });
    const { state, commands } = setup(ui);
    await commands.run('file.new');
    const run = vi.spyOn(commands, 'run');
    const picker = vi.fn(async () => []);
    (globalThis as { showOpenFilePicker?: unknown }).showOpenFilePicker = picker;
    try {
      await commands.run('worksheet.add');
    } finally {
      delete (globalThis as { showOpenFilePicker?: unknown }).showOpenFilePicker;
    }
    expect(run).toHaveBeenCalledWith('worksheet.addFromFile');
    expect(picker).toHaveBeenCalled();
    expect((state.activeTab!.doc as RsfDocument).sheetCount).toBe(1);
  });
});

describe('print area commands', () => {
  it('sets the print area from the selection and clears it, saying so', async () => {
    const ui = stubUi();
    const { state, commands } = setup(ui);
    await commands.openFiles([opened('a.csv', utf8('a,b,c\n1,2,3\n'))]);
    const tab = state.activeTab!;
    expect(commands.isEnabled('file.clearPrintArea')).toBe(false);
    state.setSelection(tab, { row: 1, col: 1 }, { row: 0, col: 0 });
    expect(commands.isEnabled('file.setPrintArea')).toBe(true);
    await commands.run('file.setPrintArea');
    expect(tab.printArea).toEqual({ top: 0, left: 0, bottom: 1, right: 1 });
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.printAreaSet', { range: 'A1:B2' }), 'info');
    expect(commands.isEnabled('file.clearPrintArea')).toBe(true);
    await commands.run('file.clearPrintArea');
    expect(tab.printArea).toBeNull();
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.printAreaCleared'), 'info');
  });
});

describe('replace all', () => {
  it('is a single atomic undoable operation with counts', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('cat,catalog\ndog,cat\n'))]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    const query = compileQuery({ text: 'cat', matchCase: false, regex: false });
    const result = await commands.replaceAll(query, 'cow');
    expect(result).toMatchObject({ count: 3, cells: 3 });
    expect(tab.doc.getValue(0, 1)).toBe('cowalog');
    state.undo(tab);
    expect(tab.doc.isDirty).toBe(false);
    expect(tab.doc.getValue(0, 1)).toBe('catalog');
  });

  it('supports regex capture replacement across cells', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8('2026-07-16,2025-01-02\n'))]);
    state.setReadOnly(state.activeTab!, false);
    const query = compileQuery({ text: '(\\d{4})-(\\d{2})-(\\d{2})', matchCase: false, regex: true });
    await commands.replaceAll(query, '$3/$2/$1');
    expect(state.activeTab!.doc.getValue(0, 0)).toBe('16/07/2026');
    expect(state.activeTab!.doc.getValue(0, 1)).toBe('02/01/2025');
  });

  it('replaces nothing when the pattern takes too long to match one of the cells', async () => {
    const { state, commands } = setup();
    await commands.openFiles([opened('a.csv', utf8(`aab,${'a'.repeat(3000)}\n`))]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    const query = compileQuery({ text: '(a+)+\\1?b', matchCase: true, regex: true });
    expect(await commands.replaceAll(query, 'x')).toMatchObject({ count: 0, tooSlow: true });
    expect(tab.doc.getValue(0, 0)).toBe('aab');
    expect(tab.doc.isDirty).toBe(false);
  });
});

describe('Help menu commands', () => {
  it('routes About and Keyboard Shortcuts to independent showAbout sections', async () => {
    const ui = stubUi();
    const { commands } = setup(ui);
    await commands.run('help.about');
    expect(ui.showAbout).toHaveBeenLastCalledWith('about');
    await commands.run('help.shortcuts');
    expect(ui.showAbout).toHaveBeenLastCalledWith('shortcuts');
    await commands.run('help.formula');
    expect(ui.showFormulaHelp).toHaveBeenCalled();
    await commands.run('help.terms');
    expect(ui.showAbout).toHaveBeenLastCalledWith('terms');
    await commands.run('help.jsonTable');
    expect(ui.showAbout).toHaveBeenLastCalledWith('jsonTable');
  });
});

describe('view.fullscreen', () => {
  function fakeDocument(enabled: boolean) {
    const fake = {
      fullscreenEnabled: enabled,
      fullscreenElement: null as Element | null,
      documentElement: {} as HTMLElement,
      exitFullscreen: vi.fn(async () => {
        fake.fullscreenElement = null;
      }),
    };
    fake.documentElement.requestFullscreen = vi.fn(async () => {
      fake.fullscreenElement = fake.documentElement;
    });
    return fake;
  }

  it('enters full screen, then leaves it on the next run', async () => {
    const dom = fakeDocument(true);
    const commands = new Commands(new AppState(), stubUi(), dom as unknown as Document);
    expect(commands.isEnabled('view.fullscreen')).toBe(true);
    await commands.run('view.fullscreen');
    expect(commands.isFullscreen()).toBe(true);
    await commands.run('view.fullscreen');
    expect(dom.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(commands.isFullscreen()).toBe(false);
  });

  it('is disabled where the page may not go full screen', () => {
    const commands = new Commands(new AppState(), stubUi(), fakeDocument(false) as unknown as Document);
    expect(commands.isEnabled('view.fullscreen')).toBe(false);
  });

  it('reports a refused request instead of failing silently', async () => {
    const dom = fakeDocument(true);
    dom.documentElement.requestFullscreen = vi.fn(async () => {
      throw new TypeError('denied');
    });
    const ui = stubUi();
    const commands = new Commands(new AppState(), ui, dom as unknown as Document);
    await commands.run('view.fullscreen');
    expect(ui.notify).toHaveBeenCalledWith(t('notify.fullscreenFailed'), 'error');
  });
});
