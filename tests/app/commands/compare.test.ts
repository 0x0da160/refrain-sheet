// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Comparing two files: what is read, which comes first, what is refused, and the saved differences. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import {
  readTable,
  readText,
  sameBytes,
  sharedWays,
  waysToCompare,
  writtenAs,
} from '../../../src/app/commands/compare/content';
import { differenceRows } from '../../../src/app/commands/compare/export';
import { ComparisonRun, type CompareRequest } from '../../../src/app/commands/compare/run';
import { comparisonText } from '../../../src/app/commands/compare/wording';
import type { OpenedFile } from '../../../src/app/file-access';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { UiPort } from '../../../src/app/ports/ui-port';
import { AppState } from '../../../src/app/state';
import { comparedName, type ComparedFile } from '../../../src/app/state/comparisons';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk, withSaveDialog } from '../../support/disk';
import { doc, enc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const noPace = (): null => null;
const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(ui: UiPort = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const names = (): string[] | null => {
    const front = state.comparisons.active;
    return front && [comparedName(front.left), comparedName(front.right)];
  };
  return { state, ui, commands, names };
}

/** A dropped file; jsdom's own has no `arrayBuffer`. */
function dropped(name: string, content: string | Uint8Array, lastModified = 0): File {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const file = new File([bytes as BlobPart], name, { lastModified });
  file.arrayBuffer = () => Promise.resolve(bytes.slice().buffer);
  return file;
}

const inTab = (state: AppState, name: string, content: string | Uint8Array): ComparedFile => ({
  tab: state.addTab(name, doc(content), null),
  loaded: null,
  sheetId: null,
  read: null,
});

describe('two dropped files', () => {
  it('are compared without being opened, the earlier one on the left', async () => {
    const { state, commands, names, ui } = setup();
    const files = [dropped('sales-2026-12.csv', 'a,b\n1,3\n'), dropped('sales-2026-11.csv', 'a,b\n1,2\n')];
    await commands.compare.compareDropped(files, [null, null]);
    expect(names()).toEqual(['sales-2026-11.csv', 'sales-2026-12.csv']);
    expect(state.tabs).toEqual([]);
    // What the order was decided by stands beside the result, until the user turns it round.
    const comparison = state.comparisons.active!;
    expect(comparison.orderedBy).toBe('numberInName');
    expect(ui.notify).not.toHaveBeenCalled();
    state.comparisons.swap(comparison);
    expect(comparison.orderedBy).toBeNull();
  });

  it('go by when they were changed when their names do not tell, and else stay as given', async () => {
    const { state, commands, names } = setup();
    await commands.compare.compareDropped(
      [dropped('left.csv', 'a\n', 90_000), dropped('right.csv', 'b\n', 30_000)],
      [null, null],
    );
    expect(names()).toEqual(['right.csv', 'left.csv']);
    expect(state.comparisons.active?.orderedBy).toBe('modified');
    await commands.compare.compareDropped(
      [dropped('left.csv', 'a\n', 5), dropped('right.csv', 'b\n', 5)],
      [null, null],
    );
    expect(names()).toEqual(['left.csv', 'right.csv']);
    expect(state.comparisons.active?.orderedBy).toBeNull();
  });

  it('are compared as texts when only one of them is a table that is also a text', async () => {
    const { state, commands } = setup();
    await commands.compare.compareDropped([dropped('a.csv', 'a\n'), dropped('n.md', '# T\n')], [null, null]);
    const { left, right } = state.comparisons.active!;
    expect(sharedWays(left, right)).toEqual(['text']);
  });

  it('are refused when one of them is no text at all', async () => {
    const { state, commands, ui } = setup();
    const picture = dropped('p.csv', new Uint8Array([137, 80, 78, 71, 0, 0, 1]));
    await commands.compare.compareDropped([picture, dropped('a.csv', 'a\n')], [null, null]);
    expect(state.comparisons.list).toEqual([]);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.compareBinary', { name: 'p.csv' }), 'error');
  });
});

describe('a file dropped to compare with the one in front', () => {
  it('stands beside it', async () => {
    const { state, commands, names } = setup();
    state.addTab('now.csv', doc('a\n'), null);
    await commands.compare.compareWithActive(dropped('old.csv', 'b\n'), null);
    expect(names()).toEqual(['old.csv', 'now.csv']);
    expect(state.tabs).toHaveLength(1);
  });

  it('is refused when one is a workbook and the other a text', async () => {
    const book = RsfDocument.fromValues('b.rsf', ',', [['1']], 1);
    const { state, commands, ui } = setup();
    state.addTab('b.rsf', book, null);
    await commands.compare.compareWithActive(dropped('n.md', '# T\n'), null);
    expect(state.comparisons.list).toEqual([]);
    expect(ui.notify).toHaveBeenCalledWith(
      t('notify.compareTableAndText', { left: 'b.rsf', right: 'n.md' }),
      'warn',
    );
  });
});

describe('another number of files dropped to compare', () => {
  it('opens them, and tells what one file is missing', async () => {
    const { state, commands, ui } = setup();
    await commands.compare.compareDropped([dropped('a.csv', 'a\n')], [null]);
    expect(state.tabs.map((tab) => tab.name)).toEqual(['a.csv']);
    expect(state.comparisons.list).toEqual([]);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.compareOneFile', { name: 'a.csv' }), 'info');
  });
});

describe('Data > Compare Two Files…', () => {
  it('starts with the last two files, and takes an open one and one from the device', async () => {
    const chooseFilesToCompare = vi.fn<UiPort['chooseFilesToCompare']>(async () => null);
    const { state, commands, names } = setup(stubUi({ chooseFilesToCompare }));
    const [a, b] = ['a.csv', 'b.csv'].map((name) => state.addTab(name, doc('x\n'), null));
    await commands.run('data.compareDiff');
    expect(chooseFilesToCompare.mock.calls[0][0]).toMatchObject({ left: a.id, right: b.id });
    expect(names()).toBeNull();
    const bytes = new TextEncoder().encode('y\n');
    const file = {
      name: 'c.csv',
      bytes,
      size: bytes.length,
      handle: null,
    } as unknown as OpenedFile;
    chooseFilesToCompare.mockResolvedValue({ left: { file }, right: { tabId: a.id } });
    await commands.run('data.compareDiff');
    expect(names()).toEqual(['c.csv', 'a.csv']);
  });

  it('works with no file open, and Close closes the comparison in front', async () => {
    const { state, commands } = setup();
    expect(commands.isEnabled('data.compareDiff')).toBe(true);
    expect(commands.isEnabled('file.closeTab')).toBe(false);
    await commands.compare.compareDropped([dropped('a.csv', 'a\n'), dropped('b.csv', 'b\n')], [null, null]);
    expect(commands.isEnabled('file.save')).toBe(false);
    expect(commands.isEnabled('file.closeTab')).toBe(true);
    await commands.run('file.closeTab');
    expect(state.comparisons.list).toEqual([]);
  });
});

describe('Edit > Unsaved Changes > Compare with Saved File', () => {
  it('sets an edited text file beside what was last saved, and needs a change', async () => {
    const { state, commands, names } = setup();
    await commands.openDroppedFiles([dropped('notes.md', 'one\r\ntwo\nthree\n')], [null]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    expect(commands.isEnabled('file.compareSaved')).toBe(false);
    expect(commands.disabledReason('file.compareSaved')).toBe(t('menu.file.compareSavedTooltip'));
    state.editCell(tab, 0, 0, 'one\n2\nthree\n');
    await commands.run('file.compareSaved');
    expect(names()).toEqual(['notes (saved).md', 'notes.md']);
    const { left, right } = state.comparisons.active!;
    expect([readText(left), readText(right)]).toEqual(['one\ntwo\nthree\n', 'one\n2\nthree\n']);
    expect([writtenAs(left)?.lineEndings, writtenAs(right)?.lineEndings]).toEqual(['mixed', 'mixed']);
    expect(right.tab).toBe(tab);
  });

  it('has nothing to compare a new document with', async () => {
    const { state, commands } = setup();
    await commands.run('file.newText');
    state.editCell(state.activeTab!, 0, 0, 'text');
    expect(commands.isEnabled('file.compareSaved')).toBe(false);
  });
});

describe('opening a compared file', () => {
  it('opens one that was only read, once, and compares it no second time', async () => {
    const { state, commands } = setup();
    await commands.compare.compareDropped([dropped('a.csv', 'a\n'), dropped('b.csv', 'b\n')], [null, null]);
    const comparison = state.comparisons.active!;
    await new ComparisonRun(comparison).run({ as: 'table' }, noPace);
    await commands.compare.showFile(comparison, 'right', 0);
    expect(state.activeTab?.name).toBe('b.csv');
    expect(comparison.right).toMatchObject({ tab: state.activeTab, loaded: null });
    expect(comparison.right.read).toEqual({
      doc: state.activeTab!.doc,
      revision: state.activeTab!.doc.revisionCounter,
    });
    state.comparisons.activate(comparison.id);
    await commands.compare.showFile(comparison, 'right', null);
    expect(state.tabs).toHaveLength(1);
  });

  it('takes no other file for one that was not opened', async () => {
    const { state, commands, ui } = setup();
    const other = inTab(state, 'other.csv', 'x\n').tab;
    await commands.compare.compareDropped([dropped('a.csv', 'a\n'), dropped('b.csv', 'b\n')], [null, null]);
    const comparison = state.comparisons.active!;
    vi.stubGlobal('navigator', { deviceMemory: 0.5 });
    vi.mocked(ui.confirmLargeOpen).mockResolvedValueOnce('cancel');
    await commands.compare.showFile(comparison, 'right', 0);
    expect(state.tabs).toEqual([other]);
    expect(comparison.right).toMatchObject({ tab: null, loaded: { file: { name: 'b.csv' } } });

    // Turned to another file while this one was opened.
    vi.mocked(ui.confirmLargeOpen).mockResolvedValueOnce('open');
    state.subscribe((event) => event === 'tabs' && state.activateTab(other!.id));
    await commands.compare.showFile(comparison, 'right', 0);
    expect(comparison.right.tab?.name).toBe('b.csv');
    vi.unstubAllGlobals();
  });
});

describe('what a file holds', () => {
  it('reads a CSV file by row, with the line each row starts on', async () => {
    const { state } = setup();
    const file = inTab(state, 'a.csv', 'a,"x\ny"\r\nb,c\r\n');
    expect(await readTable(file, noPace)).toEqual({
      rows: [
        ['a', 'x\ny'],
        ['b', 'c'],
      ],
      lines: [0, 2],
      cutFrom: null,
    });
    expect(waysToCompare(file)).toEqual(['table', 'text']);
    expect(writtenAs(file)).toEqual({
      ...{ encoding: 'utf-8', bom: false, lineEndings: 'crlf' },
      ...{ delimiter: ',', hasFinalNewline: true },
    });
  });

  it('reads the text of a CSV file as saving it now would write it', () => {
    const { state } = setup();
    const file = inTab(state, 'a.csv', enc('名前,"数"\n', 'shift_jis'));
    expect(readText(file)).toBe('名前,"数"\n');
    state.editCell(file.tab!, 0, 0, '氏名');
    expect(readText(file)).toBe('氏名,"数"\n');
  });

  it('reads the computed values of a worksheet, as they are shown', async () => {
    const { state } = setup();
    const book = RsfDocument.fromValues('b.rsf', ',', [['2', '=A1*10']], 2);
    const file = { tab: state.addTab('b.rsf', book, null), loaded: null, sheetId: null, read: null };
    expect((await readTable(file, noPace)).rows).toEqual([['2', '20']]);
    expect(waysToCompare(file)).toEqual(['table']);
    expect(writtenAs(file)).toBeNull();
  });

  it('knows two files of the same bytes, as long as neither is edited', () => {
    const { state } = setup();
    const [a, b, c] = ['1,2\n', '1,2\n', '1,"2"\n'].map((text, i) => inTab(state, `${i}.csv`, text));
    expect(sameBytes(a, b)).toBe(true);
    expect(sameBytes(a, c)).toBe(false);
    state.editCell(b.tab!, 0, 0, '9');
    expect(sameBytes(a, b)).toBe(false);
  });
});

describe('the saved differences', () => {
  const rowsOf = async (left: string, right: string, request: CompareRequest): Promise<string[][]> => {
    const { state } = setup();
    const comparison = state.comparisons.open(inTab(state, 'a.csv', left), inTab(state, 'b.csv', right));
    return differenceRows(await new ComparisonRun(comparison).run(request, noPace));
  };

  it('hold a row for each difference, with its place and its values in both files', async () => {
    const left = 'id,name\n1,Ann\n2,Bob\n3,Cy\n4,Di\n';
    const right = 'id,name\n1,Ann\n2,Rob\n4,Di\n5,Ed\n';
    expect(await rowsOf(left, right, { as: 'table' })).toEqual([
      ['diff_type', 'before_row', 'after_row', 'before:id', 'before:name', 'after:id', 'after:name'],
      ['modified', '3', '3', '2', 'Bob', '2', 'Rob'],
      ['deleted', '4', '', '3', 'Cy', '', ''],
      ['added', '', '5', '', '', '5', 'Ed'],
    ]);
  });

  it('hold a row for each line of two texts', async () => {
    expect(await rowsOf('one\ntwo\n', 'one\nthree\n', { as: 'text' })).toEqual([
      ['diff_type', 'before_line', 'after_line', 'before', 'after'],
      ['deleted', '2', '', 'two', ''],
      ['added', '', '2', '', 'three'],
    ]);
  });

  it('are saved under the name of the later file', async () => {
    const picked = new Disk('for Ann.csv');
    const dialog = withSaveDialog(picked);
    const { state, commands, ui } = setup();
    const comparison = state.comparisons.open(
      inTab(state, 'a.csv', 'a\n1\n'),
      inTab(state, 'b.csv', 'a\n2\n'),
    );
    await commands.compare.exportCsv(
      comparison,
      await new ComparisonRun(comparison).run({ as: 'table' }, noPace),
    );
    expect(dialog.mock.calls[0][0].suggestedName).toBe('b-diff.csv');
    expect(picked.text).toContain('diff_type,before_row,after_row,before:a,after:a');
    expect(ui.notify).toHaveBeenCalledWith(t('compare.exported', { name: 'for Ann.csv' }), 'info');
  });
});

it('copies the result as text, and says so, or that the browser did not allow it', async () => {
  const { state, commands, ui } = setup();
  const comparison = state.comparisons.open(
    inTab(state, 'old.csv', 'a\n1\n'),
    inTab(state, 'new.csv', 'a\n2\n'),
  );
  const result = await new ComparisonRun(comparison).run({ as: 'table' }, noPace);
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await commands.compare.copyAsText(comparison, result);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(comparisonText(comparison, result));
  expect(ui.notify).toHaveBeenLastCalledWith(t('compare.copied'), 'info');

  writeText.mockRejectedValueOnce(new Error('not allowed'));
  await commands.compare.copyAsText(comparison, result);
  expect(ui.notify).toHaveBeenLastCalledWith(t('compare.copyFailed'), 'error');
});
