// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * File > Check Before Sending…: the side panel that says in one list how a
 * file stands before it goes to somebody else (design system D-111).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { AppState, type Tab } from '../../src/app/state';
import type { EditorDocument } from '../../src/core/editor-document';
import { RsfDocument } from '../../src/core/rsf/document';
import { Worksheet } from '../../src/core/workbook/worksheet';
import type { CheckLinks } from '../../src/ui/check-findings';
import { CheckPanel } from '../../src/ui/check-panel';
import type { ImportCheckStatus } from '../../src/ui/dialogs/csv/changes';
import { asCsv, doc, savedAndRead } from '../support/helpers';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  setLocale('en');
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
});
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

const csv = (text: string) => doc(text, { encoding: 'utf-8', delimiter: ',' });

/** The panel over `file`, as it was opened from a file, and where its rows lead. */
function setup(file: EditorDocument | null, more: Partial<Tab> = {}, sheet: ImportCheckStatus | null = null) {
  const state = new AppState();
  const tab = file && state.addTab('list.csv', file, null, false, { fileSize: 10, ...more });
  const led: string[] = [];
  const to =
    (name: string) =>
    (...args: unknown[]): void =>
      void led.push([name, ...args.filter((arg) => typeof arg === 'string')].join(' '));
  const links: CheckLinks = {
    canRun: () => true,
    run: to('run'),
    importStatus: () => sheet,
    showProblems: to('showProblems'),
    nextUnreadable: to('nextUnreadable'),
    showBrokenCells: to('showBrokenCells'),
    showComments: to('showComments'),
    showNotCarried: to('showNotCarried'),
    goToHidden: to('goToHidden'),
  };
  const panel = new CheckPanel(state, links);
  document.body.append(panel.element);
  return { state, tab: tab as Tab, panel, led, links };
}

/** Opens the panel and waits until it has looked through the file. */
async function opened(...args: Parameters<typeof setup>) {
  const all = setup(...args);
  all.panel.open();
  await done(all.panel);
  return all;
}

const done = (panel: CheckPanel): Promise<void> =>
  vi.waitFor(() => expect(panel.message.textContent).not.toMatch(/^Looking through/));

const rowOf = (panel: CheckPanel, id: string): HTMLElement | null =>
  panel.list.querySelector<HTMLElement>(`#check-${id}`);

/** What a row says, and the tone of its sign. */
function row(panel: CheckPanel, id: string): string[] | null {
  const found = rowOf(panel, id);
  const text = (part: string): string => found?.querySelector(`.finding-row-${part}`)?.textContent ?? '';
  const sign = found?.querySelector('.check-sign')?.getAttribute('class') ?? '';
  return (
    found && [sign.replace('ui-icon', '').replace('check-sign', '').trim(), text('amount'), text('detail')]
  );
}

const ids = (panel: CheckPanel): string[] =>
  Array.from(panel.list.querySelectorAll('.finding-row')).map(({ id }) => id.replace('check-', ''));

