// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Conditional formatting through the commands: dialog apply/clear, CSV-mode
 * restriction, the rule cap, and saving: undoable, marking the file changed,
 * saved with it, and following row and column edits. Mirrors
 * `data-validation.test.ts`. Which cells a rule matches is tested in
 * `tests/core/workbook/conditional/`.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import {
  Commands,
  type ConditionalFormatDialogInput,
  type ConditionalFormatDialogResult,
} from '../../../src/app/commands';
import {
  type CellConditionalFormat,
  MAX_CONDITIONAL_FORMAT_RULES,
} from '../../../src/core/workbook/conditional/rule';
import { RsfDocument } from '../../../src/core/rsf/document';
import { doc as csvDoc } from '../../support/helpers';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

describe('conditional format command flow', () => {
  it('applies via the dialog route to the selected range, reports it, and colors matching cells', async () => {
    const applied: ConditionalFormatDialogResult = {
      action: 'apply',
      rule: {
        kind: 'compare',
        numbersOnly: true,
        operator: 'greaterThan',
        value1: '10',
        style: { backgroundColor: '#ff0000' },
      },
    };
    const ui = editingUi({ chooseConditionalFormat: vi.fn(async () => applied) });
    const { state, commands, tab, doc } = openRsfSheet(
      [
        ['5', '20'],
        ['', ''],
      ],
      ui,
    );
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 1 });
    const ok = await commands.conditionalFormatDialog(tab);
    expect(ok).toBe(true);
    expect(ui.chooseConditionalFormat).toHaveBeenCalled();
    expect(doc.conditionalFormats).toHaveLength(1);
    expect(ui.notify).toHaveBeenCalled();
    expect(doc.getConditionalLook(0, 0)?.style).toBeUndefined(); // 5 does not satisfy > 10
    expect(doc.getConditionalLook(0, 1)?.style).toEqual({ backgroundColor: '#ff0000' }); // 20 does
    expect(doc.getConditionalLook(1, 0)?.style).toBeUndefined(); // outside the applied range
  });

  it('CSV documents offer the explicit RSF conversion, then continue into the dialog', async () => {
    const ui = editingUi({ confirmConvert: vi.fn(async () => true) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('t.csv', csvDoc('a,b\n1,2\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.conditionalFormatDialog(tab);
    expect(ui.confirmConvert).toHaveBeenCalledWith('conditionalFormat', 't.csv');
    expect(ui.chooseConditionalFormat).toHaveBeenCalled();
    expect(tab.doc.kind).toBe('rsf');
  });

  it('declining the CSV -> RSF conversion offer leaves the document unchanged', async () => {
    const ui = editingUi({ confirmConvert: vi.fn(async () => false) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('t.csv', csvDoc('a,b\n1,2\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const result = await commands.conditionalFormatDialog(tab);
    expect(result).toBe(false);
    expect(ui.confirmConvert).toHaveBeenCalledWith('conditionalFormat', 't.csv');
    expect(ui.chooseConditionalFormat).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
  });

  it('clearing removes exactly the rule covering the exact range and notifies', async () => {
    const { state, tab, doc } = openRsfSheet([['1', '2']]);
    const format: CellConditionalFormat = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ff0000' } },
    };
    expect(state.setConditionalFormat(tab, format)).toBe(true);
    expect(doc.conditionalFormats).toHaveLength(1);
    const cleared: ConditionalFormatDialogResult = { action: 'clear' };
    const ui = editingUi({ chooseConditionalFormat: vi.fn(async () => cleared) });
    const commands = new Commands(state, ui, document);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const ok = await commands.conditionalFormatDialog(tab);
    expect(ok).toBe(true);
    expect(doc.conditionalFormats).toHaveLength(0);
    expect(ui.notify).toHaveBeenCalled();
  });

  it('refuses an out-of-bounds or otherwise invalid rule with a localized message, applying nothing', async () => {
    const badRule: ConditionalFormatDialogResult = {
      action: 'apply',
      rule: { kind: 'repeat', which: 'duplicate', style: {} }, // neither color set: invalid
    };
    const ui = editingUi({ chooseConditionalFormat: vi.fn(async () => badRule) });
    const { state, tab, doc } = openRsfSheet([['']], ui);
    const commands = new Commands(state, ui, document);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const ok = await commands.conditionalFormatDialog(tab);
    expect(ok).toBe(false);
    expect(ui.showMessage).toHaveBeenCalled();
    expect(doc.conditionalFormats).toHaveLength(0);
  });

  it('refuses to add a rule beyond MAX_CONDITIONAL_FORMAT_RULES for a new range, but still allows replacing an existing one', async () => {
    const { state, tab, doc } = openRsfSheet(
      Array.from({ length: MAX_CONDITIONAL_FORMAT_RULES + 1 }, () => ['']),
    );
    for (let i = 0; i < MAX_CONDITIONAL_FORMAT_RULES; i++) {
      expect(
        state.setConditionalFormat(tab, {
          top: i,
          left: 0,
          bottom: i,
          right: 0,
          rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ff0000' } },
        }),
      ).toBe(true);
    }
    expect(doc.conditionalFormats).toHaveLength(MAX_CONDITIONAL_FORMAT_RULES);

    const newRule: ConditionalFormatDialogResult = {
      action: 'apply',
      rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#00ff00' } },
    };
    const ui = editingUi({ chooseConditionalFormat: vi.fn(async () => newRule) });
    const commands = new Commands(state, ui, document);
    // A brand-new range beyond the cap is refused.
    state.setSelection(tab, { row: MAX_CONDITIONAL_FORMAT_RULES, col: 0 }, null);
    expect(await commands.conditionalFormatDialog(tab)).toBe(false);
    expect(ui.showMessage).toHaveBeenCalled();
    expect(doc.conditionalFormats).toHaveLength(MAX_CONDITIONAL_FORMAT_RULES);

    // Replacing the rule on an already-covered exact range is still allowed.
    state.setSelection(tab, { row: 0, col: 0 }, null);
    expect(await commands.conditionalFormatDialog(tab)).toBe(true);
    expect(doc.conditionalFormats).toHaveLength(MAX_CONDITIONAL_FORMAT_RULES);
  });

  it('follows row and column inserts and deletes, and undo restores a removed rule', () => {
    const { state, tab, doc } = openRsfSheet([[''], [''], [''], ['']]);
    const format: CellConditionalFormat = {
      top: 1,
      left: 0,
      bottom: 2,
      right: 0,
      rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ff0000' } },
    };
    expect(state.setConditionalFormat(tab, format)).toBe(true);
    expect(state.insertRows(tab, 0, 1)).toBe(true); // above: moves
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 2, bottom: 3 });
    expect(state.insertRows(tab, 3, 2)).toBe(true); // inside: grows
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 2, bottom: 5 });
    expect(state.insertRows(tab, 6, 1)).toBe(true); // just below: no `toEnd`, so it stays
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 2, bottom: 5 });
    expect(state.insertCols(tab, 0, 1)).toBe(true);
    expect(doc.conditionalFormats[0]).toMatchObject({ left: 1, right: 1 });
    expect(state.deleteRows(tab, 3, 1)).toBe(true); // part of it: shrinks
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 2, bottom: 4 });
    expect(state.deleteCols(tab, 1, 1)).toBe(true); // every column of the rule
    expect(doc.conditionalFormats).toHaveLength(0);
    state.undo(tab);
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 2, bottom: 4, left: 1, right: 1 });
    state.undo(tab);
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 2, bottom: 5 });
    state.redo(tab);
    state.redo(tab);
    expect(doc.conditionalFormats).toHaveLength(0);
  });

  it('moves a rule with the rows it is on, and undo puts it back', () => {
    const { state, tab, doc } = openRsfSheet([['a'], ['b'], ['c'], ['d']]);
    const format: CellConditionalFormat = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: { kind: 'repeat', which: 'duplicate', style: { textColor: '#00ff00' } },
    };
    expect(state.setConditionalFormat(tab, format)).toBe(true);
    expect(state.moveAxis(tab, 'row', 0, 1, 3)).toBe(true);
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 2, bottom: 2 });
    state.undo(tab);
    expect(doc.conditionalFormats[0]).toMatchObject({ top: 0, bottom: 0 });
  });

  it('is saved with the file: undoable, marks the document changed, and never changes cell values', () => {
    const { state, tab, doc } = openRsfSheet([['5']]);
    expect(doc.isDirty).toBe(false);
    const format: CellConditionalFormat = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: {
        kind: 'compare',
        numbersOnly: true,
        operator: 'greaterThan',
        value1: '1',
        style: { backgroundColor: '#ff0000' },
      },
    };
    expect(state.setConditionalFormat(tab, format)).toBe(true);
    expect(doc.isDirty).toBe(true);
    expect(doc.getValue(0, 0)).toBe('5');
    const reopened = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(reopened.ok && reopened.doc.conditionalFormats).toEqual([format]);
    state.undo(tab);
    expect(doc.conditionalFormats).toHaveLength(0);
    state.redo(tab);
    expect(doc.conditionalFormats).toEqual([format]);
    expect(state.clearConditionalFormat(tab, format)).toBe(true);
    expect(doc.conditionalFormats).toHaveLength(0);
    state.undo(tab);
    expect(doc.conditionalFormats).toEqual([format]);
  });

  it('records nothing when the same rule is applied again', () => {
    const { state, tab } = openRsfSheet([['5']]);
    const format: CellConditionalFormat = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ff0000' } },
    };
    expect(state.setConditionalFormat(tab, format)).toBe(true);
    expect(state.setConditionalFormat(tab, { ...format })).toBe(false);
    state.undo(tab);
    expect(tab.history.canUndo).toBe(false);
  });

  it('copies the rules with a duplicated worksheet', () => {
    const { state, tab, doc } = openRsfSheet([['5']]);
    const format: CellConditionalFormat = {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      rule: {
        kind: 'colorScale',
        stops: [
          { type: 'min', color: '#ffffff' },
          { type: 'max', color: '#000000' },
        ],
      },
    };
    expect(state.setConditionalFormat(tab, format)).toBe(true);
    const copy = state.duplicateSheet(tab, doc.activeSheetId, 'Copy');
    expect(copy?.conditionalFormats).toEqual([format]);
  });

  it('several rules can be active at once, each covering its own range, and only the last-applied overlap wins', () => {
    const { state, tab, doc } = openRsfSheet([['5'], ['5']]);
    expect(
      state.setConditionalFormat(tab, {
        top: 0,
        left: 0,
        bottom: 1,
        right: 0,
        rule: {
          kind: 'compare',
          numbersOnly: true,
          operator: 'greaterThan',
          value1: '1',
          style: { backgroundColor: '#ff0000' },
        },
      }),
    ).toBe(true);
    expect(
      state.setConditionalFormat(tab, {
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        rule: {
          kind: 'compare',
          numbersOnly: true,
          operator: 'greaterThan',
          value1: '1',
          style: { backgroundColor: '#00ff00' },
        },
      }),
    ).toBe(true);
    expect(doc.conditionalFormats).toHaveLength(2);
    // Row 0 is covered by both; the more recently applied rule wins.
    expect(doc.getConditionalLook(0, 0)?.style).toEqual({ backgroundColor: '#00ff00' });
    // Row 1 is covered only by the first rule.
    expect(doc.getConditionalLook(1, 0)?.style).toEqual({ backgroundColor: '#ff0000' });
  });
});

