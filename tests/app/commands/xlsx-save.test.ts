// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Saving an opened `.xlsx` file back into itself through the commands: what is asked, written, and told. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import type { GridActionsPort } from '../../../src/app/ports/grid-actions-port';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import type { UiPort } from '../../../src/app/ports/ui-port';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { SheetObject } from '../../../src/core/workbook/sheet/objects';
import { stubUi } from '../../support/stub-ui';
import { png } from '../../support/xlsx-drawings';
import { partsOf } from '../../support/xlsx-edits';
import { rowsXml, type TestBook, xlsxFile } from '../../support/xlsx-files';

const SHEET = 'xl/worksheets/sheet1.xml';
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const BOOK: TestBook = {
  sheets: [
    { name: 'S', xml: rowsXml([['<c><v>1</v></c>', '<c><f>A1*2</f><v>2</v></c>']]) },
    { name: 'T', xml: rowsXml([['<c><v>5</v></c>']]) },
  ],
};

/** A file on the device: `granted` is what the browser answers when asked whether it may be written. */
function onDisk(bytes: Uint8Array, granted = true) {
  const file = { bytes, modified: 1000, whileWriting: null as (() => unknown) | null };
  const asked: string[] = [];
  const handle = {
    kind: 'file',
    name: 'book.xlsx',
    isSameEntry: async (other: unknown) => other === handle,
    queryPermission: async () => 'prompt',
    requestPermission: async ({ mode }: { mode: string }) => {
      asked.push(mode);
      return granted ? 'granted' : 'denied';
    },
    getFile: async () => ({ lastModified: file.modified, size: file.bytes.length }),
    createWritable: async () => {
      if (!granted) {
        throw new DOMException('denied', 'NotAllowedError');
      }
      return {
        write: async (data: Uint8Array) => {
          file.bytes = new Uint8Array(data);
          file.whileWriting?.();
        },
        close: async () => {
          file.modified += 1;
        },
      };
    },
  } as unknown as FileSystemFileHandle;
  return { file, handle, asked };
}

async function open(options: { book?: TestBook; ui?: UiPort; granted?: boolean; name?: string } = {}) {
  const { book = BOOK, ui = stubUi(), granted, name = 'book.xlsx' } = options;
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  // The columns are fitted to their contents when a file without widths is opened.
  const autoFitAllColumns = async (tab: Tab): Promise<void> => void (tab.colWidths = [120, 90]);
  const commitTyping = (): void => undefined;
  commands.gridActions = { autoFitAllColumns, commitTyping } as unknown as GridActionsPort;
  const disk = onDisk(await xlsxFile(book), granted);
  const open = async (): Promise<Tab> => {
    const { bytes, modified } = disk.file;
    const stamp = { lastModified: modified, size: bytes.length };
    await commands.openFiles([{ name, bytes, handle: disk.handle, size: bytes.length, stamp }]);
    state.setReadOnly(state.activeTab!, false); // an opened file starts protected
    return state.activeTab!;
  };
  const tab = await open();
  return { state, ui, commands, disk, tab, doc: tab.doc as RsfDocument, reopen: open };
}

const notices = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([text]) => text);
const questions = (ui: UiPort) => vi.mocked(ui.chooseXlsxSave).mock.calls.map(([question]) => question);
const answer = (choice: 'xlsx' | 'rsf' | null) => vi.fn<UiPort['chooseXlsxSave']>(async () => choice);

/** The lists of what was not carried over that the user was shown. */
const reports = (ui: UiPort) =>
  vi
    .mocked(ui.showLossReport)
    .mock.calls.map(([{ title, rows }]) => [title, ...rows.map(({ what, count }) => [what, count])]);
/** Styles of which a cell format uses one by its name. */
const NAMED =
  '<cellXfs count="2"><xf xfId="0"/><xf xfId="1"/></cellXfs>' +
  '<cellStyles><cellStyle name="Normal" xfId="0" builtinId="0"/><cellStyle name="Mine" xfId="1"/></cellStyles>';

/** The last download: its name and content. */
function downloads() {
  const last: { name: string; blob: Blob | null } = { name: '', blob: null };
  URL.createObjectURL = vi.fn((blob: Blob) => {
    last.blob = blob;
    return 'blob:fake';
  }) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    last.name = this.download;
  });
  return last;
}