describe('CheckPanel with a CSV file', () => {
  it('says so when there is nothing worth a look, with every thing it looked at', async () => {
    const { panel } = await opened(csv('code,name\nA-1,apple\nA-2,pear\n'));
    expect(panel.message.textContent).toBe(t('panel.check.clear'));
    expect(ids(panel)).toEqual([
      ...['changes', 'structure', 'characters', 'values', 'duplicates', 'import', 'compare'],
    ]);
    expect(row(panel, 'changes')).toEqual(['clear', '', t('check.changes.none')]);
    expect(row(panel, 'structure')).toEqual(['clear', '', t('check.structure.none')]);
    expect(row(panel, 'characters')).toEqual(['clear', '', t('check.characters.none')]);
    expect(row(panel, 'values')).toEqual(['clear', '', t('check.values.none')]);
    expect(row(panel, 'duplicates')).toEqual(['clear', '', t('check.duplicates.none')]);
    expect(row(panel, 'import')).toEqual(['open', '', t('check.import.start')]);
    expect(row(panel, 'compare')).toEqual(['open', '', t('check.compare.start')]);
  });

  it('counts what is worth a look, and says of what kinds it is', async () => {
    const { panel } = await opened(csv('code,name,when\n007,a\u200bb,1-2\n007,a\u200bb,1-2\n8,①\n'));
    expect(panel.message.textContent).toBe(t('panel.check.found', { n: 4 }));
    expect(row(panel, 'structure')).toEqual([
      ...['found', '1', t('panel.checkChars.kindCount', { kind: t('diag.inconsistent-field-count'), n: 1 })],
    ]);
    expect(row(panel, 'characters')?.slice(0, 2)).toEqual(['found', '3']);
    expect(row(panel, 'values')).toEqual(['found', '4', 'Leading zeros (2), Read as a date or time (2)']);
    expect(row(panel, 'duplicates')).toEqual(['found', '1', t('check.duplicates.found')]);
  });

  it('only tells of dates that stay the same day, and counts them with values at risk', async () => {
    const dates = await opened(csv('when,n\n2026-11-01,1\n2026-11-02,2\n'));
    expect(dates.panel.message.textContent).toBe(t('panel.check.clear'));
    expect(row(dates.panel, 'values')).toEqual(['note', '2', 'Dates written another way (2)']);
    const mixed = await opened(csv('when,n\n2026-11-01,1\n2026-11-02,1-2\n'));
    expect(mixed.panel.message.textContent).toBe(t('panel.check.found', { n: 1 }));
    expect(row(mixed.panel, 'values')).toEqual([
      ...['found', '3', 'Read as a date or time (1), Dates written another way (2)'],
    ]);
  });

  it('leads to the tool each row is about', async () => {
    const { panel, led } = await opened(csv('code,name\n007,a\u200bb\n007\n'));
    for (const id of ids(panel)) rowOf(panel, id)!.click();
    expect(led).toEqual([
      'run file.reviewChanges',
      'showProblems',
      'run data.checkCharacters',
      'run data.checkValueChanges',
      'run sheet.removeDuplicateRows',
      'run data.checkImport',
      'run data.compareDiff',
    ]);
  });

  it('has nothing to press where there is nothing to open', async () => {
    const { panel } = await opened(csv('code,name\nA-1,apple\n'));
    expect(rowOf(panel, 'structure')!.tagName).toBe('DIV');
    expect(rowOf(panel, 'structure')!.querySelector('.finding-row-end')).toBeNull();
    expect(rowOf(panel, 'characters')!.tagName).toBe('BUTTON');
    expect(rowOf(panel, 'characters')!.querySelector('.finding-row-end')).not.toBeNull();
  });

  it('tells of characters that could not be read', async () => {
    const bytes = new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x31, 0x2c, 0xff, 0x0a]);
    const { panel, led } = await opened(doc(bytes, { encoding: 'utf-8', delimiter: ',' }));
    expect(row(panel, 'unreadable')).toEqual(['found', '', t('check.unreadable.next')]);
    rowOf(panel, 'unreadable')!.click();
    expect(led).toEqual(['nextUnreadable']);
  });

  it('says how the file stands against its check sheet', async () => {
    const sheet = 'Shop';
    const shown = async (status: ImportCheckStatus) =>
      row((await opened(csv('code\n1\n'), {}, status)).panel, 'import');
    expect(await shown({ state: 'unchecked', sheet })).toEqual([
      ...['open', '', t('csvChanges.check.unchecked', { sheet })],
    ]);
    expect(await shown({ state: 'changed', sheet })).toEqual([
      ...['open', '', t('csvChanges.check.changed', { sheet })],
    ]);
    expect(await shown({ state: 'checked', sheet, rules: 0, cells: 0 })).toEqual([
      ...['clear', '', t('csvChanges.check.passed', { sheet })],
    ]);
    expect(await shown({ state: 'checked', sheet, rules: 2, cells: 7 })).toEqual([
      ...['found', '2', t('csvChanges.check.failedCells', { sheet, rules: 2, cells: 7 })],
    ]);
  });

  it('says what a save changes', async () => {
    const { state, tab, panel } = await opened(csv('code,name\nA-1,apple\n'));
    state.editCell(tab, 1, 1, 'plum');
    panel.render();
    await done(panel);
    expect(row(panel, 'changes')).toEqual(['note', '', t('status.edits', { n: 1 })]);
    // What is not worth a look is not counted as such.
    expect(panel.message.textContent).toBe(t('panel.check.clear'));
    state.tableSaved(tab, savedAndRead(asCsv(tab.doc)).after(null), null);
    panel.render();
    await done(panel);
    expect(row(panel, 'changes')).toEqual(['clear', '', t('check.changes.none')]);
  });

  it('says so of a file that was never saved', async () => {
    const { panel } = await opened(csv('a\n1\n'), { fileSize: null });
    expect(row(panel, 'changes')).toEqual(['note', '', t('check.changes.unsaved')]);
  });

  it('looks again when the file changes, and keeps the keyboard on its row', async () => {
    const { state, tab, panel } = await opened(csv('code,name\n007,apple\n008,pear\n'));
    expect(row(panel, 'values')).toEqual(['found', '2', 'Leading zeros (2)']);
    rowOf(panel, 'values')!.focus();
    state.editCell(tab, 1, 0, '7');
    panel.render();
    // The last list stands until the new one is there.
    expect(row(panel, 'values')).toEqual(['found', '2', 'Leading zeros (2)']);
    await done(panel);
    expect(row(panel, 'values')).toEqual(['found', '1', 'Leading zeros (1)']);
    expect(document.activeElement).toBe(rowOf(panel, 'values'));
  });

  it('does not look again at a large file until it is asked to', async () => {
    const lines = Array.from({ length: 50_001 }, (_, i) => `00${i},a,b,c`);
    const { state, tab, panel } = await opened(csv(`code,x,y,z\n${lines.join('\n')}\n`));
    const stale = panel.recheckButton.parentElement!;
    expect([stale.hidden, row(panel, 'values')?.[1]]).toEqual([true, '50,001']);
    state.editCell(tab, 1, 0, '7');
    panel.render();
    expect([stale.hidden, row(panel, 'values')?.[1]]).toEqual([false, '50,001']);
    panel.recheckButton.click();
    expect(stale.hidden).toBe(true);
    await done(panel);
    expect([stale.hidden, row(panel, 'values')?.[1]]).toEqual([true, '50,000']);
  });
});

