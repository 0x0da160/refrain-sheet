// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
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