describe('the rule list the dialog gets', () => {
  const duplicate = (top: number, left: number, bottom: number, right: number): CellConditionalFormat => ({
    top,
    left,
    bottom,
    right,
    rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ff0000' } },
  });

  it('lists every rule on the sheet, marks the selected range, and follows changes until the panel closes', async () => {
    let input: ConditionalFormatDialogInput | null = null;
    let changes = 0;
    let stop = (): void => {};
    const ui = editingUi({
      chooseConditionalFormat: vi.fn(async (given: ConditionalFormatDialogInput) => {
        input = given;
        stop = given.rules!.onChange(() => (changes += 1));
        return null;
      }),
    });
    const { state, commands, tab, doc } = openRsfSheet(
      [
        ['1', '2', '3'],
        ['4', '5', '6'],
      ],
      ui,
    );
    state.setConditionalFormat(tab, duplicate(0, 0, 1, 0));
    state.setConditionalFormat(tab, duplicate(0, 1, 1, 2));
    state.setSelection(tab, { row: 0, col: 1 }, { row: 1, col: 2 });
    await commands.conditionalFormatDialog(tab);
    const rules = input!.rules!;
    expect(rules.entries().map((e) => [e.rangeLabel, e.current])).toEqual([
      ['A1:A2', false],
      ['B1:C2', true],
    ]);
    rules.remove(0);
    expect(doc.conditionalFormats).toHaveLength(1);
    expect(rules.entries().map((e) => e.rangeLabel)).toEqual(['B1:C2']);
    expect(changes).toBeGreaterThan(0);
    stop();
    const seen = changes;
    state.setConditionalFormat(tab, duplicate(0, 0, 0, 0));
    expect(changes).toBe(seen);
  });

  it('removes nothing once another sheet is shown', async () => {
    let input: ConditionalFormatDialogInput | null = null;
    const ui = editingUi({
      chooseConditionalFormat: vi.fn(async (given: ConditionalFormatDialogInput) => {
        input = given;
        return null;
      }),
    });
    const { state, commands, tab, doc } = openRsfSheet([['1', '2']], ui);
    state.setConditionalFormat(tab, duplicate(0, 0, 0, 1));
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.conditionalFormatDialog(tab);
    const first = doc.activeSheet;
    state.addSheet(tab, 'Two');
    state.setActiveSheet(tab, doc.sheets[1]!.id);
    input!.rules!.remove(0);
    expect(first.conditionalFormats).toHaveLength(1);
  });
});
