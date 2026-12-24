// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Hidden rows, columns and worksheets while a person works: hiding and
 * showing, where the selection goes, what the other commands do to what is
 * hidden, and undoing it all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClipboardController } from '../../../src/app/clipboard-controller';
import { t } from '../../../src/app/i18n';
import { hiddenBeside, unseenRows } from '../../../src/app/state/hidden-lines';
import type { CellRange } from '../../../src/core/clipboard';
import type { HiddenSpans } from '../../../src/core/workbook/hidden-lines';
import { parsePrintArea, printAreaToText } from '../../../src/core/workbook/print-area';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { doc as csvDoc } from '../../support/helpers';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};

/** `2-4 7`: 1-based row numbers, or column numbers, as spans of 0-based ones. */
const spans = (text: string): HiddenSpans =>
  (text === '' ? [] : text.split(' ')).map((part) => {
    const [from, to = from] = part.split('-').map(Number);
    return { from: from - 1, to: to - 1 };
  });
const texts = (lines: HiddenSpans): string =>
  lines.map(({ from, to }) => (from === to ? `${from + 1}` : `${from + 1}-${to + 1}`)).join(' ');

/** An open worksheet whose cells hold their own names, with rows and columns hidden. */
function open(rows: number, cols: number, hidden: { rows?: string; cols?: string } = {}) {
  const notify = vi.fn();
  const confirm = vi.fn(async (..._texts: string[]) => true);
  const values = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (__, c) => `${String.fromCharCode(97 + c)}${r + 1}`),
  );
  const chooseHiddenSheets = vi.fn(async (sheets: readonly { id: string }[]) => sheets.map(({ id }) => id));
  const sheet = openRsfSheet(values, editingUi({ notify, confirm, chooseHiddenSheets }));
  const { state, commands, tab, doc } = sheet;
  doc.setHiddenLinesOn(undefined, 'row', spans(hidden.rows ?? ''));
  doc.setHiddenLinesOn(undefined, 'col', spans(hidden.cols ?? ''));
  doc.markSaved();
  const select = (text: string): void => {
    const { top, left, bottom, right } = at(text);
    state.setSelection(tab, { row: top, col: left }, { row: bottom, col: right });
  };
  return {
    ...sheet,
    notify,
    confirm,
    chooseHiddenSheets,
    select,
    rows: () => texts(doc.activeSheet.hiddenRows),
    cols: () => texts(doc.activeSheet.hiddenCols),
    selected: () => {
      const range = state.selectedRange(tab);
      return range && printAreaToText(range);
    },
    async run(id: Parameters<typeof commands.run>[0], text = ''): Promise<void> {
      if (text) select(text);
      await commands.run(id);
    },
  };
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('hiding and showing rows and columns', () => {
  it('hides the selected ones as one undo step, and moves the selection to the next one shown', async () => {
    const sheet = open(8, 5);
    await sheet.run('sheet.hideRows', 'B2:C4');
    expect([sheet.rows(), sheet.cols(), sheet.selected()]).toEqual(['2-4', '', 'B5:B5']);
    expect(sheet.doc.isDirty).toBe(true);
    await sheet.run('sheet.hideCols', 'D1:E1');
    // Nothing is shown after column E, so the one before is selected.
    expect([sheet.rows(), sheet.cols(), sheet.selected()]).toEqual(['2-4', '4-5', 'C1:C1']);
    sheet.state.undo(sheet.tab);
    expect([sheet.rows(), sheet.cols()]).toEqual(['2-4', '']);
    sheet.state.undo(sheet.tab);
    expect(sheet.rows()).toBe('');
    sheet.state.redo(sheet.tab);
    expect(sheet.rows()).toBe('2-4');
    // The values are all still there.
    expect(sheet.doc.getValue(2, 1)).toBe('b3');
  });

  it('shows the hidden ones in the selection and right next to it, or all of them', async () => {
    const hidden = { rows: '2-3 5 8', cols: '1 4' };
    const sheet = open(10, 5, hidden);
    await sheet.run('sheet.showRows', 'B4:B4');
    expect(sheet.rows()).toBe('8');
    sheet.state.undo(sheet.tab);
    await sheet.run('sheet.showRows', 'B1:B6');
    expect(sheet.rows()).toBe('8');
    await sheet.run('sheet.showCols', 'B1:B1');
    expect(sheet.cols()).toBe('4');
    await sheet.run('sheet.showAllHidden');
    expect([sheet.rows(), sheet.cols()]).toEqual(['', '']);
    sheet.state.undo(sheet.tab);
    expect([sheet.rows(), sheet.cols()]).toEqual(['8', '4']);
  });

  it('are off, with the reason, where there is nothing to do', async () => {
    const sheet = open(4, 3, { rows: '2' });
    const why = (id: Parameters<typeof sheet.commands.run>[0]): string | null =>
      sheet.commands.isEnabled(id) ? null : (sheet.commands.disabledReason(id) ?? 'no reason');
    sheet.select('A4:A4');
    expect(why('sheet.showRows')).toBe(t('menu.hidden.noneTooltip.row'));
    expect(why('sheet.showCols')).toBe(t('menu.hidden.noneTooltip.col'));
    expect(why('sheet.hideRows')).toBeNull();
    expect(why('sheet.showAllHidden')).toBeNull();
    sheet.select('A1:C4');
    expect(why('sheet.hideRows')).toBe(t('notify.hidesAll.row'));
    expect(why('sheet.hideCols')).toBe(t('notify.hidesAll.col'));
    const csv = sheet.state.addTab('a.csv', csvDoc('a,b\r\n1,2\r\n'), null);
    sheet.state.setSelection(csv, { row: 0, col: 0 }, null);
    expect(why('sheet.hideRows')).toBe(t('menu.hidden.csvOnlyTooltip'));
    expect(why('sheet.showAllHidden')).toBe(t('menu.hidden.csvOnlyTooltip'));
  });

  it('never leave a sheet with nothing to see', async () => {
    const sheet = open(4, 3, { rows: '1-2' });
    await sheet.run('sheet.hideRows', 'A3:A4');
    expect(sheet.rows()).toBe('1-2');
    expect(sheet.notify).toHaveBeenCalledWith(t('notify.hidesAll.row'), 'warn');
    // A filter hides the only row that would be left.
    const filtered = open(4, 3);
    filtered.state.setFilter(filtered.tab, {
      ...at('A1:C4'),
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['a2', 'a3'] }],
    });
    await filtered.run('sheet.hideRows', 'A1:A3');
    expect(filtered.rows()).toBe('');
  });

  it('leave the rows a filter hides alone', async () => {
    const sheet = open(6, 3);
    sheet.state.setFilter(sheet.tab, {
      ...at('A1:C6'),
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['a2', 'a4', 'a6'] }],
    });
    await sheet.run('sheet.hideRows', 'A2:A5');
    expect(sheet.rows()).toBe('2 4');
    expect([...unseenRows(sheet.state, sheet.tab)!].sort()).toEqual([1, 2, 3, 4]);
    sheet.state.setFilter(sheet.tab, null);
    expect([...unseenRows(sheet.state, sheet.tab)!].sort()).toEqual([1, 3]);
  });

  it('find what is missing next to a row as the sheet is sorted', () => {
    const sheet = open(6, 2, { rows: '2 5' });
    sheet.state.setSort(sheet.tab, {
      ...at('A1:B6'),
      headerRow: false,
      keys: [{ col: 0, ascending: false }],
    });
    // Drawn from 6 to 1, so 5 is missing after 6 and 2 before 1.
    const beside = (row: number, step: 1 | -1): string =>
      texts(hiddenBeside(sheet.state, sheet.tab, 'row', row - 1, step).lines);
    expect([beside(6, 1), beside(4, -1), beside(3, 1), beside(1, -1), beside(1, 1)]).toEqual([
      '5',
      '5',
      '2',
      '2',
      '',
    ]);
  });
});