describe('CheckPanel with a workbook', () => {
  function book(): RsfDocument {
    const file = RsfDocument.empty('book.rsf', 5, 3);
    file.setCell(0, 0, '1');
    file.markSaved();
    return file;
  }

  /** Puts a hidden worksheet in `file`. */
  function addHidden(file: RsfDocument): Worksheet {
    const sheet = Worksheet.fromValues('old', 'Old', [['1', '2']], 2);
    file.insertSheetAt(1, sheet);
    file.setSheetHidden(sheet.id, true);
    return sheet;
  }

  it('says so when there is nothing worth a look', async () => {
    const { panel } = await opened(book());
    expect(panel.message.textContent).toBe(t('panel.check.clear'));
    expect(ids(panel)).toEqual(['changes', 'cells', 'hidden', 'comments', 'compare']);
    expect(row(panel, 'cells')).toEqual(['clear', '', t('check.cells.none')]);
    expect(row(panel, 'hidden')).toEqual(['clear', '', t('check.hidden.none')]);
    expect(row(panel, 'comments')).toEqual(['clear', '', t('panel.comments.empty')]);
    expect(['hidden', 'comments'].map((id) => rowOf(panel, id)!.tagName)).toEqual(['DIV', 'DIV']);
  });

  it('tells of errors, of what is hidden and of comments', async () => {
    const file = book();
    file.setCell(1, 0, '=1/0');
    const [first] = file.sheets;
    first.hiddenRows = [{ from: 2, to: 3 }];
    first.setComment(0, 0, 'why?');
    addHidden(file);
    const { panel, led } = await opened(file);
    expect(panel.message.textContent).toBe(t('panel.check.found', { n: 4 }));
    expect(ids(panel)).toEqual([
      ...['changes', 'cells', 'hiddenSheets', 'hiddenLines', 'comments', 'compare'],
    ]);
    expect(row(panel, 'cells')).toEqual(['found', '1', 'Formula errors (1)']);
    expect(row(panel, 'hiddenSheets')).toEqual(['found', '1', t('check.hiddenSheets.found')]);
    expect(row(panel, 'hiddenLines')).toEqual([
      ...['found', '2', t('check.hiddenLines.found', { rows: 2, cols: 0 })],
    ]);
    expect(row(panel, 'comments')).toEqual(['found', '1', t('check.comments.found')]);
    for (const id of ids(panel)) rowOf(panel, id)!.click();
    expect(led).toEqual([
      'run file.compareSaved',
      'showBrokenCells',
      'run worksheet.showHidden',
      'goToHidden',
      'showComments',
      'run data.compareDiff',
    ]);
  });

  it('names rows hidden on a sheet that is hidden too, without going there', async () => {
    const file = book();
    addHidden(file).hiddenCols = [{ from: 0, to: 0 }];
    const { panel } = await opened(file);
    expect(row(panel, 'hiddenLines')?.[1]).toBe('1');
    expect(rowOf(panel, 'hiddenLines')!.tagName).toBe('DIV');
  });

  it('tells what of an XLSX file is not shown', async () => {
    const xlsx = { notCarried: ['a', 'b'] } as unknown as Tab['xlsx'];
    const { panel, led } = await opened(book(), { xlsx });
    expect(row(panel, 'notCarried')).toEqual(['note', '2', t('check.notCarried.found')]);
    rowOf(panel, 'notCarried')!.click();
    expect(led).toEqual(['showNotCarried']);
  });
});

describe('CheckPanel without a table', () => {
  it('says that it works on files with one', () => {
    const { panel } = setup(null);
    panel.open();
    expect(panel.message.textContent).toBe(t('panel.check.noTable'));
    expect(panel.list.childElementCount).toBe(0);
  });

  it('looks through the next file that is shown, and says it in another language', async () => {
    const { state, panel } = setup(null);
    panel.open();
    state.addTab('list.csv', csv('a,b\n1,2\n'), null, false, { fileSize: 8 });
    panel.render();
    await done(panel);
    expect(panel.message.textContent).toBe(t('panel.check.clear'));
    setLocale('ja');
    panel.refresh();
    expect(panel.message.textContent).toBe(t('panel.check.clear'));
    expect(panel.element.getAttribute('aria-label')).toBe(t('panel.check.title'));
  });

  it('shows nothing of a look that was going on when it was closed', async () => {
    const { panel } = setup(csv('a,b\n1,2\n'));
    panel.open();
    panel.close();
    expect(panel.isOpen).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(row(panel, 'values')).toEqual(['looking', '', '']);
  });
});
