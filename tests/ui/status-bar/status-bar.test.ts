// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { CATALOGS, setLocale, t } from '../../../src/app/i18n';
import {
  getStatusAggregate,
  getStatusItemOrder,
  getStatusItemPlace,
  resetStatusItems,
  setStatusAggregate,
  setStatusItemOrder,
  setStatusItemPlace,
  STATUS_ITEMS,
} from '../../../src/app/prefs/status-bar';
import { APP_VERSION_DISPLAY } from '../../../src/app/version';
import { LONG_PRESS_MS } from '../../../src/ui/grid/touch-gestures';
import { customizeStatusBar } from '../../../src/ui/dialogs/status-bar-customize';
import { StatusBar } from '../../../src/ui/status-bar';
import { formatFileSize } from '../../../src/ui/status-bar/format';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { decodeTextFile } from '../../../src/core/interchange/text-file';
import { savedDocument } from '../../../src/core/csv/saved-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { asCsv, doc, saved, utf8 } from '../../support/helpers';

beforeEach(() => {
  document.body.textContent = '';
});

/** The rows of a popover's table, each as its cells' text. */
function tableRows(popover: Element): string[][] {
  return [...popover.querySelectorAll('tr')].map((row) =>
    [...row.children].map((cell) => cell.textContent ?? ''),
  );
}