describe('what other changes do to hidden rows and columns', () => {
  it('move them with the rows and columns around them', async () => {
    const sheet = open(8, 5, { rows: '4-5', cols: '3' });
    const { state, tab } = sheet;
    state.insertRows(tab, 1, 2);
    expect(sheet.rows()).toBe('6-7');
    state.undo(tab);
    expect(sheet.rows()).toBe('4-5');
    state.deleteRows(tab, 3, 1);
    expect(sheet.rows()).toBe('4');
    state.undo(tab);
    expect(sheet.rows()).toBe('4-5');
    state.insertCols(tab, 0, 1);
    expect(sheet.cols()).toBe('4');
    state.undo(tab);
    state.deleteCols(tab, 2, 1);
    expect(sheet.cols()).toBe('');
    state.undo(tab);
    expect(sheet.cols()).toBe('3');
  });

  it('say how many hidden rows a deletion takes with it', async () => {
    const sheet = open(8, 3, { rows: '3-4' });
    await sheet.run('sheet.deleteRows', 'A2:A5');
    expect(sheet.confirm.mock.calls.flat().join('\n')).toContain(t('dialog.delete.hidden.row', { n: 2 }));
    expect([sheet.doc.rowCount, sheet.rows()]).toEqual([4, '']);
  });

  it('copy, paste and clear reach the hidden cells', async () => {
    const sheet = open(4, 3, { rows: '2', cols: '2' });
    sheet.select('A1:C3');
    const clip = new ClipboardController(sheet.state, sheet.commands, () => undefined, document);
    expect(clip.copyText()).toBe('a1\tb1\tc1\na2\tb2\tc2\na3\tb3\tc3');
    sheet.select('A1:A1');
    await clip.pasteText('x\ty\nz\tw');
    expect(sheet.doc.getValue(1, 1)).toBe('w');
    sheet.select('A1:C3');
    sheet.commands.clearRange(sheet.tab);
    expect(sheet.doc.getValue(1, 1)).toBe('');
  });
});

