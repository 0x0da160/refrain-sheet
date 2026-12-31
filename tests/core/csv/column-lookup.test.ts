// SPDX-License-Identifier: MIT
/** Adding columns looked up in another CSV file (`src/core/csv/column-lookup.ts`). */
import { describe, expect, it } from 'vitest';
import {
  addLookedUpColumns,
  lookupTable,
  outlineLookup,
  type LookupOptions,
} from '../../../src/core/csv/column-lookup';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, doc, enc, saved, utf8 } from '../../support/helpers';

const BY_ID: LookupOptions = { key: 0, otherKey: 0, columns: [1], headerRow: true };

function add(table: LosslessDocument, other: LosslessDocument, options: Partial<LookupOptions> = {}) {
  const how = { ...BY_ID, ...options };
  return runAtOnce(addLookedUpColumns(table, runAtOnce(lookupTable(other, how)), how));
}

function after(
  table: LosslessDocument,
  other: LosslessDocument,
  options: Partial<LookupOptions> = {},
): string {
  return new TextDecoder().decode(saved(add(table, other, options)!));
}

function outline(table: LosslessDocument, other: LosslessDocument, options: Partial<LookupOptions> = {}) {
  const how = { ...BY_ID, ...options };
  return runAtOnce(outlineLookup(table, runAtOnce(lookupTable(other, how)), how));
}

const ORDERS = 'id, item\r\n001,"Pen"\r\n002,Ink\r\n9,Cup\r\n001,Pad\r\n';

describe('adding columns of another file', () => {
  it('puts the values with the same key at the end of each row and keeps every other byte', () => {
    expect(after(doc(ORDERS), doc('id,city,zip\n002,Rome,"1,2"\n001,Oslo,3\n'), { columns: [2, 1] })).toBe(
      'id, item,zip,city\r\n001,"Pen",3,Oslo\r\n002,Ink,"1,2",Rome\r\n9,Cup,,\r\n001,Pad,3,Oslo\r\n',
    );
  });

  it('matches only keys that are the same text', () => {
    const other = doc('id,v\n1,a\n 2,b\nx,c\n');
    expect(after(doc('id\n01\n2\nX\n1\n'), other)).toBe('id,v\n01,\n2,\nX,\n1,a\n');
  });

  it('never matches an empty key', () => {
    const [table, other] = [doc('id,n\n,1\n5,2\n'), doc('id,v\n,none\n5,five\n')];
    expect(after(table, other)).toBe('id,n,v\n,1,\n5,2,five\n');
    expect(outline(table, other)).toMatchObject({ rows: 2, matched: 1, withoutKey: 1, unmatched: [] });
  });

  it('takes the first row of a key that is in several, and names the second', () => {
    const [table, other] = [doc('id\n5\n6\n5\n'), doc('id,v\n5,a\n6,b\n5,c\n7,d\n7,e\n5,f\n')];
    expect(after(table, other)).toBe('id,v\n5,a\n6,b\n5,a\n');
    expect(outline(table, other)).toMatchObject({ matched: 3, repeated: 1, repeats: [{ row: 3, key: '5' }] });
  });

  it('tells which rows have no counterpart', () => {
    expect(outline(doc(ORDERS), doc('id,city\n001,Oslo\n'))).toMatchObject({
      rows: 4,
      matched: 2,
      unmatched: [
        { row: 2, key: '002' },
        { row: 3, key: '9' },
      ],
    });
  });

  it('looks from the first row on when there are no headings', () => {
    expect(after(doc('1\n2\n'), doc('2,b\n1,a\n'), { headerRow: false })).toBe('1,a\n2,b\n');
  });

  it('skips the notes above either table', () => {
    const [table, other] = [doc('# May\nid,n\n1,x\n'), doc('# notes\n# more\nid,v\n# notes,no\n1,a\n')];
    expect(after(table, other)).toBe('# May\nid,n,v\n1,x,a\n');
  });

  it('writes the values in the encoding of the table', () => {
    const table = doc(enc('番号\r\n1\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    expect(saved(add(table, doc('番号,名前\n1,髙橋\n'))!)).toEqual(
      enc('番号,名前\r\n1,髙橋\r\n', 'shift_jis'),
    );
  });

  it('leaves what cannot be read out, and counts it', () => {
    const bad = new Uint8Array([0xff]);
    const other = doc(concat(utf8('id,v\n1,a'), bad, utf8('\n2,b\n'), bad, utf8(',c\n')), {
      encoding: 'utf-8',
    });
    const table = doc('id\n1\n2\n');
    expect(after(table, other)).toBe('id,v\n1,\n2,b\n');
    expect(outline(table, other)).toMatchObject({ matched: 2, undecodable: 1 });
  });

  it('uses what was typed into the table, not what the file has', () => {
    const table = doc('id\n1\n');
    table.setValue(1, 0, '2');
    expect(after(table, doc('id,v\n1,a\n2,b\n'))).toBe('id,v\n2,b\n');
  });

  it('changes nothing when the columns of the table are not certain', () => {
    expect(add(doc('id,n\n1\n'), doc('id,v\n1,a\n'))).toBeNull();
  });
});
