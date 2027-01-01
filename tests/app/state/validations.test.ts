// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** What data-validation rules say of values that are typed, pasted, filled and moved. */
import { describe, expect, it } from 'vitest';
import type { CellValidation, ValidationRule } from '../../../src/core/workbook/validation/rule';
import { openRsfSheet } from '../../support/command-sheet';

const cell = (row: number, col: number, more: Partial<CellValidation> & { rule: ValidationRule }) =>
  ({ top: row, left: col, bottom: row, right: col, ...more }) as CellValidation;
const OK: ValidationRule = { kind: 'list', values: ['ok'] };

/** A worksheet of these values with rules, and what the app said since. */
function open(values: string[][], rules: CellValidation[]) {
  const book = openRsfSheet(values);
  const said: Array<[string, string | undefined]> = [];
  rules.forEach((rule) => book.state.setValidation(book.tab, rule));
  book.state.announce = (message, kind) => said.push([message, kind]);
  return { ...book, said };
}

describe('a value that breaks a rule', () => {
  it('is refused in the words of the rule when it has some, and nothing changes', () => {
    const { state, tab, doc, said } = open(
      [['', '']],
      [cell(0, 0, { rule: OK, error: { title: 'Wrong', text: 'Only ok.' } }), cell(0, 1, { rule: OK })],
    );
    const steps = tab.history.entries.length;
    expect(state.editCell(tab, 0, 0, 'no')).toBe(false);
    expect(said).toHaveLength(1);
    expect(said[0][0]).toContain('A1');
    expect(said[0][0]).toContain('Wrong');
    expect(said[0][0]).toContain('Only ok.');
    expect(said[0][1]).toBe('warn');
    expect(state.editCell(tab, 0, 1, 'no')).toBe(false);
    expect(said[1][0]).toContain("it isn't one of the allowed values");
    expect([doc.getValue(0, 0), doc.getValue(0, 1)]).toEqual(['', '']);
    expect(tab.history.entries).toHaveLength(steps);
  });

  it('leaves a saved file without changes, and one that has some with them', () => {
    const { state, tab, doc } = open([['', '']], [cell(0, 0, { rule: OK })]);
    const refused = [{ row: 0, col: 0, before: '', after: 'no' }];
    for (const isSaved of [true, false]) {
      if (isSaved) {
        doc.markSaved();
      } else {
        state.editCell(tab, 0, 1, 'x');
      }
      expect(state.editCell(tab, 0, 0, 'no')).toBe(false);
      expect(state.bulkEdit(tab, refused, 'history.paste')).toBe(false);
      expect(state.pushEntry(tab, { label: '', ops: [{ type: 'cells', changes: refused }] })).toBe(false);
      expect(doc.isDirty).toBe(!isSaved);
    }
  });

  it('stays, with a message, a hint or nothing, when the rule only says so', () => {
    const { state, tab, doc, said } = open(
      [['', '', '']],
      (['warning', 'information', 'none'] as const).map((reaction, col) =>
        cell(0, col, { rule: OK, reaction }),
      ),
    );
    for (const col of [0, 1, 2]) {
      expect(state.editCell(tab, 0, col, 'no')).toBe(true);
    }
    expect([0, 1, 2].map((col) => doc.getValue(0, col))).toEqual(['no', 'no', 'no']);
    expect(said.map(([, kind]) => kind)).toEqual(['warn', 'info']);
    state.undo(tab);
    expect(doc.getValue(0, 2)).toBe('');
    expect(said).toHaveLength(2);
  });

  it('is judged by the result of the formula that was entered', () => {
    const small: ValidationRule = { kind: 'number', operator: 'lessThan', value1: '10' };
    const { state, tab, doc } = open([['', '8']], [cell(0, 0, { rule: small })]);
    expect(state.editCell(tab, 0, 0, '=B1*2')).toBe(false);
    expect(doc.getValue(0, 0)).toBe('');
    expect(state.editCell(tab, 0, 0, '=B1+1')).toBe(true);
    // What the other cell then does to the result is for Check Cells to tell.
    expect(state.editCell(tab, 0, 1, '80')).toBe(true);
    expect(doc.getDisplayValue(0, 0)).toBe('81');
  });

  it('is judged together with the other values that were entered', () => {
    const once: ValidationRule = { kind: 'formula', formula: '=COUNTIF($A$1:$A$3,A1)=1' };
    const { state, tab, doc } = open(
      [['x'], [''], ['']],
      [{ top: 0, left: 0, bottom: 2, right: 0, rule: once }],
    );
    const paste = (after: readonly [string, string]): boolean =>
      state.bulkEdit(
        tab,
        after.map((text, i) => ({ row: i + 1, col: 0, before: '', after: text })),
        'history.paste',
      );
    expect(paste(['y', 'y'])).toBe(false);
    expect(paste(['y', 'x'])).toBe(false);
    expect(doc.getValue(1, 0)).toBe('');
    expect(paste(['y', 'z'])).toBe(true);
  });

  it('keeps the whole entry from being made, its formats too', () => {
    const day: ValidationRule = { kind: 'date', operator: 'greaterThan', value1: '2026-01-01' };
    const { state, tab, doc } = open([['']], [cell(0, 0, { rule: day })]);
    expect(state.editCell(tab, 0, 0, '2025-12-31')).toBe(false);
    expect(doc.getStyle(0, 0)?.numberFormat).toBeUndefined();
    expect(state.editCell(tab, 0, 0, '2026-01-02')).toBe(true);
    expect(doc.getStyle(0, 0)?.numberFormat).toBeDefined();
  });

  it('is looked for on every worksheet an entry changes', () => {
    const { state, tab, doc } = open([['']], [cell(0, 0, { rule: OK })]);
    const first = doc.activeSheetId;
    state.addSheet(tab, 'Other');
    const write = (after: string): boolean =>
      state.pushEntry(tab, {
        label: 'history.edit',
        ops: [{ type: 'cells', sheetId: first, changes: [{ row: 0, col: 0, before: '', after }] }],
      });
    expect(write('no')).toBe(false);
    expect(write('ok')).toBe(true);
  });
});

describe('rows and columns that come, go and move', () => {
  it('are never refused for a value or a formula that was there before', () => {
    const { state, tab, doc, said } = open(
      [['=B1'], ['no'], ['3']].map(([a]) => [a, '7']),
      [],
    );
    // Rules applied over values that break them.
    state.setValidation(tab, { top: 0, left: 0, bottom: 2, right: 0, rule: OK });
    expect(state.insertRows(tab, 0, 1)).toBe(true);
    expect(doc.getValue(1, 0)).toBe('=B2');
    expect(state.moveAxis(tab, 'row', 1, 1, 4)).toBe(true);
    expect(state.insertCols(tab, 0, 1)).toBe(true);
    expect(state.deleteRows(tab, 0, 1)).toBe(true);
    state.undo(tab);
    expect(said).toEqual([]);
  });
});

describe('a rule that is applied', () => {
  it('alone counts for its cells: the others leave them out', () => {
    const { doc } = open(
      [[''], [''], [''], ['']],
      [{ top: 0, left: 0, bottom: 3, right: 0, rule: OK }, cell(1, 0, { rule: { kind: 'number' } })],
    );
    expect(doc.validations).toHaveLength(2);
    expect(doc.validations[0]).toMatchObject({
      top: 0,
      bottom: 3,
      areas: [
        { top: 0, bottom: 0 },
        { top: 2, bottom: 3 },
      ],
    });
  });
});
