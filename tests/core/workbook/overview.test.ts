// SPDX-License-Identifier: MIT
/** What one look through a workbook finds, for File > Check Before Sending… (design system D-111). */
import { describe, expect, it } from 'vitest';
import { runAtOnce } from '../../../src/core/paced-work';
import { RsfDocument } from '../../../src/core/rsf/document';
import { lookThroughWorkbook } from '../../../src/core/workbook/overview';
import { MAX_VALIDATION_ISSUES } from '../../../src/core/workbook/validation/scan';
import { Worksheet } from '../../../src/core/workbook/worksheet';

/** A workbook of worksheets with these cells, by their ids. */
function book(...all: Array<readonly [id: string, rows: string[][]]>): RsfDocument {
  const doc = RsfDocument.empty('book.rsf', 1, 1);
  (doc.sheets as Worksheet[]).splice(
    0,
    doc.sheets.length,
    ...all.map(([id, rows]) => Worksheet.fromValues(id, `Sheet ${id}`, rows, rows[0].length)),
  );
  return doc;
}

const look = (doc: RsfDocument) => runAtOnce(lookThroughWorkbook(doc));

describe('a look through a workbook', () => {
  it('finds nothing in a workbook that has nothing', () => {
    expect(look(book(['a', [['1', '=A1+1']]]))).toEqual({
      cells: { errors: 0, broken: 0, isMore: false },
      hiddenSheets: 0,
      hiddenRows: 0,
      hiddenCols: 0,
      hidesLines: null,
      comments: 0,
    });
  });

  it('counts formulas that end in an error apart from values that break a rule', () => {
    const doc = book(
      [
        'a',
        [
          ['=1/0', 'x'],
          ['=NOSUCH(1)', '2'],
        ],
      ],
      ['b', [['=A1+"x"']]],
    );
    doc.sheets[0].validations = [
      {
        ...{ top: 0, left: 1, bottom: 1, right: 1 },
        rule: { kind: 'integer', operator: 'greaterThan', value1: '0' },
      },
    ];
    expect(look(doc).cells).toEqual({ errors: 3, broken: 1, isMore: false });
  });

  it('says that there is more when it stops at its limit', () => {
    const rows = Array.from({ length: MAX_VALIDATION_ISSUES + 5 }, () => ['=1/0']);
    expect(look(book(['a', rows])).cells).toEqual({
      errors: MAX_VALIDATION_ISSUES,
      broken: 0,
      isMore: true,
    });
  });

  it('counts what is hidden on every sheet, and names the first that can be gone to', () => {
    const rows = [
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
    ];
    const doc = book(['a', rows], ['b', rows], ['c', rows]);
    const [a, b, c] = doc.sheets;
    a.hiddenRows = [{ from: 1, to: 2 }];
    b.hiddenCols = [{ from: 0, to: 0 }];
    c.hiddenRows = [{ from: 0, to: 0 }];
    doc.setSheetHidden(a.id, true);
    const seen = look(doc);
    expect([seen.hiddenSheets, seen.hiddenRows, seen.hiddenCols]).toEqual([1, 3, 1]);
    // The rows of a hidden sheet count, but nobody can look at them there.
    expect(seen.hidesLines).toBe(b);
  });

  it('counts the comments of every sheet', () => {
    const doc = book(['a', [['1', '2']]], ['b', [['3']]]);
    doc.sheets[0].setComment(0, 0, 'why?');
    doc.sheets[0].setComment(0, 1, 'again');
    doc.sheets[1].setComment(0, 0, 'because');
    expect(look(doc).comments).toBe(3);
  });
});
