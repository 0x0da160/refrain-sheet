// SPDX-License-Identifier: MIT
/** Worksheets that get the rows and columns the results of formulas need past their last ones. */
import { describe, expect, it } from 'vitest';
import type { Operation } from '../../../src/core/workbook/history';
import { RsfDocument } from '../../../src/core/rsf/document';
import { AppState } from '../../../src/app/state';
import { OpenXlsx, place } from '../../support/xlsx-edits';
import { readBook, rowsXml, xlsxFile } from '../../support/xlsx-files';

function open(rows = 8, cols = 5) {
  const doc = RsfDocument.empty('t.rsf', rows, cols);
  const state = new AppState();
  const tab = state.addTab('t.rsf', doc, null);
  return {
    ...{ state, tab, doc },
    type: (cell: string, text: string) => state.editCell(tab, ...place(cell), text),
    shown: (cell: string) => doc.getDisplayValue(...place(cell)),
    size: () => [doc.rowCount, doc.columnCount],
    undo: () => state.undo(tab),
  };
}

describe('a result that goes past the edge of its worksheet', () => {
  it('gets the rows and columns it needs, in the same step', () => {
    const s = open();
    s.type('B2', '=SEQUENCE(40,6)');
    expect([s.size(), s.shown('B2'), s.shown('G41')]).toEqual([[41, 7], '1', '240']);
    s.undo();
    expect([s.size(), s.shown('B2')]).toEqual([[8, 5], '']);
    s.state.redo(s.tab);
    expect([s.size(), s.shown('G41')]).toEqual([[41, 7], '240']);
    // Shorter again, the worksheet stays as large as it is.
    s.type('B2', '=SEQUENCE(3)');
    expect(s.size()).toEqual([41, 7]);
  });

  it('gets them when what it reads grows, on another worksheet too', () => {
    const s = open(4, 3);
    s.type('A1', '3');
    const first = s.doc.activeSheet;
    const other = s.state.addSheet(s.tab, 'Other')!;
    const last = other.rowCount;
    s.state.editCell(s.tab, last - 3, 0, '=SEQUENCE(Sheet1!A1)');
    expect(other.rowCount).toBe(last);
    s.state.setActiveSheet(s.tab, first.id);
    s.type('A1', '30');
    expect([other.rowCount, s.size(), s.doc.activeSheetId]).toEqual([last + 27, [4, 3], first.id]);
    expect(s.doc.getSheetDisplayValue(other.id, last + 26, 0)).toBe('30');
    s.undo();
    expect(other.rowCount).toBe(last);
  });

  it('gets them for one that reads another, and for pasted and prebuilt changes', () => {
    const s = open();
    const changes = [
      { row: 0, col: 0, before: '', after: '=SEQUENCE(20)' },
      { row: 1, col: 1, before: '', after: '=A1#*2' },
    ];
    expect(s.state.bulkEdit(s.tab, changes, 'history.paste')).toBe(true);
    expect([s.size(), s.shown('A20'), s.shown('B21')]).toEqual([[21, 5], '20', '40']);
    const ops: Operation[] = [
      { type: 'cells', changes: [{ row: 0, col: 0, before: '=SEQUENCE(20)', after: '=SEQUENCE(25)' }] },
    ];
    expect(s.state.pushEntry(s.tab, { label: 'history.paste', ops })).toBe(true);
    expect([s.size(), s.shown('B26')]).toEqual([[26, 5], '50']);
  });

  it('has no room next to a cell in its way, or when it is too long for a worksheet', () => {
    const s = open();
    s.type('A5', 'x');
    s.type('A2', '=SEQUENCE(40)');
    expect([s.size(), s.shown('A2')]).toEqual([[8, 5], '#SPILL!']);
    s.type('C1', '=SEQUENCE(1,16384)');
    expect([s.size(), s.shown('C1')]).toEqual([[8, 5], '#SPILL!']);
    s.type('A5', '');
    expect([s.size(), s.shown('A41')]).toEqual([[41, 5], '40']);
  });

  it('has none when it is as long as the worksheet, however long that gets', () => {
    const s = open();
    s.type('A1', '7');
    s.type('B2', '=A:A*2');
    expect([s.size(), s.shown('B2')]).toEqual([[8, 5], '#SPILL!']);
    s.type('C2', '=SEQUENCE(9)');
    expect([s.size(), s.shown('B2'), s.shown('C10')]).toEqual([[10, 5], '#SPILL!', '9']);
    s.type('B2', '=FILTER(A:A,A:A<>"")');
    expect([s.size(), s.shown('B2')]).toEqual([[10, 5], '7']);
  });

  it('is kept by an .xlsx file', async () => {
    const file = await OpenXlsx.open(
      await xlsxFile({ sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>']]) }] }),
    );
    file.type({ B1: '=SEQUENCE(6)' });
    expect(file.doc.rowCount).toBe(6);
    expect(await file.losses()).toEqual([]);
    const saved = await file.save();
    expect(saved.cells()).toContain('<f t="array" ref="B1:B6">_xlfn.SEQUENCE(6)</f>');
    expect((await saved.back()).shown('B6')).toBe('6');
  });

  it('has the room at once in a file that keeps no results', async () => {
    for (const attrs of [' t="array" ref="B1:B3"', ' t="array" ref="B1"']) {
      const cells = [['<c><v>1</v></c>', `<c><f${attrs}>_xlfn.SEQUENCE(3)</f></c>`]];
      const read = await readBook({ sheets: [{ name: 'S', xml: rowsXml(cells) }] });
      expect([read.doc.rowCount, read.shown('B3')]).toEqual([3, '3']);
    }
  });
});
