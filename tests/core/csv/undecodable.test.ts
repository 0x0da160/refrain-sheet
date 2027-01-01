// SPDX-License-Identifier: MIT
// Going from one cell with characters that cannot be read to the next
// (`nextUndecodable`): in the order of reading, round and round.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { nextUndecodable } from '../../../src/core/csv/undecodable';
import { deleteRows, doc } from '../../support/helpers';

/** A table whose cells are `x`, or a byte that is no UTF-8 text where `marked` says so. */
function tableOf(marked: readonly boolean[][]): LosslessDocument {
  const bytes = marked.flatMap((row) => [
    ...row.flatMap((isMarked, col) => [...(col > 0 ? [0x2c] : []), isMarked ? 0xff : 0x78]),
    0x0a,
  ]);
  return doc(new Uint8Array(bytes), { encoding: 'utf-8' });
}

/** Every cell that is come to from the one before the first, until one comes again. */
function round(table: LosslessDocument): string[] {
  const seen: string[] = [];
  let at = nextUndecodable(table, 0, -1);
  while (at && !seen.includes(`${at.row},${at.col}`)) {
    seen.push(`${at.row},${at.col}`);
    at = nextUndecodable(table, at.row, at.col);
  }
  return seen;
}

describe('the next cell with unreadable characters', () => {
  it('is none where everything can be read, or there is nothing', () => {
    expect(nextUndecodable(doc('a,b\n1,2\n'), 0, 0)).toBeNull();
    expect(nextUndecodable(doc(''), 0, -1)).toBeNull();
  });

  it('is the same one again where there is only one', () => {
    const table = tableOf([
      [false, false],
      [false, true],
    ]);
    expect(nextUndecodable(table, 1, 1)).toEqual({ row: 1, col: 1 });
    expect(nextUndecodable(table, 1, 0)).toEqual({ row: 1, col: 1 });
  });

  it('comes to each of them once, in the order of reading, whatever rows were deleted', async () => {
    const row = fc.array(fc.boolean(), { minLength: 1, maxLength: 4 });
    await fc.assert(
      fc.property(fc.array(row, { minLength: 2, maxLength: 6 }), fc.nat(), (marked, n) => {
        const table = tableOf(marked);
        const gone = n % marked.length;
        deleteRows(table, [gone]);
        const left = marked.filter((_, at) => at !== gone);
        const expected = left.flatMap((cells, at) =>
          cells.flatMap((is, col) => (is ? [`${at},${col}`] : [])),
        );
        expect(round(table)).toEqual(expected);
      }),
    );
  });

  it('passes the ones that were edited', () => {
    const table = tableOf([[true, true], [true]]);
    table.setValue(0, 1, 'x');
    expect(round(table)).toEqual(['0,0', '1,0']);
    table.setValue(0, 0, 'x');
    table.setValue(1, 0, 'x');
    expect(nextUndecodable(table, 0, 0)).toBeNull();
  });
});
