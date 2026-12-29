// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
import { addName, changeName, deleteName, nameChoices } from '../../../src/app/state/names';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { WorkbookName } from '../../../src/core/workbook/names';
import type { Tab } from '../../../src/app/state/types';

const name = (own: string, formula: string, sheetId: string | null = null): WorkbookName => ({
  name: own,
  formula,
  sheetId,
});

describe('defined names when the cells they stand for move', () => {
  let state: AppState;
  let tab: Tab;
  let doc: RsfDocument;
  const formulas = (): Record<string, string> =>
    Object.fromEntries(doc.names.list.map((one) => [one.name, one.formula]));

  beforeEach(() => {
    state = new AppState();
    doc = RsfDocument.fromValues(
      'Book.rsf',
      ',',
      [
        ['1', '=SUM(Amounts)', ''],
        ['2', '=Above', ''],
        ['3', '=Above', ''],
        ['', '', ''],
      ],
      3,
      'Data',
    );
    doc.insertSheetAt(1, doc.createWorksheetFromValues("Bob's", [['5', '=SUM(Amounts)']], 2));
    doc.setNames([
      name('Amounts', '=Data!$A$1:$A$3'),
      name('Above', '=Data!A1048576'),
      name('RowOf', '=Data!$A2'),
      name('Other', "='Bob''s'!$A$1"),
      name('Plain', '=$A$1'),
      name('Rate', '=0.5'),
    ]);
    tab = state.addTab('Book.rsf', doc, null);
  });

  it('follow inserted and deleted rows and columns, and undo puts them back', () => {
    const before = formulas();
    expect(state.insertRows(tab, 1, 2)).toBe(true);
    expect(formulas()).toEqual({ ...before, Amounts: '=Data!$A$1:$A$5' });
    expect(doc.getDisplayValue(0, 1)).toBe('6');
    state.undo(tab);
    expect(formulas()).toEqual(before);
    state.redo(tab);
    expect(formulas().Amounts).toBe('=Data!$A$1:$A$5');
    state.undo(tab);

    state.insertCols(tab, 0, 1);
    // The column of `RowOf` is fixed, its row is as far away as before.
    expect(formulas()).toEqual({ ...before, Amounts: '=Data!$B$1:$B$3', RowOf: '=Data!$B2' });
    expect(doc.getDisplayValue(0, 2)).toBe('6');
    state.undo(tab);

    state.deleteRows(tab, 0, 3);
    expect(formulas().Amounts).toBe('=#REF!');
    expect(doc.evaluateInSheet(doc.sheets[1], 0, 1)).toMatchObject({ code: '#REF!' });
    state.undo(tab);
    expect(formulas()).toEqual(before);
    expect(doc.getDisplayValue(0, 1)).toBe('6');
  });

  it('go by the names of worksheets, and end with one that is deleted', () => {
    const [data, other] = doc.sheets.map(({ id }) => id);
    state.renameSheet(tab, data, 'New data');
    expect(formulas().Amounts).toBe("='New data'!$A$1:$A$3");
    expect(formulas().Above).toBe("='New data'!A1048576");
    expect(doc.getDisplayValue(0, 1)).toBe('6');
    state.undo(tab);
    expect(formulas().Amounts).toBe('=Data!$A$1:$A$3');

    doc.setNames([...doc.names.list, name('Own', '=Data!$A$2', other)]);
    state.deleteSheet(tab, other);
    expect(formulas()).toEqual({
      Amounts: '=Data!$A$1:$A$3',
      Above: '=Data!A1048576',
      RowOf: '=Data!$A2',
      Other: '=#REF!',
      Plain: '=$A$1',
      Rate: '=0.5',
    });
    state.undo(tab);
    expect(formulas()).toMatchObject({ Other: "='Bob''s'!$A$1", Own: '=Data!$A$2' });
  });

  it('come along with a copied worksheet when they are its own', () => {
    const [data] = doc.sheets.map(({ id }) => id);
    doc.setNames([...doc.names.list, name('Amounts', '=Data!$A$1:$A$2', data)]);
    expect(doc.getDisplayValue(0, 1)).toBe('3');
    const copy = state.duplicateSheet(tab, data, 'Copy');
    expect(copy).not.toBeNull();
    expect(doc.names.list.filter(({ sheetId }) => sheetId === copy?.id)).toEqual([
      name('Amounts', '=Copy!$A$1:$A$2', copy?.id),
    ]);
    state.undo(tab);
    expect(doc.names.list.filter(({ sheetId }) => sheetId === copy?.id)).toEqual([]);
  });

  it('follow moved rows', () => {
    const before = formulas();
    expect(state.moveAxis(tab, 'row', 0, 1, 4)).toBe(true);
    // The first row went to the end: the range ends with the cells it had, as those of formulas do.
    expect(formulas().Amounts).not.toBe(before.Amounts);
    state.undo(tab);
    expect(formulas()).toEqual(before);
  });
});