const locale = getLocale();
beforeEach(() => setLocale('ja'));
afterEach(() => {
  setLocale(locale);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('an opened .xlsx file', () => {
  it('stays linked to its file, which a save changes only where cells changed', async () => {
    const { state, ui, commands, disk, tab, doc } = await open();
    const before = partsOf(disk.file.bytes);
    expect([tab.name, tab.handle, doc.isDirty]).toEqual(['book.xlsx', disk.handle, false]);
    expect(notices(ui)).toEqual([t('notify.xlsxOpened', { name: 'book.xlsx' })]);

    state.editCell(tab, 0, 0, '4');
    expect(doc.isDirty).toBe(true);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(doc.isDirty).toBe(false);
    const after = partsOf(disk.file.bytes);
    expect(after[SHEET]).toBe(before[SHEET].replace('<v>1</v>', '<v>4</v>').replace('<v>2</v>', '<v>8</v>'));
    expect(
      Object.keys(after)
        .filter((path) => after[path] !== before[path])
        .sort(),
    ).toEqual(['xl/workbook.xml', SHEET]);
    expect(disk.asked).toEqual(['readwrite']);
    expect(questions(ui)).toEqual([]);

    // The next save goes on from what the file holds now.
    state.editCell(tab, 0, 0, '1');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(partsOf(disk.file.bytes)[SHEET]).toBe(before[SHEET]);
  });

  it('is given the sizes and view settings changed on any worksheet, and none the app made itself', async () => {
    const { state, commands, disk, tab, doc } = await open();
    const before = partsOf(disk.file.bytes);
    expect(tab.colWidths).toEqual([120, 90]);
    state.setActiveSheet(tab, doc.sheets[1].id);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(partsOf(disk.file.bytes)).toEqual(before);

    tab.colWidths[0] = 187;
    state.setTabZoom(tab, 150);
    state.setActiveSheet(tab, doc.sheets[0].id);
    state.setTabFreeze(tab, { rows: 1, cols: 0 });
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    const [first, second] = [1, 2].map((n) => partsOf(disk.file.bytes)[`xl/worksheets/sheet${n}.xml`]);
    expect(first).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(first).not.toMatch(/zoomScale|<cols>/);
    expect(second).toMatch(
      /zoomScale="150".*<cols><col min="1" max="1" width="[\d.]+" customWidth="1"\/><\/cols>/s,
    );

    const saved = disk.file.bytes;
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(disk.file.bytes).toEqual(saved);
  });

  // As Settings says there (`dialog.settings.levelLost.xlsx`).
  it('is given only the gridlines of what Settings changes', async () => {
    const chosen = {
      zoom: 150,
      wrap: true,
      font: 'meiryo-ui' as const,
      look: { bands: true, rowHighlight: false },
    };
    const gridlines = { ...chosen, look: { ...chosen.look, gridlines: false } };
    const chooseSettings = vi
      .fn<UiPort['chooseSettings']>()
      .mockImplementationOnce(async (now) => ({ ...now, fileDisplay: chosen, sheetDisplay: chosen }))
      .mockImplementationOnce(async (now) => ({ ...now, fileDisplay: gridlines }));
    const { commands, disk, tab, doc } = await open({ ui: stubUi({ chooseSettings }) });
    const before = partsOf(disk.file.bytes);
    await commands.run('app.settings');
    expect([tab.zoom, doc.fileFont, doc.activeSheet.displayLook.bands]).toEqual([150, 'meiryo-ui', true]);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(partsOf(disk.file.bytes)).toEqual(before);

    await commands.run('app.settings');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(partsOf(disk.file.bytes)[SHEET]).toContain('<sheetView workbookViewId="0" showGridLines="0"/>');
  });

  it('is given a picture of a type the format does not have as the one the app draws', async () => {
    const { state, ui, commands, disk, tab, doc } = await open({
      ui: stubUi({ chooseXlsxSave: answer('xlsx') }),
    });
    const image = doc.images.add({ type: 'image/webp', bytes: new Uint8Array([1, 2, 3]) });
    const place = { row: 1, col: 1, dx: 0, dy: 0, width: 40, height: 30 };
    const object: SheetObject = { id: 'o1', name: 'P', kind: 'image', image, ...place };
    const ops = [{ type: 'objects' as const, before: [], after: [object], sheetId: doc.activeSheetId }];
    state.pushEntry(tab, { label: 'x', sheetId: doc.activeSheetId, ops });
    const pictures = (): string[] =>
      Object.keys(partsOf(disk.file.bytes)).filter((p) => p.includes('/media/'));
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect([questions(ui)[0].rows, pictures()]).toEqual([
      [{ what: t('xlsxEditLoss.object'), count: 1, where: 'S!B2' }],
      [],
    ]);

    commands.objectImages = { render: vi.fn(), toPng: async () => png(40) };
    state.pushEntry(tab, {
      label: 'x',
      sheetId: doc.activeSheetId,
      ops: [{ ...ops[0], before: [object], after: [{ ...object, name: 'Q' }] }],
    });
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect([questions(ui).length, pictures()]).toEqual([1, ['xl/media/image1.png']]);
  });

  it('writes a change made while the file was being written with the next save', async () => {
    const { state, commands, disk, tab, doc } = await open();
    state.editCell(tab, 0, 0, '4');
    disk.file.whileWriting = () => state.editCell(tab, 0, 1, '7');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(doc.isDirty).toBe(true);
    disk.file.whileWriting = null;
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(partsOf(disk.file.bytes)[SHEET]).toContain('<c r="A1"><v>4</v></c><c r="B1"><v>7</v></c>');
  });

  it('is shown again when it is opened twice, and not written over when it changed on the device', async () => {
    const confirmChangedOnDisk = vi.fn<UiPort['confirmChangedOnDisk']>(async () => 'cancel');
    const { state, commands, disk, tab, reopen } = await open({ ui: stubUi({ confirmChangedOnDisk }) });
    expect(await reopen()).toBe(tab);
    expect(state.tabs).toHaveLength(1);

    disk.file.modified += 100;
    const { bytes } = disk.file;
    state.editCell(tab, 0, 0, '4');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(confirmChangedOnDisk).toHaveBeenCalledOnce();
    expect(disk.file.bytes).toBe(bytes);
    expect(tab.doc.isDirty).toBe(true);
  });

  it('is downloaded under its own name where the browser cannot write files', async () => {
    const ui = stubUi();
    const last = downloads();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const bytes = await xlsxFile(BOOK);
    await commands.openFiles([{ name: 'macros.xlsm', bytes, handle: null, size: bytes.length }]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, '4');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect([last.name, last.blob?.type]).toEqual(['macros.xlsm', 'application/octet-stream']);
    tab.name = 'book.xlsx';
    state.editCell(tab, 0, 0, '5');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect([last.name, last.blob?.type]).toEqual(['book.xlsx', MIME]);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('is a new .rsf file when its cells cannot be written into the file', async () => {
    const { ui, tab, doc } = await open({
      book: { ...BOOK, parts: { '_xmlsignatures/sig1.xml': '<Signature/>' } },
    });
    expect([tab.name, tab.handle, doc.isDirty, tab.xlsx]).toEqual(['book.rsf', null, true, undefined]);
    expect(notices(ui)).toEqual([t('notify.xlsxImported', { name: 'book.rsf' })]);
  });

  it('keeps the changes when the browser does not let the file be written', async () => {
    const { state, commands, disk, tab } = await open({ granted: false });
    const { bytes } = disk.file;
    downloads();
    state.editCell(tab, 0, 0, '4');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(disk.file.bytes).toBe(bytes);
    expect(tab.name).toBe('book.xlsx');
  });

  it('offers no encryption and no version history, which the file has no place for', async () => {
    const { commands, state } = await open();
    expect(commands.isEnabled('file.encrypt')).toBe(false);
    expect(commands.isEnabled('sheet.versionHistory')).toBe(false);
    expect(commands.isEnabled('sheet.convert')).toBe(true);
    state.addTab('book.rsf', RsfDocument.fromValues('book.rsf', ',', [['1']], 1), null);
    expect(commands.isEnabled('sheet.convert')).toBe(false);
    expect(commands.isEnabled('file.encrypt')).toBe(true);
  });
});

describe('changes an .xlsx file cannot take', () => {
  const ARRAY = '<c><f t="array" ref="A1:A2">{1;2}</f><v>1</v></c>';
  const ARRAYS: TestBook = {
    sheets: [{ name: 'S', xml: rowsXml([[ARRAY, '<c><v>5</v></c>'], ['<c><v>2</v></c>']]) }],
  };

  it('are listed first; what does not change a cell is not asked about again once agreed to', async () => {
    const chooseXlsxSave = answer(null);
    const { state, ui, commands, disk, tab } = await open({ ui: stubUi({ chooseXlsxSave }) });
    const { bytes } = disk.file;
    state.editCell(tab, 0, 0, '4');
    state.folders.createEmptyFolder(tab, 'F');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(questions(ui)).toEqual([
      {
        name: 'book.xlsx',
        reason: 'part',
        losesPassword: false,
        rows: [{ what: t('xlsxEditLoss.folder'), count: 1, where: 'ファイル全体' }],
      },
    ]);
    expect(disk.file.bytes).toBe(bytes);

    chooseXlsxSave.mockResolvedValue('xlsx');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(partsOf(disk.file.bytes)[SHEET]).toContain('<v>4</v>');
    state.folders.createEmptyFolder(tab, 'G');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(chooseXlsxSave).toHaveBeenCalledTimes(2);
    // What a cell holds is asked about each time.
    state.editCell(tab, 0, 0, '=COUNTIF(SORT(A2:A3),2)');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    state.editCell(tab, 0, 0, '=COUNTIF(SORT(A2:A4),2)');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(chooseXlsxSave).toHaveBeenCalledTimes(4);
  });

  it('keep the whole file from being saved when they take apart what belongs together', async () => {
    const { state, ui, commands, disk, tab } = await open({
      book: ARRAYS,
      ui: stubUi({ chooseXlsxSave: answer('xlsx') }),
    });
    const { bytes } = disk.file;
    state.insertRows(tab, 1, 1);
    state.editCell(tab, 0, 1, '4');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(questions(ui)[0]).toEqual({
      name: 'book.xlsx',
      reason: 'moved',
      losesPassword: false,
      rows: [{ what: t('xlsxEditLoss.arrayMoved'), count: 1, where: 'S!A1' }],
    });
    expect(disk.file.bytes).toBe(bytes);
    state.undo(tab);
    state.undo(tab);
    state.insertRows(tab, 0, 1);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(partsOf(disk.file.bytes)[SHEET]).toContain('<f t="array" ref="A2:A3">');
  });

  it('go into a new .rsf file, and the .xlsx file is left as it is', async () => {
    const rsf = onDisk(new Uint8Array(0));
    vi.stubGlobal('showSaveFilePicker', async () => Object.assign(rsf.handle, { name: 'book.rsf' }));
    const { state, ui, commands, disk, tab } = await open({
      book: { ...ARRAYS, styles: NAMED },
      ui: stubUi({ chooseXlsxSave: answer('rsf') }),
    });
    const { bytes } = disk.file;
    state.insertRows(tab, 1, 1);
    state.editCell(tab, 0, 1, 'new');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(disk.file.bytes).toBe(bytes);
    expect(reports(ui)).toEqual([[t('dialog.xlsxLosses.title'), [t('xlsxLoss.styleName'), 1]]]);
    expect([tab.name, tab.handle, tab.xlsx, tab.doc.isDirty]).toEqual(['book.rsf', rsf.handle, null, false]);
    const saved = RsfDocument.fromBytes(rsf.file.bytes, 'book.rsf');
    expect(saved.ok && saved.doc.getValue(0, 1)).toBe('new');
  });

  it('leave the tab with its file when the .rsf file is not saved', async () => {
    vi.stubGlobal('showSaveFilePicker', async () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    const { state, commands, disk, tab } = await open({
      book: ARRAYS,
      ui: stubUi({ chooseXlsxSave: answer('rsf') }),
    });
    const link = tab.xlsx;
    state.insertRows(tab, 1, 1);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect([tab.name, tab.handle, tab.xlsx, tab.doc.isDirty]).toEqual(['book.xlsx', disk.handle, link, true]);
  });

  it('can be kept in a copy: Convert to RSF opens one and leaves the tab', async () => {
    const { state, commands, tab } = await open();
    state.editCell(tab, 0, 0, '4');
    await commands.run('sheet.convert');
    expect(state.tabs.map(({ name, handle, doc }) => [name, handle !== null, doc.isDirty])).toEqual([
      ['book.xlsx', true, true],
      ['book.rsf', false, true],
    ]);
    const copy = state.tabs[1].doc as RsfDocument;
    expect(copy.getValue(0, 0)).toBe('4');
    expect(copy.sheets.map(({ name }) => name)).toEqual(['S', 'T']);
  });

  it('are listed with what only the .xlsx file has, once it becomes another file', async () => {
    const { ui, commands, tab } = await open({ book: { ...BOOK, styles: NAMED } });
    expect(reports(ui)).toEqual([]);
    await commands.run('sheet.convert');
    expect(reports(ui)).toEqual([[t('dialog.xlsxLosses.title'), [t('xlsxLoss.styleName'), 1]]]);

    downloads();
    vi.mocked(ui.chooseExportXlsx).mockResolvedValue({ values: false });
    expect(await commands.exportXlsx(tab)).toBe(true);
    expect(reports(ui).slice(1)).toEqual([
      [t('dialog.xlsxExportLosses.title'), [t('xlsxLoss.styleName'), 1]],
    ]);
  });
});

describe('undoing after another worksheet was selected', () => {
  it('changes the worksheet the change was made on', async () => {
    const { state, tab, doc } = await open();
    const [first, second] = doc.sheets;
    state.bulkEdit(tab, [{ row: 0, col: 0, before: '1', after: '9' }], 'history.paste');
    state.setActiveSheet(tab, second.id);
    state.undo(tab);
    expect([first.getValue(0, 0), second.getValue(0, 0)]).toEqual(['1', '5']);
    state.setActiveSheet(tab, second.id);
    state.redo(tab);
    expect([first.getValue(0, 0), second.getValue(0, 0)]).toEqual(['9', '5']);
  });
});