describe('hiding worksheets', () => {
  function book() {
    const sheet = open(3, 2);
    const { state, tab, doc } = sheet;
    state.addSheet(tab, 'Two');
    state.addSheet(tab, 'Three');
    state.setActiveSheet(tab, doc.sheets[1].id);
    return { ...sheet, shown: () => doc.shownSheets.map(({ name }) => name).join(' ') };
  }

  it('leaves the sheet out and shows the next one; undo brings it back', async () => {
    const { state, tab, doc, run, shown, notify } = book();
    const [first] = doc.sheets.map(({ name }) => name);
    await run('worksheet.hide');
    expect([shown(), doc.activeSheet.name]).toEqual([`${first} Three`, 'Three']);
    expect(notify).toHaveBeenLastCalledWith(t('notify.sheetHidden', { name: 'Two' }), 'info', tab);
    await run('worksheet.hide');
    expect([shown(), doc.activeSheet.name]).toEqual([first, first]);
    state.undo(tab);
    state.undo(tab);
    expect([shown(), doc.activeSheet.name]).toEqual([`${first} Two Three`, 'Two']);
  });

  it('keeps one sheet to show, and says why the last one cannot be hidden', async () => {
    const { doc, commands, run, shown } = book();
    await run('worksheet.hide');
    await run('worksheet.hide');
    expect(commands.isEnabled('worksheet.hide')).toBe(false);
    expect(commands.disabledReason('worksheet.hide')).toBe(t('menu.sheet.hideSheetTooltip'));
    await run('worksheet.hide');
    expect(shown()).toBe(doc.sheets[0].name);
  });

  it('asks which ones to show again, and opens the first of them', async () => {
    const { doc, commands, run, shown, chooseHiddenSheets } = book();
    expect(commands.isEnabled('worksheet.showHidden')).toBe(false);
    await run('worksheet.hide');
    await run('worksheet.hide');
    await run('worksheet.showHidden');
    expect(chooseHiddenSheets).toHaveBeenCalledWith(
      [
        { id: doc.sheets[1].id, name: 'Two' },
        { id: doc.sheets[2].id, name: 'Three' },
      ],
      null,
    );
    expect([shown(), doc.activeSheet.name]).toEqual([`${doc.sheets[0].name} Two Three`, 'Two']);
  });

  it('goes past hidden sheets when moving from sheet to sheet', async () => {
    const { state, tab, doc, run } = book();
    await run('worksheet.hide');
    state.setActiveSheet(tab, doc.sheets[0].id);
    await run('worksheet.next');
    expect(doc.activeSheet.name).toBe('Three');
    await run('worksheet.prev');
    expect(doc.activeSheet.name).toBe(doc.sheets[0].name);
  });

  it('does not let the last shown sheet be deleted', async () => {
    const { doc, run, commands } = book();
    await run('worksheet.hide');
    await run('worksheet.hide');
    if (commands.isEnabled('worksheet.delete')) await run('worksheet.delete');
    expect(doc.sheets).toHaveLength(3);
  });

  it('still calculates with a hidden sheet', async () => {
    const { state, tab, doc, run } = book();
    doc.setCell(0, 0, '5');
    await run('worksheet.hide');
    state.setActiveSheet(tab, doc.sheets[0].id);
    doc.setCell(0, 0, '=Two!A1*2');
    expect(doc.getDisplayValue(0, 0)).toBe('10');
  });
});
