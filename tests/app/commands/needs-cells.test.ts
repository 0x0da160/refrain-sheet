// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Commands with nothing to act on are off and say why (design system D-121):
 * those for cells in a text file, and sheet folders in an XLSX workbook.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Commands, type CommandId } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { RsfDocument } from '../../../src/core/rsf/document';
import { stubUi } from '../../support/stub-ui';

const ON_CELLS: CommandId[] = ['sheet.addRow', 'data.pivotTable', 'view.stickyFirstRow', 'view.gridlines'];
const IN_FILE: CommandId[] = ['sheet.recalculate', 'sheet.exportCsv', 'insert.names', 'data.runSqlQuery'];
const OF_SHEETS: CommandId[] = ['worksheet.rename', 'worksheet.tabColor'];

describe('commands that have nothing to act on', () => {
  beforeAll(async () => {
    await initCsvEngine();
  });

  it('are off in a text file, each with its reason, and on in a spreadsheet', async () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const bytes = new TextEncoder().encode('a\nb\n');
    await commands.openFiles([{ name: 'note.txt', bytes, handle: null, size: bytes.length }]);
    state.setReadOnly(state.activeTab!, false);
    for (const [ids, reason] of [
      [ON_CELLS, 'menu.textSheetTooltip'],
      [IN_FILE, 'menu.noCellsInFileTooltip'],
      [OF_SHEETS, 'menu.textFileOnlyTooltip'],
    ] as const) {
      for (const id of ids) {
        expect([id, commands.isEnabled(id), commands.disabledReason(id)]).toEqual([id, false, t(reason)]);
      }
    }

    state.addTab('book.rsf', RsfDocument.empty('book.rsf', 3, 3, 'Sheet1'), null);
    for (const id of [...ON_CELLS, ...IN_FILE, ...OF_SHEETS]) {
      expect([id, commands.isEnabled(id)]).toEqual([id, true]);
    }
  });

  it('work on the other sheets of a spreadsheet while its text sheet is in front', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const book = RsfDocument.empty('book.rsf', 3, 3, 'Sheet1');
    const json = book.createJsonWorksheet('Data');
    book.insertSheetAt(1, json);
    book.setActiveSheetId(json.id);
    state.addTab('book.rsf', book, null);
    expect(commands.isEnabled('sheet.addRow')).toBe(false);
    expect(commands.isEnabled('sheet.recalculate')).toBe(true);
    expect(commands.isEnabled('worksheet.rename')).toBe(true);
  });

  it('offer sheet folders in RSF, and not in XLSX, which has none', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const tab = state.addTab('book.rsf', RsfDocument.empty('book.rsf', 3, 3, 'Sheet1'), null);
    expect(commands.isEnabled('worksheet.newFolder')).toBe(true);
    tab.xlsx = {} as NonNullable<typeof tab.xlsx>;
    expect(commands.isEnabled('worksheet.newFolder')).toBe(false);
    expect(commands.disabledReason('worksheet.newFolder')).toBe(t('menu.sheet.foldersXlsxTooltip'));
  });
});
