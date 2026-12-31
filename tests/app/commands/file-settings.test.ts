// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What only an `.rsf` file has a place for. A change of the timezone, the
 * display language or formatting on leaving the editor is saved with it, and
 * in an `.xlsx` or a text file lasts until the tab is closed, like most of the
 * display settings. Versions are kept in an `.rsf` file only, and the menu says
 * so for any other.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { t, type LocaleId } from '../../../src/app/i18n';
import type { SourceSheetPort } from '../../../src/app/ports/source-port';
import { AppState } from '../../../src/app/state';
import { isWorkbook } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';
import { rowsXml, xlsxFile } from '../../support/xlsx-files';

const files: Record<string, Uint8Array> = {};

beforeAll(async () => {
  files['a.rsf'] = RsfDocument.empty('a.rsf', 2, 2, 'UTC', 'en').toBytes();
  files['a.xlsx'] = await xlsxFile({ sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>']]) }] });
  files['a.md'] = utf8('# Notes\n');
  files['a.csv'] = utf8('a,b\n1,2\n');
  files['a.json'] = utf8('{"a":1}\n');
  const book = RsfDocument.empty('json.rsf', 2, 2, 'UTC', 'en');
  const data = book.createJsonWorksheet('Data');
  book.insertSheetAt(1, data);
  book.setActiveSheetId(data.id);
  files['json.rsf'] = book.toBytes();
});

/** The file `name`, open, with `ui`. */
async function openFile(name: string, ui: UiPort) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = files[name];
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  return { state, ui, commands, tab: state.activeTab! };
}

/** The file `name`, open, with a UI that answers the two dialogs with `zone` and `language`. */
async function open(name: string, zone: string, language: LocaleId) {
  const ui = stubUi({
    chooseTimezone: vi.fn<UiPort['chooseTimezone']>(async () => zone),
    chooseDisplayLanguage: vi.fn<UiPort['chooseDisplayLanguage']>(async () => language),
    confirmUnsaved: vi.fn<UiPort['confirmUnsaved']>(async () => 'cancel'),
  });
  const { state, commands, tab } = await openFile(name, ui);
  const doc = tab.doc as RsfDocument;
  doc.setTimezone('UTC');
  doc.setDisplayLanguage('en');
  doc.markSaved();
  return { state, ui, commands, tab, doc };
}

describe.each([
  ['sheet.timezone', 'chooseTimezone', 'timezone', 'UTC', 'Asia/Tokyo'],
  ['sheet.displayLanguage', 'chooseDisplayLanguage', 'displayLanguage', 'en', 'ja'],
] as const)('%s', (command, ask, setting, before, after) => {
  it('waits to be saved in an .rsf file, which asks before it is closed', async () => {
    const { ui, commands, tab, doc } = await open('a.rsf', 'Asia/Tokyo', 'ja');
    await commands.run(command);
    expect(ui[ask]).toHaveBeenCalledWith(before, null);
    expect(doc[setting]).toBe(after);
    expect(doc.isDirty).toBe(true);
    await commands.closeTab(tab);
    expect(ui.confirmUnsaved).toHaveBeenCalledWith(['a.rsf']);
  });

  it.each([
    ['a.xlsx', 'xlsx'],
    ['a.md', 'text'],
  ] as const)('is said to be lost in %s, and leaves nothing to save there', async (name, lostIn) => {
    const { ui, commands, tab, doc } = await open(name, 'Asia/Tokyo', 'ja');
    await commands.run(command);
    expect(ui[ask]).toHaveBeenCalledWith(before, lostIn);
    expect(doc[setting]).toBe(after);
    expect(doc.isDirty).toBe(false);
    await commands.closeTab(tab);
    expect(ui.confirmUnsaved).not.toHaveBeenCalled();
  });

  it('leaves the unsaved changes an .xlsx file already had', async () => {
    const { commands, doc } = await open('a.xlsx', 'Asia/Tokyo', 'ja');
    doc.setCell(0, 0, '2');
    await commands.run(command);
    expect(doc.isDirty).toBe(true);
  });

  it('is kept by a text file that a second sheet makes an .rsf file', async () => {
    const { state, ui, commands, tab, doc } = await open('a.md', 'Asia/Tokyo', 'ja');
    state.setReadOnly(tab, false);
    expect(state.addSheet(tab, 'More')).not.toBeNull();
    doc.markSaved();
    await commands.run(command);
    expect(ui[ask]).toHaveBeenCalledWith(before, null);
    expect(doc.isDirty).toBe(true);
  });

  it('is in the RSF spreadsheet an .xlsx file is converted to', async () => {
    const { state, commands, tab } = await open('a.xlsx', 'Asia/Tokyo', 'ja');
    await commands.run(command);
    await commands.run('sheet.convert');
    expect(state.activeTab).not.toBe(tab);
    expect((state.activeTab!.doc as RsfDocument)[setting]).toBe(after);
  });

  it('changes and says nothing when the current value is chosen', async () => {
    const { ui, commands, doc } = await open('a.rsf', 'UTC', 'en');
    await commands.run(command);
    expect(doc.isDirty).toBe(false);
    expect(ui.notify).not.toHaveBeenCalled();
  });
});

describe('app.settings', () => {
  it.each([
    ['a.rsf', null],
    ['a.csv', null],
    ['a.xlsx', 'xlsx'],
    ['a.md', 'text'],
  ] as const)('is told whether %s can store display settings', async (name, lostIn) => {
    const ui = stubUi();
    const { commands } = await openFile(name, ui);
    await commands.run('app.settings');
    expect(ui.chooseSettings).toHaveBeenCalledWith(expect.anything(), lostIn);
  });

  it('is told of no format without a file', async () => {
    const ui = stubUi();
    await new Commands(new AppState(), ui, document).run('app.settings');
    expect(ui.chooseSettings).toHaveBeenCalledWith(expect.anything(), null);
  });
});

describe('source.autoFormat', () => {
  /** The file `name`, whose JSON sheet is in front, with a UI that records what it is told. */
  async function openJson(name: string) {
    const opened = await openFile(name, stubUi({ confirmUnsaved: vi.fn(async () => 'cancel' as const) }));
    const doc = opened.tab.doc as RsfDocument;
    opened.commands.sourceEditors = { json: {} as SourceSheetPort };
    opened.state.setReadOnly(opened.tab, false);
    doc.markSaved();
    return { ...opened, doc };
  }

  it('waits to be saved in an .rsf file', async () => {
    const { ui, commands, tab, doc } = await openJson('json.rsf');
    await commands.run('source.autoFormat');
    expect(doc.autoFormatSource).toBe(true);
    expect(ui.notify).not.toHaveBeenCalled();
    await commands.closeTab(tab);
    expect(ui.confirmUnsaved).toHaveBeenCalledWith(['json.rsf']);
  });

  it('is said to be lost in a JSON file, and leaves nothing to save there', async () => {
    const { ui, commands, tab, doc } = await openJson('a.json');
    await commands.run('source.autoFormat');
    expect(doc.autoFormatSource).toBe(true);
    await commands.run('source.autoFormat');
    expect(doc.autoFormatSource).toBe(false);
    expect(vi.mocked(ui.notify).mock.calls).toEqual([[t('notify.autoFormatUntilClosed'), 'info']]);
    await commands.closeTab(tab);
    expect(ui.confirmUnsaved).not.toHaveBeenCalled();
  });
});

describe('the version history', () => {
  const COMMANDS = ['sheet.versionHistory', 'sheet.clearVersionHistory'] as const;

  /** `a.rsf`, open and protected: its one version holds `v1`, and its first cell `v2` since. */
  async function openVersioned(ui: UiPort) {
    const opened = await openFile('a.rsf', ui);
    const doc = opened.tab.doc as RsfDocument;
    doc.clearHistory();
    doc.setCell(0, 0, 'v1');
    doc.toBytes();
    doc.setCell(0, 0, 'v2');
    return { ...opened, doc };
  }

  it.each([
    ['a.rsf', true, null],
    ['a.csv', false, 'menu.versionHistory.convertTooltip'],
    ['a.xlsx', false, 'menu.versionHistory.convertTooltip'],
    ['a.md', false, 'menu.versionHistory.textTooltip'],
  ] as const)('of %s is offered: %s', async (name, offered, reason) => {
    const { state, commands, tab } = await openFile(name, stubUi());
    state.setReadOnly(tab, false);
    if (isWorkbook(tab.doc)) {
      tab.doc.toBytes(); // keeps a version, also of a sheet whose own file has no place for it
    }
    for (const command of COMMANDS) {
      expect(commands.isEnabled(command)).toBe(offered);
      expect(commands.disabledReason(command)).toBe(reason && t(reason));
    }
  });

  it.each([
    ['a.rsf', 'menu.versionHistory.protectedTooltip'],
    ['a.csv', 'menu.versionHistory.convertTooltip'],
  ] as const)('of the protected %s cannot be deleted, and says why', async (name, reason) => {
    const { ui, commands, tab } = await openFile(name, stubUi());
    expect(tab.readOnly).toBe(true);
    expect(commands.isEnabled('sheet.clearVersionHistory')).toBe(false);
    expect(commands.disabledReason('sheet.clearVersionHistory')).toBe(t(reason));
    await commands.run('sheet.clearVersionHistory');
    expect(ui.confirm).not.toHaveBeenCalled();
  });

  it('gives no reason to unprotect a file that has no version to delete', async () => {
    const { commands, tab } = await openFile('a.rsf', stubUi());
    (tab.doc as RsfDocument).clearHistory();
    expect(commands.isEnabled('sheet.clearVersionHistory')).toBe(false);
    expect(commands.disabledReason('sheet.clearVersionHistory')).toBeNull();
  });

  it('does not replace the contents of a protected file', async () => {
    const ui = stubUi({
      chooseVersionHistory: vi.fn(async () => ({ kind: 'restore' as const, index: 0 })),
      confirm: vi.fn(async () => true),
    });
    const { state, commands, tab, doc } = await openVersioned(ui);
    await commands.run('sheet.versionHistory');
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(doc.getValue(0, 0)).toBe('v2');

    state.setReadOnly(tab, false);
    await commands.run('sheet.versionHistory');
    expect(doc.getValue(0, 0)).toBe('v1');
  });

  const openAnother = (commands: Commands, name: string): Promise<void> =>
    commands.openFiles([{ name, bytes: files['a.csv'], handle: null, size: 8 }]);

  it('gives its panel its own file to follow, whichever file is shown', async () => {
    const ui = stubUi();
    const { state, commands, tab } = await openVersioned(ui);
    await commands.run('sheet.versionHistory');
    const [, , , file] = vi.mocked(ui.chooseVersionHistory).mock.calls[0];
    const heard = vi.fn();
    const stop = file.onChange(heard);
    expect([file.name(), file.isShown(), file.isGone(), file.isProtected()]).toEqual([
      'a.rsf',
      true,
      false,
      true,
    ]);
    await openAnother(commands, 'b.csv');
    const other = state.activeTab!;
    expect(file.isShown()).toBe(false);
    heard.mockClear();

    file.unprotect();
    expect([tab.readOnly, other.readOnly, file.isProtected()]).toEqual([false, true, false]);
    state.activateTab(tab.id);
    expect(file.isShown()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2);
    state.editCell(tab, 0, 0, 'v3');
    expect(heard).toHaveBeenCalledTimes(2);
    state.adoptSavedName(tab, 'saved-as.rsf');
    expect(file.name()).toBe('saved-as.rsf');
    expect(heard).toHaveBeenCalledTimes(3);
    state.editCell(tab, 0, 0, 'v4');
    expect(heard).toHaveBeenCalledTimes(3);
    state.closeTab(tab.id);
    expect(file.isGone()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(4);
    stop();
    state.closedTab.restore(tab);
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['restore', { kind: 'restore', index: 0 }],
    ['settings', { kind: 'save', enabled: false, maxOverride: 3 }],
  ] as const)('leaves a file that is out of sight as it is: %s', async (_, choice) => {
    const ui = stubUi({ confirm: vi.fn(async () => true) });
    const { state, commands, tab, doc } = await openVersioned(ui);
    state.setReadOnly(tab, false);
    vi.mocked(ui.chooseVersionHistory).mockImplementation(async () => {
      await openAnother(commands, 'b.csv');
      return choice;
    });
    await commands.run('sheet.versionHistory');
    expect(ui.confirm).not.toHaveBeenCalled();
    expect([doc.getValue(0, 0), doc.historyEnabled, doc.historyMaxOverride]).toEqual(['v2', true, undefined]);
  });

  it('is offered once a second sheet makes a text file an .rsf file', async () => {
    const { state, commands, tab } = await openFile('a.md', stubUi());
    state.setReadOnly(tab, false);
    expect(state.addSheet(tab, 'More')).not.toBeNull();
    expect(commands.isEnabled('sheet.versionHistory')).toBe(true);
  });
});
