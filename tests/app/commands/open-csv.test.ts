// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Opening CSV files, above all large ones: the browser has its turn while they
 * are read, so other things can happen meanwhile, and the indicator shows how
 * far the file is read.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import type { FileIoCommands } from '../../../src/app/commands/file-io';
import { LARGE_OPEN_BYTES } from '../../../src/app/commands/shared';
import type { OpenedFile } from '../../../src/app/file-access';
import { t } from '../../../src/app/i18n';
import type { GridActionsPort } from '../../../src/app/ports/grid-actions-port';
import { AppState } from '../../../src/app/state';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import type { RsfDocument } from '../../../src/core/rsf/document';
import { concat, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

afterEach(() => vi.restoreAllMocks());

function file(name: string, bytes: Uint8Array | string): OpenedFile {
  const content = typeof bytes === 'string' ? utf8(bytes) : bytes;
  return { name, bytes: content, handle: null, size: content.length };
}

function setup(overrides: Partial<UiPort> = {}) {
  const ui = stubUi(overrides);
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const { opening } = (commands as unknown as { parts: { fileIo: FileIoCommands } }).parts.fileIo;
  return { ui, state, commands, opening, names: () => state.tabs.map((tab) => tab.name) };
}

/** A table that counts as large, so that the indicator is shown. */
const LARGE = 'id,name\n' + '1,'.padEnd(80, 'x').concat('\n').repeat(3000);
const BROKEN = '"a,b\n1,2\n';

/** What the indicator showed, in order; null where it was taken away. */
const shown = (ui: UiPort): Array<[string | null, number | null | undefined]> =>
  vi.mocked(ui.setBusy).mock.calls.map(([label, progress]) => [label, progress]);

describe('a large CSV file', () => {
  it('shows how far it is read', async () => {
    expect(LARGE.length).toBeGreaterThan(LARGE_OPEN_BYTES);
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000));
    const { ui, state, commands } = setup();
    await commands.openFiles([file('big.csv', LARGE)]);
    expect(state.activeTab?.doc.rowCount).toBe(3001);

    const [first, ...rest] = shown(ui);
    const label = t('loading.opening', { name: 'big.csv' });
    expect(first[0]).toBe(label);
    const last = rest.pop();
    expect(last?.[0]).toBeNull();
    const percents = rest.map(([, progress]) => progress as number);
    expect(percents.length).toBeGreaterThan(0);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(percents.every((percent) => percent >= 0 && percent < 100)).toBe(true);
  });

  it('is told about when it cannot be read, and the next file opens', async () => {
    const { ui, commands, names } = setup();
    vi.spyOn(LosslessDocument, 'fromTable').mockImplementationOnce(() => {
      throw new RangeError('Array buffer allocation failed');
    });
    await commands.openFiles([file('big.csv', LARGE), file('small.csv', 'a,b\n')]);
    expect(ui.notify).toHaveBeenCalledWith(
      t('notify.openFailed', { name: 'big.csv', error: 'Array buffer allocation failed' }),
      'error',
    );
    expect(shown(ui).pop()?.[0]).toBeNull();
    expect(names()).toEqual(['small.csv']);
  });
});

describe('files that are opened while another one is read', () => {
  it('open after it and the ones picked with it', async () => {
    const { commands, names } = setup();
    await Promise.all([
      commands.openFiles([file('big.csv', LARGE), file('second.csv', 'a\n')]),
      commands.openFiles([file('small.csv', 'b\n')]),
    ]);
    expect(names()).toEqual(['big.csv', 'second.csv', 'small.csv']);
  });

  it('are found in their tab when they are the same one', async () => {
    const { ui, commands, names } = setup();
    await Promise.all([
      commands.openFiles([file('big.csv', LARGE)]),
      commands.openFiles([file('big.csv', LARGE)]),
    ]);
    expect(names()).toEqual(['big.csv']);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.sameFile', { name: 'big.csv' }), 'info');
  });

  it('are opened although the one before them went wrong', async () => {
    const { commands, names } = setup({
      showMessage: vi.fn(async () => {
        throw new Error('no window');
      }),
    });
    const tooLarge = { ...file('huge.csv', ''), size: 2 ** 40, tooLarge: true };
    const first = commands.openFiles([tooLarge]);
    const second = commands.openFiles([file('small.csv', 'a\n')]);
    await expect(first).rejects.toThrow('no window');
    await second;
    expect(names()).toEqual(['small.csv']);
  });
});

describe('what is said when a CSV file is opened', () => {
  it('names an encoding that is not sure before it asks about the problems in the file', async () => {
    const said: string[] = [];
    const { ui, commands, names } = setup({
      showMessage: vi.fn(async (title: string) => void said.push(title)),
      notify: vi.fn((message: string) => void said.push(message)),
      confirmValidation: vi.fn(async () => {
        said.push('problems');
        return true;
      }),
    });
    await commands.openFiles([file('unsure.csv', concat(utf8(BROKEN), Uint8Array.of(0xff, 0xff, 0xff)))]);
    expect(ui.confirmValidation).toHaveBeenCalledTimes(1);
    expect(said).toHaveLength(2);
    expect(said[1]).toBe('problems');
    expect(names()).toEqual(['unsure.csv']);
  });
});

describe('a CSV file that is added to a workbook as a sheet', () => {
  /** A workbook, whose sheets are added while the user goes elsewhere. */
  async function whileAdding(
    leave: (app: ReturnType<typeof setup>) => void,
    overrides: Partial<UiPort> = {},
  ) {
    const app = setup(overrides);
    await app.commands.run('file.new');
    const tab = app.state.activeTab!;
    const doc = tab.doc as RsfDocument;
    const adding = app.opening.addCsvSheets(tab, [file('first.csv', LARGE), file('second.csv', 'a,b\n')]);
    leave(app);
    await adding;
    return { ...app, tab, sheets: () => doc.sheets.map((sheet) => sheet.name) };
  }

  it('is added, as are the ones after it, when the user goes to another tab meanwhile', async () => {
    const typed = vi.fn();
    const { state, sheets, tab } = await whileAdding(({ commands }) => {
      commands.gridActions = { commitTyping: typed } as unknown as GridActionsPort;
      void commands.run('file.newCsv');
    });
    expect(state.activeTab).not.toBe(tab);
    expect(sheets()).toEqual(['Sheet1', 'first', 'second']);
    // The tab in front stays there, so what is typed in it is left alone.
    expect(typed).not.toHaveBeenCalled();
  });

  it('is not added to a workbook that was closed meanwhile', async () => {
    const { ui, sheets } = await whileAdding(({ state }) => state.closeTab(state.activeTab!.id));
    expect(sheets()).toEqual(['Sheet1']);
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('is left out, but not the ones after it, when it cannot be read', async () => {
    const { ui, commands, opening, state } = setup();
    await commands.run('file.new');
    const tab = state.activeTab!;
    vi.spyOn(LosslessDocument, 'fromTable').mockImplementationOnce(() => {
      throw new RangeError('Array buffer allocation failed');
    });
    await opening.addCsvSheets(tab, [file('big.csv', LARGE), file('good.csv', 'a,b\n')]);
    expect((tab.doc as RsfDocument).sheets.map((sheet) => sheet.name)).toEqual(['Sheet1', 'good']);
    expect(ui.notify).toHaveBeenCalledWith(
      t('notify.openFailed', { name: 'big.csv', error: 'Array buffer allocation failed' }),
      'error',
    );
  });
});
