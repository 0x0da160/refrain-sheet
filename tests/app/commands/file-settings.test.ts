// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The timezone and the display language of a file: in an `.rsf` file a change
 * of them is saved with the file, and in an `.xlsx` or a text file, which have
 * no place for them, it lasts until the tab is closed.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import type { LocaleId } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { RsfDocument } from '../../../src/core/rsf/document';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';
import { rowsXml, xlsxFile } from '../../support/xlsx-files';

const files: Record<string, Uint8Array> = {};

beforeAll(async () => {
  files['a.rsf'] = RsfDocument.empty('a.rsf', 2, 2, 'UTC', 'en').toBytes();
  files['a.xlsx'] = await xlsxFile({ sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>']]) }] });
  files['a.md'] = utf8('# Notes\n');
});

/** The file `name`, open, with a UI that answers the two dialogs with `zone` and `language`. */
async function open(name: string, zone: string, language: LocaleId) {
  const ui = stubUi({
    chooseTimezone: vi.fn<UiPort['chooseTimezone']>(async () => zone),
    chooseDisplayLanguage: vi.fn<UiPort['chooseDisplayLanguage']>(async () => language),
    confirmUnsaved: vi.fn<UiPort['confirmUnsaved']>(async () => 'cancel'),
  });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = files[name];
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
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