describe('StatusBar selection figure (design system D-55)', () => {
  function select(csv: string, col = 0) {
    localStorage.clear();
    setLocale('en');
    const state = new AppState();
    const tab = state.addTab('n.csv', doc(csv), null);
    const statusBar = new StatusBar(
      state,
      () => undefined,
      () => undefined,
    );
    document.body.append(statusBar.element);
    state.setSelection(tab, { row: tab.doc.rowCount - 1, col }, { row: 0, col });
    statusBar.render();
    const figure = (): HTMLButtonElement => statusBar.element.querySelector('.status-figure')!;
    return { state, tab, statusBar, figure };
  }

  it('shows one figure for a range, the sum, as a chip', () => {
    const { statusBar, figure } = select('alice,1\nbob,2\ncarol,3\n', 1);
    expect(statusBar.element.querySelectorAll('.status-figure')).toHaveLength(1);
    expect(figure().classList.contains('status-chip')).toBe(true);
    expect(figure().textContent).toBe('Sum 6');
    // In the selection group's live region, not among the file's details.
    expect(figure().closest('.status-group-selection [role="status"]')).not.toBeNull();
  });

  it('steps through the sum, average, count, minimum and maximum on a click, and keeps the choice', () => {
    const { statusBar, figure } = select('1\n2\n2\n');
    const seen = [figure().textContent];
    for (let i = 0; i < 5; i++) {
      figure().click();
      seen.push(figure().textContent);
    }
    expect(seen).toEqual(['Sum 5', 'Avg 1.67', 'Not blank 3', 'Min 1', 'Max 2', 'Sum 5']);
    figure().click();
    expect(getStatusAggregate()).toBe('average');
    statusBar.render();
    expect(figure().textContent).toBe('Avg 1.67');
  });

  it('shows the count when nothing selected is a number, and lists every figure on a right-click', () => {
    const { figure } = select('alice\nbob\ncarol\n');
    expect(figure().textContent).toBe('Not blank 3');
    figure().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const popover = document.querySelector('.status-figures-popover')!;
    expect(tableRows(popover)).toEqual([
      ['Cells selected', '3'],
      ['Not blank', '3'],
      ['Numbers', '0'],
    ]);
    // Not the bar's own right-click menu.
    expect(document.body.textContent).not.toContain(t('menu.view.customizeStatusBar'));
  });

  it('lists all seven figures when the range holds numbers', () => {
    const { figure } = select('1\n2\n2\n');
    figure().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const popover = document.querySelector('.status-figures-popover')!;
    expect(tableRows(popover)).toEqual([
      ['Cells selected', '3'],
      ['Not blank', '3'],
      ['Numbers', '3'],
      ['Sum', '5'],
      ['Average', '1.67'],
      ['Minimum', '1'],
      ['Maximum', '2'],
    ]);
  });

  it('opens every figure on a long press, and the release does not step to the next', () => {
    vi.useFakeTimers();
    try {
      const { figure } = select('1\n2\n');
      const press = (type: string): void => {
        const event = new MouseEvent(type, { bubbles: true, clientX: 5, clientY: 5 });
        Object.defineProperty(event, 'pointerType', { value: 'touch' });
        figure().dispatchEvent(event);
      };
      press('pointerdown');
      vi.advanceTimersByTime(LONG_PRESS_MS + 10);
      expect(document.querySelector('.status-figures-popover')).not.toBeNull();
      press('pointerup');
      figure().click();
      expect(figure().textContent).toBe('Sum 3');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows no figure for a single cell', () => {
    const { state, tab, statusBar } = select('1\n2\n');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    statusBar.render();
    expect(statusBar.element.querySelector('.status-figure')).toBeNull();
  });

  it.each([
    ['whole numbers', '1\n2\n2\n', 'Avg 1.67'],
    ['an exact average', '1\n2\n', 'Avg 1.5'],
    ['values with one decimal place', '0.1\n0.2\n0.2\n', 'Avg 0.167'],
    ['values with three decimal places', '0.125\n1\n1\n', 'Avg 0.70833'],
    ['large whole numbers', '3600\n3600\n2376\n', 'Avg 3,192'],
    ['very small values', '0.0000001\n0.0000002\n0.0000002\n', 'Avg 0.000000167'],
  ])('rounds the average of %s to two places more than the values show', (_, csv, expected) => {
    const { figure } = select(csv);
    figure().click();
    expect(figure().textContent).toBe(expected);
  });
});

describe('StatusBar groups and Details (design system D-55)', () => {
  it('draws the file, the selection and editing as three groups on one line', () => {
    localStorage.clear();
    setLocale('en');
    const state = new AppState();
    state.addTab('names.csv', doc('alice\nbob\n'), null);
    const statusBar = new StatusBar(
      state,
      () => undefined,
      () => undefined,
    );
    const groups = [...statusBar.element.children].map((g) => g.className);
    expect(groups).toEqual([
      'status-group status-group-document',
      'status-group status-group-selection',
      'status-group status-group-edit',
    ]);
    const documentGroup = statusBar.element.querySelector('.status-group-document')!;
    // The format; the size and engine are under Details by default, and so is
    // the kind, which the file's tab says already.
    expect(documentGroup.textContent).toBe('UTF-8 · Comma · LF');
    expect(statusBar.element.textContent).not.toContain('Engine');
    expect(statusBar.element.textContent).not.toContain('bytes');
    // The version is in Details and About, not in the bar.
    expect(statusBar.element.textContent).not.toContain(APP_VERSION_DISPLAY);
  });

  it('keeps to one line: the zoom, then the file items from the right make way, and Details offers the zoom', async () => {
    localStorage.clear();
    setLocale('en');
    const state = new AppState();
    const commands = new Commands(
      state,
      new Proxy({} as UiPort, { get: () => vi.fn(async () => null) }),
      document,
    );
    const tab = state.addTab('n.csv', doc('1\n2\n'), null);
    state.setSelection(tab, { row: 1, col: 0 }, { row: 0, col: 0 });
    setStatusItemPlace('engine', 'bar');
    const statusBar = new StatusBar(
      state,
      () => undefined,
      () => undefined,
      commands,
    );
    document.body.append(statusBar.element);
    // A layout for jsdom: every item still shown is 50px wide, in a bar `width` wide.
    let width = 1000;
    const shown = (): number =>
      [...statusBar.element.querySelectorAll('.status-group > *, .status-selection > *')].filter(
        (node) => !node.closest('.status-made-way') && !node.classList.contains('status-selection'),
      ).length;
    Object.defineProperty(statusBar.element, 'clientWidth', { get: () => width });
    Object.defineProperty(statusBar.element, 'scrollWidth', { get: () => Math.max(width, shown() * 50) });
    const rects = vi
      .spyOn(Element.prototype, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);
    try {
      const madeWay = (): string[] =>
        [...statusBar.element.querySelectorAll('.status-made-way')].map(
          (node) => node.className.split(' ')[0]!,
        );
      // The bar is measured when what is going on is through.
      const rendered = async (): Promise<void> => {
        statusBar.render();
        await Promise.resolve();
      };
      await rendered();
      // Format, engine, figure, protection, zoom and Details (jsdom has no full screen).
      expect(shown()).toBe(6);
      expect(madeWay()).toEqual([]);
      width = 260;
      await rendered();
      expect(madeWay()).toEqual(['status-zoom']);
      width = 160;
      await rendered();
      // Then the file's items, from the right end: the engine before the format.
      expect(madeWay()).toEqual(['bar-button', 'engine-tag', 'status-zoom']);
      // The figure, protection and Details stay.
      expect(statusBar.element.querySelector('.status-figure')?.closest('.status-made-way')).toBeNull();
      statusBar.element.querySelector<HTMLButtonElement>('.status-more')!.click();
      const popover = document.querySelector('.status-details-popover')!;
      expect(popover.querySelector('.status-details-controls .status-zoom')).not.toBeNull();
      expect(tableRows(popover)).toContainEqual(['Delimiter', 'Comma']);
      width = 1000;
      await rendered();
      expect(madeWay()).toEqual([]);
    } finally {
      rects.mockRestore();
      resetStatusItems();
    }
  });

  it('leaves the version to the home screen when no document is open', () => {
    const statusBar = new StatusBar(
      new AppState(),
      () => undefined,
      () => undefined,
    );
    expect(statusBar.element.childElementCount).toBe(0);
  });
});

describe('StatusBar items, zoom, full screen and protection', () => {
  function withCommands(csv = 'a,1\nb,2\n') {
    localStorage.clear();
    setLocale('en');
    const state = new AppState();
    const commands = new Commands(
      state,
      new Proxy({} as UiPort, { get: () => vi.fn(async () => null) }),
      document,
    );
    const tab = state.addTab('data.csv', doc(csv), null);
    const toggle = vi.fn();
    const statusBar = new StatusBar(state, () => undefined, toggle, commands);
    document.body.append(statusBar.element);
    return { state, commands, tab, toggle, statusBar };
  }

  it('shows each item in the bar, behind Details, or not at all, as chosen', () => {
    const { statusBar } = withCommands();
    expect(statusBar.element.textContent).toContain('UTF-8 · Comma · LF');
    setStatusItemPlace('format', 'details');
    setStatusItemPlace('engine', 'bar');
    setStatusItemPlace('kind', 'hidden');
    statusBar.render();
    const documentGroup = statusBar.element.querySelector('.status-group-document')!;
    expect(documentGroup.textContent).toMatch(/^Engine: (WASM|JS)$/);
    const more = statusBar.element.querySelector<HTMLButtonElement>('.status-more')!;
    // An icon alone, named for a screen reader and by its tooltip.
    expect(more.textContent).toBe('');
    expect(more.getAttribute('aria-label')).toBe(t('status.details'));
    more.click();
    const popover = document.querySelector('.status-details-popover')!;
    // Every file detail in one table, wherever each is set to show: the format in full.
    const engine = statusBar.element.querySelector('.engine-tag')!.textContent.replace('Engine: ', '');
    expect(tableRows(popover)).toEqual([
      ['File'],
      ['Name', 'data.csv'],
      ['Saved in', t('status.location.none')],
      ['Type', 'CSV'],
      ['Size', expect.stringMatching(/^\d+ bytes$/)],
      ['Format'],
      ['Encoding', 'UTF-8 (No BOM)'],
      ['Delimiter', 'Comma'],
      ['Line endings', 'LF'],
      ['CSV engine', engine],
      ['Contents'],
      ['Rows × columns', expect.stringMatching(/^\d+ rows × \d+ columns$/)],
      ['App version', APP_VERSION_DISPLAY],
    ]);
    expect(popover.textContent).toContain(t('menu.view.customizeStatusBar'));
  });

  it('says JSONL, with no delimiter, engine or save options to show', () => {
    const { state, statusBar } = withCommands();
    const read = LosslessDocument.fromRecords(utf8('{"a":1}\n{"a":2}'), 'jsonl');
    if (!read.ok) throw new Error(read.problem.kind);
    state.addTab('log.jsonl', read.doc, null);
    setStatusItemPlace('engine', 'bar');
    statusBar.render();
    const documentGroup = statusBar.element.querySelector('.status-group-document')!;
    expect([...documentGroup.children].map((item) => item.textContent)).toEqual(['UTF-8 · LF']);
    expect(documentGroup.querySelector('button.status-format')).toBeNull();
    statusBar.element.querySelector<HTMLButtonElement>('.status-more')!.click();
    const names = tableRows(document.querySelector('.status-details-popover')!).map(([name]) => name);
    expect(names).toContain('Line endings');
    expect(names).not.toContain('Delimiter');
    expect(names).not.toContain('CSV engine');
  });

  it('tells how the text is indented, and is a button that changes it', () => {
    const { commands, state, statusBar } = withCommands();
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    state.addTab('a.py', RsfDocument.fromSourceText('a.py', 'text', 'a:\n    b\n', 'a', 'en'), null);
    statusBar.editorCaret = () => ({ line: 1, col: 1, lines: 3, chars: 9, cursors: 1 });
    statusBar.editorIndentation = () => ({ tabs: false, width: 4 });
    vi.spyOn(commands, 'isEnabled').mockReturnValue(true); // it asks the editor, which this bar has none of
    statusBar.render();
    const chip = (): HTMLButtonElement => statusBar.element.querySelector('button.status-indentation')!;
    expect(chip().textContent).toBe('Spaces: 4');
    chip().click();
    expect(run).toHaveBeenCalledExactlyOnceWith('lines.indentation');

    statusBar.editorIndentation = () => ({ tabs: true, width: 8 });
    statusBar.render();
    expect(chip().textContent).toBe('Tabs: 8');

    // A Markdown text shown formatted has no lines to indent.
    statusBar.editorIndentation = () => null;
    statusBar.render();
    expect(chip()).toBeNull();
  });

  it('tells how many cursors a text has in place of where the only one is', () => {
    const { state, statusBar } = withCommands();
    state.addTab('a.txt', RsfDocument.fromSourceText('a.txt', 'text', 'a a', 'a', 'en'), null);
    statusBar.editorCaret = () => ({ line: 1, col: 2, lines: 1, chars: 3, cursors: 2 });
    statusBar.render();
    const position = statusBar.element.querySelector('.status-editor-position')!;
    expect(position.textContent).toBe('2 cursors');
    statusBar.updateEditorCaret({ line: 1, col: 2, lines: 1, chars: 3, cursors: 1 });
    expect(position.textContent).toBe('Ln 1, Col 2');
  });

  it('tells what is unusual in a text file, and compares its unsaved changes with the saved file', () => {
    const { commands, state, statusBar } = withCommands();
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    const bytes = Uint8Array.from([...utf8('設定ファイル\r\nb\nc '), 0xff]);
    const { text, format } = decodeTextFile(bytes, 'text');
    const tab = state.addTab(
      'app.txt',
      RsfDocument.fromSourceText('app.txt', 'text', text, 'app', 'en'),
      null,
    );
    tab.textFile = format;
    tab.fileSize = bytes.length;
    statusBar.editorCaret = () => ({ line: 1, col: 1, lines: 3, chars: 7, cursors: 1 });
    statusBar.render();
    const documentGroup = statusBar.element.querySelector('.status-group-document')!;
    expect(documentGroup.textContent).toContain('UTF-8 · Mixed');
    const chip = documentGroup.querySelector<HTMLButtonElement>('button.status-format')!;
    expect(chip.dataset.tooltip).toContain(t('status.format.change'));
    expect(chip.dataset.tooltip).not.toContain('Delimiter');
    chip.click();
    expect(run).toHaveBeenCalledExactlyOnceWith('file.saveOptions');
    run.mockClear();
    expect(documentGroup.querySelector('.warn')?.textContent).toBe(t('status.undecodable'));
    expect(statusBar.element.querySelector('.status-unsaved')).toBeNull();

    state.editCell(tab, 0, 0, `${text}!`);
    statusBar.render();
    const compare = statusBar.element.querySelector<HTMLButtonElement>('button.status-unsaved')!;
    expect(compare.getAttribute('aria-label')).toBe(t('menu.file.compareSaved'));
    expect(compare.textContent).toBe('');
    compare.click();
    expect(run).toHaveBeenCalledExactlyOnceWith('file.compareSaved');

    // Details offers it too, where it says that there are unsaved changes.
    statusBar.element.querySelector<HTMLButtonElement>('.status-more')!.click();
    [...document.querySelectorAll<HTMLButtonElement>('.status-details-popover .status-table-action')]
      .find((button) => button.textContent === t('status.unsaved'))!
      .click();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith('file.compareSaved');
  });

  it('opens Save with Options from the CSV format chip', async () => {
    const { commands, statusBar } = withCommands();
    const run = vi.spyOn(commands, 'run');
    const chip = statusBar.element.querySelector<HTMLButtonElement>('button.status-format')!;
    expect(chip.classList.contains('status-chip')).toBe(true);
    expect(chip.dataset.tooltip).toContain('Delimiter: Comma');
    chip.click();
    expect(run).toHaveBeenCalledWith('file.saveOptions');

    // So do the lines under Details, where a narrow window has them; the delimiter is not chosen there.
    const lines = (): HTMLButtonElement[] => {
      statusBar.element.querySelector<HTMLButtonElement>('.status-more')!.click();
      return [
        ...document.querySelectorAll<HTMLButtonElement>('.status-details-popover .status-table-action'),
      ].filter((button) => button.dataset.tooltip === t('status.format.change'));
    };
    const found = lines();
    expect(found.map((button) => button.closest('tr')!.textContent)).toEqual([
      'EncodingUTF-8 (No BOM)',
      'Line endingsLF',
    ]);
    found[0].click();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('lists the edited cells from their count, in the bar or under Details', () => {
    const { commands, state, tab, statusBar } = withCommands();
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    state.setReadOnly(tab, false);
    state.editCell(tab, 1, 1, '3');
    statusBar.render();
    // Under Details by default (design system D-55): the line there opens the list.
    statusBar.element.querySelector<HTMLButtonElement>('.status-more')!.click();
    const actions = [
      ...document.querySelectorAll<HTMLButtonElement>('.status-details-popover .status-table-action'),
    ];
    const action = actions.find((button) => button.closest('tr')!.textContent.startsWith('Edited cells'))!;
    expect(action.closest('tr')!.textContent).toBe('Edited cells1');
    expect(action.dataset.tooltip).toBe(t('status.edits.review'));
    action.click();
    expect(run).toHaveBeenCalledWith('file.reviewChanges');

    setStatusItemPlace('edits', 'bar');
    statusBar.render();
    const chip = statusBar.element.querySelector<HTMLButtonElement>('button.status-edits')!;
    expect(chip.classList.contains('status-chip')).toBe(true);
    chip.click();
    expect(run).toHaveBeenCalledTimes(2);

    // A new CSV has no original to compare with: the count only informs.
    tab.neverSaved = true;
    statusBar.render();
    expect(statusBar.element.querySelector('button.status-edits')).toBeNull();
    expect(statusBar.element.textContent).toContain('1 edited cells');

    // Inserting a row makes another table of it: still unsaved, but with no edited cell to count.
    state.insertRows(tab, 0, 1);
    expect(tab.doc.isDirty).toBe(true);
    statusBar.render();
    expect(statusBar.element.querySelector('.status-edits')).toBeNull();
    setStatusItemPlace('edits', 'details');
  });

  it('counts deleted rows with the edited cells, and lists them from the same chip', () => {
    const { commands, state, tab, statusBar } = withCommands('a,1\nb,2\nc,3\n');
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    state.setReadOnly(tab, false);
    setStatusItemPlace('edits', 'bar');
    expect(state.deleteRows(tab, 1, 1)).toBe(true);
    statusBar.render();
    const chip = (): HTMLButtonElement =>
      statusBar.element.querySelector<HTMLButtonElement>('button.status-edits')!;
    expect(chip().textContent).toBe('1 deleted rows');
    chip().click();
    expect(run).toHaveBeenCalledWith('file.reviewChanges');
    state.editCell(tab, 0, 1, '9');
    statusBar.render();
    expect(chip().textContent).toBe('1 edited cells, 1 deleted rows');
    // The dot on the file's tab says so, and Details does.
    expect(statusBar.element.textContent).not.toContain(t('status.unsaved'));
    // Undo past a save: the row is one the file does not have, the cell one it has another value for.
    const edited = asCsv(tab.doc);
    state.tableSaved(tab, savedDocument(edited, saved(edited)), null);
    statusBar.render();
    expect(statusBar.element.querySelector('button.status-edits')).toBeNull();
    state.undo(tab);
    state.undo(tab);
    statusBar.render();
    expect(chip().textContent).toBe('1 edited cells, 1 rows brought back');
    setStatusItemPlace('edits', 'details');
  });

  it('shows the size of an RSF or text file once it was opened or saved, in bytes and KB', () => {
    const { state, statusBar } = withCommands();
    expect(formatFileSize(512)).toBe('512 bytes');
    expect(formatFileSize(2048)).toBe('2,048 bytes (2.0 KB)');
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3,145,728 bytes (3.0 MB)');
    setStatusItemPlace('size', 'bar');
    const book = state.addTab('book.rsf', RsfDocument.empty('book.rsf', 3, 3), null);
    statusBar.render();
    expect(statusBar.element.textContent).not.toContain('bytes');
    book.fileSize = 4096;
    statusBar.render();
    expect(statusBar.element.textContent).toContain('4,096 bytes (4.0 KB)');
  });

  it('shows the bar items in the order arranged, within their group', () => {
    localStorage.clear();
    const { statusBar } = withCommands();
    setStatusItemPlace('kind', 'bar');
    statusBar.render();
    const text = (): string => statusBar.element.querySelector('.status-group-document')!.textContent ?? '';
    expect(text()).toBe('CSVUTF-8 · Comma · LF');
    setStatusItemOrder(['format', ...STATUS_ITEMS.filter((id) => id !== 'format')]);
    statusBar.render();
    expect(text()).toBe('UTF-8 · Comma · LFCSV');
    resetStatusItems();
  });

  it('reads a saved order, ignoring unknown items and placing missing ones by default', () => {
    localStorage.clear();
    expect(getStatusItemOrder()).toEqual([...STATUS_ITEMS]);
    localStorage.setItem('refrain-csv-html.statusOrder', '["size","nope","kind","size"]');
    const order = getStatusItemOrder();
    expect(order[0]).toBe('size');
    expect(order.indexOf('size')).toBeLessThan(order.indexOf('kind'));
    expect([...order].sort()).toEqual([...STATUS_ITEMS].sort());
    // Format follows Kind, the item before it by default.
    expect(order.indexOf('format')).toBe(order.indexOf('kind') + 1);
    localStorage.setItem('refrain-csv-html.statusOrder', 'not json');
    expect(getStatusItemOrder()).toEqual([...STATUS_ITEMS]);
    localStorage.clear();
  });

  it('keeps the places in this browser, ignoring anything unreadable', () => {
    localStorage.clear();
    // The defaults (design system D-55, D-98): the kind, counts, size and engine under Details.
    expect(STATUS_ITEMS.filter((id) => getStatusItemPlace(id) === 'bar')).toEqual([
      'format',
      'filter',
      'sort',
      'indentation',
      'selection',
    ]);
    expect(getStatusItemPlace('cell')).toBe('hidden');
    setStatusItemPlace('size', 'bar');
    expect(getStatusItemPlace('size')).toBe('bar');
    setStatusItemPlace('size', 'details');
    expect(localStorage.getItem('refrain-csv-html.statusItems')).toBeNull();
    localStorage.setItem('refrain-csv-html.statusItems', '{"size":"nowhere","kind":"bar","encoding":"bar"}');
    expect(getStatusItemPlace('size')).toBe('details');
    expect(getStatusItemPlace('kind')).toBe('bar');
    localStorage.setItem('refrain-csv-html.statusItems', 'not json');
    expect(getStatusItemPlace('kind')).toBe('details');
    resetStatusItems();
    expect(localStorage.getItem('refrain-csv-html.statusItems')).toBeNull();
  });

  it('keeps the chosen figure in this browser, the sum by default', () => {
    localStorage.clear();
    expect(getStatusAggregate()).toBe('sum');
    setStatusAggregate('max');
    expect(getStatusAggregate()).toBe('max');
    localStorage.setItem('refrain-csv-html.statusAggregate', 'median');
    expect(getStatusAggregate()).toBe('sum');
    setStatusAggregate('sum');
    expect(localStorage.getItem('refrain-csv-html.statusAggregate')).toBeNull();
  });

  it('zooms the spreadsheet from − , the list of levels and +', async () => {
    const { tab, statusBar } = withCommands();
    const select = statusBar.element.querySelector<HTMLSelectElement>('.status-zoom-select')!;
    expect(select.value).toBe('100');
    expect([...select.options].map((o) => o.value)).toEqual([
      '50',
      '75',
      '90',
      '100',
      '110',
      '125',
      '150',
      '200',
    ]);
    select.value = '150';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(tab.zoom).toBe(150));
    statusBar.render();
    statusBar.element.querySelector<HTMLButtonElement>(`[aria-label="${t('menu.view.zoomIn')}"]`)!.click();
    await vi.waitFor(() => expect(tab.zoom).toBe(200));
    statusBar.render();
    statusBar.element.querySelector<HTMLButtonElement>(`[aria-label="${t('menu.view.zoomOut')}"]`)!.click();
    await vi.waitFor(() => expect(tab.zoom).toBe(150));
  });

  it('lists a zoom that is not one of the levels', () => {
    const { tab, statusBar } = withCommands();
    tab.zoom = 80;
    statusBar.render();
    const select = statusBar.element.querySelector<HTMLSelectElement>('.status-zoom-select')!;
    expect(select.value).toBe('80');
  });

  it('says a protected file is, and is a pencil alone while the file can be edited', () => {
    const { state, tab, toggle, statusBar } = withCommands();
    state.setReadOnly(tab, true);
    statusBar.render();
    expect(statusBar.element.querySelectorAll('.status-protect')).toHaveLength(1);
    const on = statusBar.element.querySelector<HTMLButtonElement>('.status-protect')!;
    expect(on.classList.contains('status-protect-on')).toBe(true);
    expect(on.classList.contains('status-chip')).toBe(true);
    expect(on.closest('.status-group-edit')).not.toBeNull();
    expect(on.textContent).toBe(t('status.protected'));
    expect(on.querySelector('svg')).not.toBeNull();
    on.click();
    expect(toggle).toHaveBeenCalledTimes(1);
    state.setReadOnly(tab, false);
    statusBar.render();
    const edit = statusBar.element.querySelector<HTMLButtonElement>('.status-protect')!;
    expect(edit.classList.contains('status-protect-edit')).toBe(true);
    expect(edit.textContent).toBe('');
    expect(edit.getAttribute('aria-label')).toBe(t('status.editing'));
    expect(edit.dataset.tooltip).toContain(t('status.protect.protectTitle'));
    edit.click();
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  it('offers Customize Status Bar… on a right-click', () => {
    const { statusBar } = withCommands();
    statusBar.element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(document.body.textContent).toContain(t('menu.view.customizeStatusBar'));
  });
});

describe('View > Customize Status Bar…', () => {
  it('lists every item with its place, saving and redrawing at each change', () => {
    localStorage.clear();
    setLocale('en');
    const onChange = vi.fn();
    void customizeStatusBar(onChange);
    const select = document.querySelector<HTMLSelectElement>('#status-item-format')!;
    expect(document.querySelectorAll('[data-item]')).toHaveLength(STATUS_ITEMS.length);
    // Each item is named in both languages.
    for (const id of STATUS_ITEMS) {
      for (const locale of ['en', 'ja'] as const) {
        expect(CATALOGS[locale][`dialog.statusBar.item.${id}`], `${locale}: ${id}`).toBeTruthy();
      }
    }
    expect(select.value).toBe('bar');
    select.value = 'hidden';
    select.dispatchEvent(new Event('change'));
    expect(getStatusItemPlace('format')).toBe('hidden');
    expect(onChange).toHaveBeenCalledTimes(1);
    // Redrawn: the item now sits at the end of the Don't Show list.
    const hidden = document.querySelector('[data-place="hidden"]')!;
    expect([...hidden.querySelectorAll('[data-item]')].map((n) => n.getAttribute('data-item'))).toEqual([
      'cell',
      'format',
    ]);
  });

  it('moves an item up or down within its list and keeps that order', () => {
    localStorage.clear();
    setLocale('en');
    void customizeStatusBar(() => undefined);
    const bar = (): string[] =>
      [...document.querySelectorAll('[data-place="bar"] [data-item]')].map((n) =>
        n.getAttribute('data-item')!,
      );
    expect(bar().slice(0, 2)).toEqual(['format', 'filter']);
    document.querySelector<HTMLButtonElement>('[data-item="filter"] [data-control="up"]')!.click();
    expect(bar().slice(0, 2)).toEqual(['filter', 'format']);
    const order = getStatusItemOrder();
    expect(order.indexOf('filter')).toBeLessThan(order.indexOf('format'));
  });
});
