// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Insert > Defined Names…: what the panel shows of the names, and what adding,
 * changing and deleting them does. How formulas read names is tested in
 * `tests/core/formula/names.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/app/i18n';
import type { DefinedNameDraft, DefinedNamesInput } from '../../../src/app/ports/defined-names-port';
import type { GridActionsPort } from '../../../src/app/ports/grid-actions-port';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

const VALUES = [
  ['item', 'price', ''],
  ['a', '10', '=SUM(Prices)'],
  ['b', '20', '=B3*Rate'],
  ['', '', ''],
];

/** A sheet with its panel open, and the names there are. */
async function panel(run: (input: DefinedNamesInput) => Promise<void> = async () => {}) {
  let input!: DefinedNamesInput;
  const ui = editingUi({
    showDefinedNames: vi.fn(async (own: DefinedNamesInput) => {
      input = own;
      await run(own);
    }),
  });
  const book = openRsfSheet(VALUES, ui);
  const { state, tab, commands, doc } = book;
  const select = (row: number, col: number, bottom = row, right = col): void =>
    state.setSelection(tab, { row, col }, { row: bottom, col: right });
  commands.gridActions = {
    goToCell: (row: number, col: number) => select(row, col),
  } as unknown as GridActionsPort;
  select(1, 1, 2);
  await commands.run('insert.names');
  const draft = (name: string, meaning: string, more: Partial<DefinedNameDraft> = {}): DefinedNameDraft => ({
    name,
    meaning,
    sheetId: null,
    comment: '',
    ...more,
  });
  return {
    ...book,
    ui,
    input,
    select,
    draft,
    add: (name: string, meaning: string, more?: Partial<DefinedNameDraft>) =>
      input.save(draft(name, meaning, more), input.from(), null),
    check: (name: string, meaning = '=1', of: string | null = null) =>
      input.check(draft(name, meaning), input.from(), of),
    list: () => doc.names.list.map(({ name, formula }) => `${name} ${formula}`),
    shown: (row = 0, col = 0) =>
      input
        .entries({ sheetId: doc.activeSheetId, row, col }, '', 100)
        .list.map(({ name, meaning }) => `${name} ${meaning}`),
    cell: (row: number, col: number) => doc.getDisplayValue(row, col),
  };
}

describe('the names of a file', () => {
  it('are added for the selected cells, and formulas with them give a result at once', async () => {
    const { input, add, list, cell, state, tab, ui } = await panel();
    expect(input.selected()).toBe('=Sheet1!$B$2:$B$3');
    expect(cell(1, 2)).toBe('#NAME?');
    expect(await add('Prices', input.selected(), { comment: ' per piece ' })).not.toBeNull();
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.nameAdded', { name: 'Prices' }), 'info');
    expect([list(), cell(1, 2)]).toEqual([['Prices =Sheet1!$B$2:$B$3'], '30']);
    expect(input.entries(input.from(), '', 9).list[0]).toMatchObject({ comment: 'per piece', isPlace: true });
    state.undo(tab);
    expect([list(), cell(1, 2)]).toEqual([[], '#NAME?']);
  });

  it.each([
    ['a number', '0.5', '=0.5', '10'],
    ['a calculation', ' = 1 + 1 ', '=1 + 1', '40'],
    ['a part of the whole', '5%', '=5%', '1'],
    ['a cell, on the sheet it is entered on', '$B$2', '=Sheet1!$B$2', '200'],
    ['a text', 'net price', '="net price"', '#VALUE!'],
    ['a text with a quotation mark', '2" pipe', '="2"" pipe"', '#VALUE!'],
    ['a code, which is no calculation', 'A-1', '="A-1"', '#VALUE!'],
  ])('stand for %s', async (_, meaning, formula, result) => {
    const { add, select, list, cell } = await panel();
    select(0, 0);
    await add('Rate', meaning);
    expect([list(), cell(2, 2)]).toEqual([[`Rate ${formula}`], result]);
  });

  it('are shown and entered as they read in the active cell, where they are not fixed to cells', async () => {
    const { input, add, select, list, shown, doc } = await panel();
    select(2, 1);
    expect([input.isRelative('=B2'), input.isRelative('=$B$2'), input.isRelative('0.5')]).toEqual([
      true,
      false,
      false,
    ]);
    // In B3, B2 is the cell above.
    await add('Above', '=B2');
    expect(shown(2, 1)).toEqual(['Above =Sheet1!B2']);
    expect(shown(3, 2)).toEqual(['Above =Sheet1!C3']);
    doc.setCell(3, 1, '=Above+1');
    expect(doc.getDisplayValue(3, 1)).toBe('21');
    // Saved again without a change of it, it stays as it is written.
    const [before] = list();
    const from = { sheetId: doc.activeSheetId, row: 0, col: 0 };
    const own = input.entries(from, '', 1).list[0];
    await input.save({ ...own, name: 'Over' }, from, own.id);
    expect(list()).toEqual([before.replace('Above', 'Over')]);
    expect(doc.getValue(3, 1)).toBe('=Over+1');
  });

  it('can be whole columns and rows, so that new ones count too', async () => {
    const { input, select } = await panel();
    select(0, 1, 3, 1);
    expect(input.selected()).toBe('=Sheet1!$B:$B');
    select(1, 0, 2, 2);
    expect(input.selected()).toBe('=Sheet1!$2:$3');
    select(3, 2);
    expect(input.selected()).toBe('=Sheet1!$C$4');
  });

  it('follow a change of their name in every formula, as one step', async () => {
    const { input, add, draft, doc, state, tab, ui } = await panel();
    const id = await add('Rate', '0.5');
    const next = await input.save(draft('Tax_rate', '0.1'), input.from(), id);
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.nameChanged', { name: 'Tax_rate' }), 'info');
    expect([doc.getValue(2, 2), doc.getDisplayValue(2, 2)]).toEqual(['=B3*Tax_rate', '2']);
    expect(input.entry(next!, input.from())?.name).toBe('Tax_rate');
    state.undo(tab);
    expect([doc.getValue(2, 2), doc.getDisplayValue(2, 2)]).toEqual(['=B3*Rate', '10']);
    // Nothing changed: no step, and no word about it.
    vi.mocked(ui.notify).mockClear();
    const own = input.entry(id!, input.from())!;
    expect(await input.save(own, input.from(), id)).toBe(id);
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('can be of one worksheet, before those of the file', async () => {
    const { input, add, doc, cell } = await panel();
    await add('Rate', '2');
    await add('Rate', '3', { sheetId: doc.activeSheetId });
    expect(cell(2, 2)).toBe('60');
    expect(input.sheets()).toEqual([{ id: doc.activeSheetId, name: 'Sheet1' }]);
    expect(input.entries(input.from(), '', 9).list.map(({ sheetId }) => sheetId)).toEqual([
      null,
      doc.activeSheetId,
    ]);
  });

  it('are deleted with a word about the formulas that used them', async () => {
    const { input, add, list, cell, ui } = await panel();
    const rate = await add('Rate', '0.5');
    const other = await add('Other', '1');
    input.remove(rate!);
    await vi.waitFor(() => expect(list()).toEqual(['Other =1']));
    expect(cell(2, 2)).toBe('#NAME?');
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.nameDeletedInUse', { name: 'Rate', n: 1 }), 'warn');
    input.remove(other!);
    await vi.waitFor(() => expect(list()).toEqual([]));
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.nameDeleted', { name: 'Other' }), 'info');
  });

  it('are found by what they are called and what they stand for, without the hidden ones', async () => {
    const { input, add, doc } = await panel();
    await add('Zeta', '1');
    await add('alpha', '=Sheet1!$B$2');
    doc.setNames([...doc.names.list, { name: 'Secret', formula: '=1', sheetId: null, hidden: true }]);
    const found = (search: string, most = 9) => {
      const { list, count } = input.entries(input.from(), search, most);
      return [list.map(({ name }) => name).join(), count];
    };
    expect(found('')).toEqual(['alpha,Zeta', 2]);
    expect(found('', 1)).toEqual(['alpha', 2]);
    expect(found('ZE')).toEqual(['Zeta', 1]);
    expect(found('$b$2')).toEqual(['alpha', 1]);
  });

  it('say what is wrong with them', async () => {
    const { add, check, doc } = await panel();
    const id = await add('Rate', '0.5');
    expect(check('')).toBe('noName');
    for (const name of ['1st', 'A1', 'R1C1', 'two words', 'TRUE', 'a..b']) {
      expect(check(name), name).toBe('badName');
    }
    expect([check('rate'), check('rate', '=1', id)]).toEqual(['taken', null]);
    expect([check('New', ' '), check('New', '=SUM(')]).toEqual(['noMeaning', 'badMeaning']);
    expect(check('売上')).toBeNull();
    doc.activeSheet.tables = [{ top: 0, left: 0, bottom: 2, right: 1, name: 'Stock' } as never];
    expect(check('STOCK')).toBe('tableName');
  });

  it('select their cells', async () => {
    const { input, add, select, state, tab } = await panel();
    const id = await add('Prices', '=$B$2:$B$3');
    select(0, 0);
    input.show(id!);
    expect(state.selectedRange(tab)).toEqual({ top: 1, left: 1, bottom: 2, right: 1 });
  });

  it('tell the panel when they change, and not when cells do', async () => {
    const { input, add, state, tab } = await panel();
    const listener = vi.fn();
    const stop = input.onChange(listener);
    state.editCell(tab, 0, 0, 'other');
    expect(listener).not.toHaveBeenCalled();
    await add('Rate', '1');
    expect(listener).toHaveBeenCalledTimes(1);
    state.undo(tab);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    state.redo(tab);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('are changed only in the file that is shown', async () => {
    const { add, state, list } = await panel();
    state.addTab('other.rsf', openRsfSheet([['']]).doc, null);
    expect(await add('Rate', '1')).toBeNull();
    expect(list()).toEqual([]);
  });
});
