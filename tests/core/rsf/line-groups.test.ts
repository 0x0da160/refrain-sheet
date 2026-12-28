// SPDX-License-Identifier: MIT
/** Groups of rows and columns in a `.rsf` file (`rowGroups`, `columnGroups`): what is stored, and what is refused. */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../src/core/rsf/document';
import { type LineGroups, tidyGroups } from '../../../src/core/workbook/line-groups';
import { decodeRsf, rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

/** Nine rows, 2 to 7 of them a group with 3 to 4 folded in it, and columns C to D, whose button is to their left. */
function grouped(): RsfDocument {
  const doc = RsfDocument.empty('t.rsf', 9, 6);
  const rows: LineGroups = {
    levels: [
      { lines: [{ from: 1, to: 6 }], folded: [] },
      { lines: [{ from: 2, to: 3 }], folded: [{ from: 2, to: 3 }] },
    ],
    buttonBefore: false,
  };
  doc.setLineGroupsOn(undefined, 'row', rows);
  doc.setHiddenLinesOn(undefined, 'row', [{ from: 2, to: 3 }]);
  doc.setLineGroupsOn(
    undefined,
    'col',
    tidyGroups({ levels: [{ lines: [{ from: 2, to: 3 }], folded: [] }], buttonBefore: true }),
  );
  return doc;
}
const stored = (doc: RsfDocument) => rsfTree(doc.toBytes()).sheets[0];
/** Read a file whose worksheet has `value` as its `rowGroups`. */
function withRows(value: unknown): ReturnType<typeof decodeRsf> {
  const tree = rsfTree(RsfDocument.empty('t.rsf', 9, 6).toBytes());
  tree.sheets[0].rowGroups = value;
  return decodeRsf(rsfFromTree(tree));
}

describe('groups of rows and columns in a .rsf file', () => {
  it('are stored with the names people see, and the folded ones as hidden rows too', () => {
    const { rowGroups, columnGroups, hiddenRows } = stored(grouped());
    expect(rowGroups).toEqual({
      groups: [
        { rows: '2:7', level: 1 },
        { rows: '3:4', level: 2, folded: true },
      ],
    });
    expect(columnGroups).toEqual({ groups: [{ columns: 'C:D', level: 1 }], buttons: 'left' });
    expect(hiddenRows).toEqual(['3:4']);
  });

  it('come back as they were', () => {
    const doc = grouped();
    const loaded = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.doc.activeSheet.rowGroups).toEqual(doc.activeSheet.rowGroups);
    expect(loaded.doc.activeSheet.colGroups).toEqual(doc.activeSheet.colGroups);
  });

  it('are left out where a worksheet has none', () => {
    const sheet = stored(RsfDocument.empty('t.rsf', 9, 6));
    expect([sheet.rowGroups, sheet.columnGroups]).toEqual([undefined, undefined]);
  });

  it('are cut to the rows there are, and to the groups they are in', () => {
    const loaded = RsfDocument.fromBytes(
      (() => {
        const tree = rsfTree(RsfDocument.empty('t.rsf', 9, 6).toBytes());
        tree.sheets[0].rowGroups = {
          groups: [
            { rows: '6:20', level: 1 },
            { rows: '2:7', level: 2 },
          ],
        };
        return rsfFromTree(tree);
      })(),
      't.rsf',
    );
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.doc.activeSheet.rowGroups.levels.map(({ lines }) => lines)).toEqual([
      [{ from: 5, to: 8 }],
      [{ from: 5, to: 6 }],
    ]);
    expect(withRows({ groups: [] }).ok).toBe(true);
  });

  it.each([
    ['a list', []],
    ['no list of groups', { buttons: 'above' }],
    ['a place for buttons that is not known', { groups: [], buttons: 'below' }],
    ['columns for rows', { groups: [{ columns: 'A:B', level: 1 }] }],
    ['rows that are none', { groups: [{ rows: '4:2', level: 1 }] }],
    ['no level', { groups: [{ rows: '2:4' }] }],
    ['a level too deep', { groups: [{ rows: '2:4', level: 8 }] }],
    ['a level that is none', { groups: [{ rows: '2:4', level: 0.5 }] }],
    ['folded that is neither yes nor no', { groups: [{ rows: '2:4', level: 1, folded: 1 }] }],
    ['a group that is none', { groups: ['2:4'] }],
  ])('are refused with %s', (_, value) => {
    expect(withRows(value)).toEqual({ ok: false, error: 'bad-shape' });
  });
});
