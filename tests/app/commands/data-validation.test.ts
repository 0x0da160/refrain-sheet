// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data validation through the commands: applying and clearing a rule from the
 * panel, on a CSV document too, refusing values that break one, following
 * structural edits, and undo. The rules themselves are tested in
 * `tests/core/workbook/validation/`.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import {
  Commands,
  type DataValidationDialogInput,
  type DataValidationDialogResult,
} from '../../../src/app/commands';
import {
  type CellValidation,
  MAX_VALIDATION_RULES,
  type ValidationRule,
} from '../../../src/core/workbook/validation/rule';
import { RsfDocument } from '../../../src/core/rsf/document';
import { doc as csvDoc } from '../../support/helpers';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

const UP_TO_TEN: ValidationRule = { kind: 'number', operator: 'between', value1: '0', value2: '10' };

/** What the panel resolves to for a rule on the selected range. */
const apply = (rule: ValidationRule): DataValidationDialogResult => ({
  action: 'apply',
  settings: { rule },
  scope: 'range',
});

describe('data validation command flow', () => {
  it('applies via the dialog route to the selected range and reports it', async () => {
    const rule: ValidationRule = { kind: 'list', values: ['Red', 'Green', 'Blue'] };
    const ui = editingUi({ chooseDataValidation: vi.fn(async () => apply(rule)) });
    const { state, commands, tab, doc } = openRsfSheet(
      [
        ['', ''],
        ['', ''],
      ],
      ui,
    );
    state.setSelection(tab, { row: 0, col: 0 }, { row: 1, col: 0 });
    const ok = await commands.validationDialog(tab);
    expect(ok).toBe(true);
    expect(ui.chooseDataValidation).toHaveBeenCalled();
    expect(doc.validations).toHaveLength(1);
    expect(ui.notify).toHaveBeenCalled();
    expect(commands.validationAt(tab, 0, 0)?.rule).toEqual(rule);
    expect(commands.validationAt(tab, 1, 1)).toBeNull(); // outside the applied range
  });

  it('CSV documents offer the explicit RSF conversion, then continue into the dialog', async () => {
    const ui = editingUi({ confirmConvert: vi.fn(async () => true) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('t.csv', csvDoc('a,b\n1,2\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.validationDialog(tab);
    expect(ui.confirmConvert).toHaveBeenCalledWith('validation', 't.csv');
    expect(ui.chooseDataValidation).toHaveBeenCalled();
    expect(tab.doc.kind).toBe('rsf');
  });

  it('declining the CSV -> RSF conversion offer leaves the document unchanged', async () => {
    const ui = editingUi({ confirmConvert: vi.fn(async () => false) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('t.csv', csvDoc('a,b\n1,2\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const result = await commands.validationDialog(tab);
    expect(result).toBe(false);
    expect(ui.confirmConvert).toHaveBeenCalledWith('validation', 't.csv');
    expect(ui.chooseDataValidation).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
  });

  it('clearing removes exactly the rule covering the exact range and notifies', async () => {
    const { state, tab, doc } = openRsfSheet([
      ['', ''],
      ['', ''],
    ]);
    const rule: CellValidation = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: UP_TO_TEN,
    };
    expect(state.setValidation(tab, rule)).toBe(true);
    expect(doc.validations).toHaveLength(1);
    const cleared: DataValidationDialogResult = { action: 'clear', scope: 'range' };
    const ui = editingUi({ chooseDataValidation: vi.fn(async () => cleared) });
    const commands = new Commands(state, ui, document);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const ok = await commands.validationDialog(tab);
    expect(ok).toBe(true);
    expect(doc.validations).toHaveLength(0);
    expect(ui.notify).toHaveBeenCalled();
  });

  it('refuses an out-of-bounds or otherwise invalid rule with a localized message, applying nothing', async () => {
    const badRule = apply({ kind: 'list', values: [] });
    const ui = editingUi({ chooseDataValidation: vi.fn(async () => badRule) });
    const { state, tab, doc } = openRsfSheet([['']], ui);
    const commands = new Commands(state, ui, document);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const ok = await commands.validationDialog(tab);
    expect(ok).toBe(false);
    expect(ui.showMessage).toHaveBeenCalled();
    expect(doc.validations).toHaveLength(0);
  });

  it('refuses to add a rule beyond MAX_VALIDATION_RULES for a new range, but still allows replacing an existing one', async () => {
    const { state, tab, doc } = openRsfSheet(Array.from({ length: MAX_VALIDATION_RULES + 1 }, () => ['']));
    for (let i = 0; i < MAX_VALIDATION_RULES; i++) {
      expect(
        state.setValidation(tab, {
          top: i,
          left: 0,
          bottom: i,
          right: 0,
          rule: { kind: 'list', values: ['x'] },
        }),
      ).toBe(true);
    }
    expect(doc.validations).toHaveLength(MAX_VALIDATION_RULES);

    const newRule = apply({ kind: 'list', values: ['y'] });
    const ui = editingUi({
      chooseDataValidation: vi.fn(async () => newRule),
    });
    const commands = new Commands(state, ui, document);
    // A brand-new range beyond the cap is refused.
    state.setSelection(tab, { row: MAX_VALIDATION_RULES, col: 0 }, null);
    expect(await commands.validationDialog(tab)).toBe(false);
    expect(ui.showMessage).toHaveBeenCalled();
    expect(doc.validations).toHaveLength(MAX_VALIDATION_RULES);

    // Replacing the rule on an already-covered exact range is still allowed.
    state.setSelection(tab, { row: 0, col: 0 }, null);
    expect(await commands.validationDialog(tab)).toBe(true);
    expect(doc.validations).toHaveLength(MAX_VALIDATION_RULES);
  });

  it('refuses a single-cell edit that violates the rule covering it, announcing why', () => {
    const { state, tab, doc } = openRsfSheet([['']]);
    const announced: string[] = [];
    state.announce = (message) => announced.push(message);
    const rule: CellValidation = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: { kind: 'list', values: ['ok'] },
    };
    expect(state.setValidation(tab, rule)).toBe(true);
    expect(state.editCell(tab, 0, 0, 'bad')).toBe(false);
    expect(announced.length).toBeGreaterThan(0);
    expect(doc.getValue(0, 0)).toBe('');
    expect(state.editCell(tab, 0, 0, 'ok')).toBe(true);
    expect(doc.getValue(0, 0)).toBe('ok');
    expect(state.editCell(tab, 0, 0, '')).toBe(true); // clearing is always allowed
  });

  it('refuses a bulk edit that touches any cell violating its rule, all-or-nothing', () => {
    const { state, tab, doc } = openRsfSheet([[''], ['']]);
    const rule: CellValidation = {
      top: 0,
      left: 0,
      bottom: 1,
      right: 0,
      rule: UP_TO_TEN,
    };
    expect(state.setValidation(tab, rule)).toBe(true);
    const applied = state.bulkEdit(
      tab,
      [
        { row: 0, col: 0, before: '', after: '5' },
        { row: 1, col: 0, before: '', after: '999' }, // violates the rule
      ],
      'history.paste',
    );
    expect(applied).toBe(false);
    expect(doc.getValue(0, 0)).toBe('');
    expect(doc.getValue(1, 0)).toBe('');
  });

  it('follows row and column inserts and deletes, and undo restores a removed rule', () => {
    const { state, tab, doc } = openRsfSheet([[''], [''], [''], ['']]);
    const rule: CellValidation = {
      top: 1,
      left: 0,
      bottom: 2,
      right: 0,
      rule: { kind: 'list', values: ['x'] },
    };
    expect(state.setValidation(tab, rule)).toBe(true);
    expect(state.insertRows(tab, 0, 1)).toBe(true); // above: moves
    expect(doc.validations[0]).toMatchObject({ top: 2, bottom: 3 });
    expect(state.insertRows(tab, 3, 2)).toBe(true); // inside: grows
    expect(doc.validations[0]).toMatchObject({ top: 2, bottom: 5 });
    expect(state.insertCols(tab, 0, 1)).toBe(true);
    expect(doc.validations[0]).toMatchObject({ left: 1, right: 1 });
    expect(state.deleteRows(tab, 2, 4)).toBe(true); // every row of the rule
    expect(doc.validations).toHaveLength(0);
    state.undo(tab);
    expect(doc.validations[0]).toMatchObject({ top: 2, bottom: 5, left: 1, right: 1 });
    state.redo(tab);
    expect(doc.validations).toHaveLength(0);
  });

  it('saves the rules with the file', () => {
    const { state, tab, doc } = openRsfSheet([[''], ['']]);
    const rule: CellValidation = {
      top: 0,
      left: 0,
      bottom: 1,
      right: 0,
      rule: { kind: 'list', values: ['x'] },
    };
    expect(state.setValidation(tab, rule)).toBe(true);
    const reopened = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(reopened.ok && reopened.doc.validations).toEqual([rule]);
  });

  it('moves a rule with the rows it is on', () => {
    const { state, tab, doc } = openRsfSheet([['a'], ['b'], ['c'], ['d']]);
    const rule: CellValidation = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: { kind: 'number', operator: 'greaterThanOrEqual', value1: '1' },
    };
    expect(state.setValidation(tab, rule)).toBe(true);
    expect(state.moveAxis(tab, 'row', 0, 1, 3)).toBe(true);
    expect(doc.validations[0]).toMatchObject({ top: 2, bottom: 2 });
    state.undo(tab);
    expect(doc.validations[0]).toMatchObject({ top: 0, bottom: 0 });
  });

  it('is saved with the file: undoable, and marks the document changed', () => {
    const { state, tab, doc } = openRsfSheet([['']]);
    expect(doc.isDirty).toBe(false);
    const rule: CellValidation = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: { kind: 'list', values: ['x'] },
    };
    expect(state.setValidation(tab, rule)).toBe(true);
    expect(doc.isDirty).toBe(true);
    expect(tab.history.canUndo).toBe(true);
    state.undo(tab);
    expect(doc.validations).toHaveLength(0);
    state.redo(tab);
    expect(doc.validations).toHaveLength(1);
    expect(state.clearValidation(tab, [rule])).toBe(true);
    expect(doc.validations).toHaveLength(0);
    state.undo(tab);
    expect(doc.validations).toEqual([rule]);
  });

  it('several rules can be active at once, each covering its own range', () => {
    const { state, tab, doc } = openRsfSheet([[''], ['']]);
    expect(
      state.setValidation(tab, {
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        rule: { kind: 'list', values: ['a'] },
      }),
    ).toBe(true);
    expect(
      state.setValidation(tab, {
        top: 1,
        left: 0,
        bottom: 1,
        right: 0,
        rule: { kind: 'number', operator: 'lessThanOrEqual', value1: '5' },
      }),
    ).toBe(true);
    expect(doc.validations).toHaveLength(2);
    expect(state.editCell(tab, 0, 0, 'a')).toBe(true);
    expect(state.editCell(tab, 1, 0, '3')).toBe(true);
  });
});

describe('column schema through the dialog', () => {
  it('applies a required whole-number rule to entire columns below the header, covering rows added later', async () => {
    const whole: ValidationRule = { kind: 'integer', operator: 'greaterThanOrEqual', value1: '0' };
    const result: DataValidationDialogResult = {
      action: 'apply',
      settings: { rule: whole, required: true },
      scope: { headerRow: true },
    };
    const ui = editingUi({ chooseDataValidation: vi.fn(async () => result) });
    const { state, commands, tab, doc } = openRsfSheet([['Qty'], ['1'], ['2']], ui);
    state.setSelection(tab, { row: 1, col: 0 }, { row: 1, col: 0 });
    expect(await commands.validationDialog(tab)).toBe(true);
    const input = vi.mocked(ui.chooseDataValidation).mock.calls[0][0];
    expect(input.columns).toEqual({ label: 'A:A', checked: false, headerRow: true });
    expect(doc.validations).toEqual([
      { top: 1, left: 0, bottom: 2, right: 0, rule: whole, required: true, toEnd: true },
    ]);
    expect(state.insertRows(tab, 3, 1)).toBe(true); // a row added at the end
    expect(state.editCell(tab, 3, 0, '1.5')).toBe(false);
    expect(state.editCell(tab, 3, 0, '4')).toBe(true);
    expect(state.editCell(tab, 0, 0, 'Quantity')).toBe(true); // the header row stays free
    expect(state.editCell(tab, 1, 0, '')).toBe(false); // required
  });

  it('reopens a column rule from any cell in its columns, and applying again replaces it', async () => {
    const first: DataValidationDialogResult = {
      action: 'apply',
      settings: { rule: { kind: 'list', values: ['a'] } },
      scope: { headerRow: false },
    };
    const second: DataValidationDialogResult = {
      action: 'apply',
      settings: { rule: { kind: 'textLength', operator: 'lessThanOrEqual', value1: '2' } },
      scope: { headerRow: true },
    };
    const choose = vi
      .fn(async (_input: DataValidationDialogInput) => first)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const ui = editingUi({ chooseDataValidation: choose });
    const { state, commands, tab, doc } = openRsfSheet([['a'], ['a'], ['a']], ui);
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 0 });
    await commands.validationDialog(tab);
    state.setSelection(tab, { row: 2, col: 0 }, { row: 2, col: 0 });
    await commands.validationDialog(tab);
    const reopened = choose.mock.calls[1][0];
    expect(reopened.existing).toEqual({ rule: { kind: 'list', values: ['a'] } });
    expect(reopened.columns).toEqual({ label: 'A:A', checked: true, headerRow: false });
    expect(doc.validations).toHaveLength(1);
    expect(doc.validations[0]).toMatchObject({
      top: 1,
      rule: { kind: 'textLength', value1: '2' },
      toEnd: true,
    });
  });

  it('names the reason when a value is refused', () => {
    const { state, tab } = openRsfSheet([['']]);
    const announced: string[] = [];
    state.announce = (message) => announced.push(message);
    state.setValidation(tab, {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: { kind: 'date', operator: 'greaterThanOrEqual', value1: '2026-01-01' },
    });
    expect(state.editCell(tab, 0, 0, '2025-12-31')).toBe(false);
    expect(announced[announced.length - 1]).toContain('it is before the allowed range');
  });
});

describe('the panel over cells that share a rule with others', () => {
  const LISTED: ValidationRule = { kind: 'list', values: ['a', 'b'] };
  const cells = (top: number, bottom: number): CellValidation => ({
    ...{ top, left: 0, bottom, right: 0 },
    rule: LISTED,
  });

  /** Ten rows with a rule for the first eight; the panel answers with `result`. */
  function open(result: DataValidationDialogResult) {
    const ui = editingUi({
      chooseDataValidation: vi.fn(async (_input: DataValidationDialogInput) => result),
    });
    const book = openRsfSheet(
      Array.from({ length: 10 }, () => ['', '']),
      ui,
    );
    book.state.setValidation(book.tab, cells(0, 7));
    const ask = async (top: number, bottom: number): Promise<DataValidationDialogInput> => {
      book.state.setSelection(book.tab, { row: top, col: 0 }, { row: bottom, col: 0 });
      await book.commands.validationDialog(book.tab);
      return vi.mocked(ui.chooseDataValidation).mock.lastCall![0];
    };
    return { ...book, ask };
  }

  it('starts with the rule of the active cell and offers all of its cells', async () => {
    const { ask, doc } = open({ action: 'apply', settings: { rule: UP_TO_TEN }, scope: 'range' });
    const input = await ask(2, 3);
    expect(input).toMatchObject({
      rangeLabel: 'A3:A4',
      firstCell: 'A3',
      existing: { rule: LISTED },
      all: { label: 'A1:A8', checked: true },
    });
    // The new rule alone counts for the selected cells; the others keep theirs.
    expect(doc.validations.map(({ areas, rule }) => [areas?.length ?? 1, rule.kind])).toEqual([
      [2, 'list'],
      [1, 'number'],
    ]);
  });

  it('does not offer them for cells that only begin in the rule', async () => {
    const { ask } = open({ action: 'apply', settings: { rule: UP_TO_TEN }, scope: 'range' });
    expect((await ask(6, 9)).all).toEqual({ label: 'A1:A8', checked: false });
  });

  it('changes or clears the rule on all of its cells when asked to', async () => {
    const changed = open({ action: 'apply', settings: { rule: UP_TO_TEN }, scope: 'all' });
    await changed.ask(2, 3);
    expect(changed.doc.validations).toEqual([{ ...cells(0, 7), rule: UP_TO_TEN }]);
    const cleared = open({ action: 'clear', scope: 'all' });
    await cleared.ask(2, 3);
    expect(cleared.doc.validations).toEqual([]);
    const part = open({ action: 'clear', scope: 'range' });
    await part.ask(0, 3);
    expect(part.doc.validations).toEqual([cells(4, 7)]);
  });

  it('shows and takes formulas for the first selected cell, whichever the rule begins with', async () => {
    const rule: ValidationRule = { kind: 'formula', formula: '=COUNTIF($A$1:$A$8,A3)=1' };
    const { ask, state, tab, doc } = open({ action: 'apply', settings: { rule }, scope: 'all' });
    state.setValidation(tab, { ...cells(0, 7), rule: { kind: 'formula', formula: '=A1<>B1' } });
    const { existing } = await ask(2, 2);
    expect(existing).toEqual({ rule: { kind: 'formula', formula: '=A3<>B3' } });
    expect(doc.validations).toEqual([
      { ...cells(0, 7), rule: { kind: 'formula', formula: '=COUNTIF($A$1:$A$8,A1)=1' } },
    ]);
  });
});

describe('the values a cell can be given from its list', () => {
  it('are those of the rule, unless it has no list or hides it', () => {
    const { state, commands, tab } = openRsfSheet([
      ['', 'x', ''],
      ['', 'y', ''],
    ]);
    const cell = { top: 0, left: 0, bottom: 0, right: 0 };
    const texts = (): string[] | undefined => commands.validationChoices(tab, 0, 0)?.map(({ text }) => text);
    expect(texts()).toBeUndefined();
    state.setValidation(tab, { ...cell, rule: { kind: 'source', formula: '=B1:B2' } });
    expect(texts()).toEqual(['x', 'y']);
    state.setValidation(tab, { ...cell, rule: { kind: 'source', formula: '=B1:B2' }, hidesList: true });
    expect(texts()).toBeUndefined();
    state.setValidation(tab, { ...cell, rule: UP_TO_TEN });
    expect(texts()).toBeUndefined();
  });
});