describe('defined names the user changes', () => {
  let state: AppState;
  let tab: Tab;
  let doc: RsfDocument;
  const input = (sheet: number, row: number, col: number): string => doc.sheets[sheet].getValue(row, col);
  const shown = (row: number, col: number): string => doc.getDisplayValue(row, col);
  const named = (own: string, sheet: number | null = null): WorkbookName =>
    doc.names.list.find(
      (one) => one.name === own && one.sheetId === (sheet === null ? null : doc.sheets[sheet].id),
    )!;

  beforeEach(() => {
    state = new AppState();
    doc = RsfDocument.fromValues(
      'Book.rsf',
      ',',
      [
        [
          '1',
          '=SUM(amounts)+LET(Amounts,5,Amounts)',
          "=Other!Amounts+Twice(2)+COUNT(Data!Amounts,'Other'!Amounts)",
        ],
        ['2', '="Amounts"', '=SUM(MAP(A1:A2,Twice))'],
      ],
      3,
      'Data',
    );
    doc.insertSheetAt(1, doc.createWorksheetFromValues('Other', [['5', '=Amounts+Data!Amounts']], 2));
    doc.setNames([
      name('Amounts', '=Data!$A$1:$A$2'),
      name('Amounts', '=Other!$A$1', doc.sheets[1].id),
      name('Twice', '=LAMBDA(x,x*2)'),
      name('Largest', '=MAX(Amounts)'),
      name('OwnLargest', '=MAX(Amounts)', doc.sheets[1].id),
    ]);
    tab = state.addTab('Book.rsf', doc, null);
  });

  it('are added and deleted, one undo step each', () => {
    state.editCell(tab, 1, 1, '=Rate*2');
    expect(shown(1, 1)).toBe('#NAME?');
    expect(addName(state, tab, doc, name('Rate', '=0.5'))).toBe(true);
    expect(shown(1, 1)).toBe('1');
    expect(deleteName(state, tab, doc, named('Rate'))).toBe(true);
    expect(shown(1, 1)).toBe('#NAME?');
    state.undo(tab);
    expect(shown(1, 1)).toBe('1');
    state.undo(tab);
    expect(shown(1, 1)).toBe('#NAME?');
    expect(named('Rate')).toBeUndefined();
  });

  it('are called something else wherever a formula means them, and nowhere else', () => {
    const before = doc.names.list;
    changeName(state, tab, doc, named('Amounts'), { ...named('Amounts'), name: 'Totals' });
    expect(input(0, 0, 1)).toBe('=SUM(Totals)+LET(Amounts,5,Amounts)');
    expect(input(0, 0, 2)).toBe("=Other!Amounts+Twice(2)+COUNT(Data!Totals,'Other'!Amounts)");
    expect(input(0, 1, 1)).toBe('="Amounts"');
    expect(input(1, 0, 1)).toBe('=Amounts+Data!Totals');
    expect(named('Largest').formula).toBe('=MAX(Totals)');
    expect(named('OwnLargest', 1).formula).toBe('=MAX(Amounts)');
    expect(shown(0, 1)).toBe('8');

    changeName(state, tab, doc, named('Twice'), {
      ...named('Twice'),
      name: 'Double',
      formula: '=LAMBDA(x,x*3)',
    });
    expect(input(0, 0, 2)).toContain('+Double(2)+');
    expect(input(0, 1, 2)).toBe('=SUM(MAP(A1:A2,Double))');
    expect(shown(1, 2)).toBe('9');
    state.undo(tab);
    state.undo(tab);
    expect(doc.names.list).toEqual(before);
    expect(input(0, 0, 1)).toBe('=SUM(amounts)+LET(Amounts,5,Amounts)');
  });

  it('are what formulas typed into new columns go by', () => {
    state.insertCols(tab, 3, 1);
    state.editCell(tab, 0, 3, '=Largest+1');
    expect(shown(0, 3)).toBe('3');
  });
});

describe('the names that complete a word', () => {
  it('are those that count on the worksheet, as they read in the cell', () => {
    const doc = RsfDocument.fromValues('Book.rsf', ',', [['1']], 1, 'Data');
    const id = doc.activeSheetId;
    doc.setNames([
      name('Sales_total', '=Data!$A$1'),
      name('sales', '=Data!A1'),
      name('Sales', '=2', id),
      { ...name('SalesHidden', '=1'), hidden: true },
      name('Rate', '=0.5'),
    ]);
    expect(nameChoices(doc, 'SA', 2, 1)).toEqual({
      isName: false,
      names: [
        { name: 'Sales', meaning: '=2' },
        { name: 'Sales_total', meaning: '=Data!$A$1' },
      ],
    });
    expect(nameChoices(doc, 'sales', 0, 0).isName).toBe(true);
    expect(nameChoices(doc, '', 0, 0).names).toEqual([]);
    const other = doc.createWorksheetFromValues('Other', [['5']], 1);
    doc.insertSheetAt(1, other);
    doc.setActiveSheetId(other.id);
    expect(nameChoices(doc, 'sales', 2, 1).names[0]).toEqual({ name: 'sales', meaning: '=Data!B3' });
  });
});
