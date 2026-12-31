// SPDX-License-Identifier: MIT
/** Splitting a column of a CSV file at a separator (`src/core/csv/split-column.ts`). */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import {
  LINE_BREAK,
  MAX_SPLIT_COLUMNS,
  outlineSplit,
  splitColumn,
  splitHeadings,
  type SplitOptions,
} from '../../../src/core/csv/split-column';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, doc as read, saved, utf8 } from '../../support/helpers';

/** `source` read with commas between its fields: what is split at is often taken for the delimiter. */
const doc = (source: string | Uint8Array): LosslessDocument =>
  read(source, { encoding: 'utf-8', delimiter: ',' });

const HOW: SplitOptions = { column: 0, separator: ';', mergeRuns: false, most: 100, headerRow: true };

const split = (
  source: LosslessDocument,
  options: Partial<SplitOptions> = {},
  hidden: ReadonlySet<number> | null = null,
): LosslessDocument | null => runAtOnce(splitColumn(source, { ...HOW, ...options }, hidden));

/** `csv` with its column split, as a save writes it. */
function after(csv: string, options: Partial<SplitOptions> = {}, hidden: ReadonlySet<number> | null = null) {
  const done = split(doc(csv), options, hidden);
  return done && new TextDecoder().decode(saved(done));
}

const outline = (
  source: LosslessDocument,
  options: Partial<SplitOptions> = {},
  hidden: Set<number> | null = null,
) => runAtOnce(outlineSplit(source, { ...HOW, ...options }, hidden));

describe('splitting a column', () => {
  it('puts the parts in columns next to it and keeps every other byte', () => {
    expect(after('name,city \r\nAnn;Lee,"Oslo"\r\nBob, Rome\r\nCy;van;Dam,\r\n')).toBe(
      'name,name 2,name 3,city \r\nAnn,Lee,,"Oslo"\r\nBob,,, Rome\r\nCy,van,Dam,\r\n',
    );
  });

  it('keeps the quotes of a row that quotes every value', () => {
    expect(after('"a","b"\n"x;y","1"\n')).toBe('"a","a 2","b"\n"x","y","1"\n');
  });

  it('splits the headings too when they are not told apart', () => {
    expect(after('a;b\n1;2\n', { headerRow: false })).toBe('a,b\n1,2\n');
  });

  it('counts several separators in a row as one only when it is told to', () => {
    expect(after('n\nx  y\n', { separator: ' ' })).toBe('n,n 2,n 3\nx,,y\n');
    expect(after('n\nx  y\n', { separator: ' ', mergeRuns: true })).toBe('n,n 2\nx,y\n');
  });

  it('leaves what is left in the last column', () => {
    expect(after('n\na;b;c;d\ne\n', { most: 2 })).toBe('n,n 2\na,b;c;d\ne,\n');
  });

  it('takes the separator as it is, not as a pattern', () => {
    expect(after('n\n1.2\n34\n', { separator: '.' })).toBe('n,n 2\n1,2\n34,\n');
    expect(after('n\na+)b\n', { separator: '+)' })).toBe('n,n 2\na,b\n');
  });

  it('splits at any line break', () => {
    expect(after('n\n"a\r\nb\nc"\n', { separator: LINE_BREAK })).toBe('n,n 2,n 3\n"a","b","c"\n');
  });

  it('quotes a part that needs it', () => {
    expect(after('n\n"a,b;c""d"\n')).toBe('n,n 2\n"a,b","c""d"\n');
  });

  it('works on what was typed, and leaves notes above the table alone', () => {
    const source = doc('# a;b\nid,n\n1,x\n2,y;z\n');
    source.setValue(2, 1, 'p;q');
    const done = split(source, { column: 1 })!;
    expect(new TextDecoder().decode(saved(done))).toBe('# a;b\nid,n,n 2\n1,p,q\n2,y,z\n');
  });

  it('leaves the values of rows that a filter hides whole', () => {
    const source = 'n\na;b\nc;d;e\n';
    expect(after(source, {}, new Set([2]))).toBe('n,n 2\na,b\nc;d;e,\n');
    expect(outline(doc(source), {}, new Set([2]))).toMatchObject({ rows: 1, columns: 2 });
  });

  it('leaves values that cannot be read whole, byte for byte', () => {
    const source = concat(utf8('n\na;b\nx;'), new Uint8Array([0xff]), utf8(';y\n'));
    expect(outline(doc(source))).toMatchObject({ rows: 1, columns: 2, undecodable: 1 });
    expect(saved(split(doc(source))!)).toEqual(
      concat(utf8('n,n 2\na,b\nx;'), new Uint8Array([0xff]), utf8(';y,\n')),
    );
  });

  it('changes nothing when no value divides, or there is no such column', () => {
    expect(after('n\na\nb\n')).toBeNull();
    expect(after('n\na;b\n', { column: 1 })).toBeNull();
    expect(after('n\na;b\n', { column: -1 })).toBeNull();
  });

  it('makes no more columns than a table should get', () => {
    const many = Array.from({ length: 200 }, (_, i) => i).join(';');
    expect(outline(doc(`n\n${many}\n`), { most: 1000 }).columns).toBe(MAX_SPLIT_COLUMNS);
    expect(split(doc(`n\n${many}\n`), { most: 1000 })!.fieldCount(1)).toBe(MAX_SPLIT_COLUMNS);
  });

  it('tells how the first values divide', () => {
    expect(outline(doc('n\nab\na;b\n;c\n')).samples).toEqual([
      { row: 2, value: 'a;b', parts: ['a', 'b'] },
      { row: 3, value: ';c', parts: ['', 'c'] },
    ]);
  });

  it('leaves the document it is given as it was', () => {
    const source = doc('n\na;b\n');
    split(source);
    expect(source.isDirty).toBe(false);
    expect(source.columnCount).toBe(1);
  });

  it('gives every value back when the parts are joined again', async () => {
    const value = fc.string({
      unit: fc.constantFrom('a', 'é', '名', ' ', ';', ',', '"', '\n'),
      maxLength: 8,
    });
    await fc.assert(
      fc.property(
        fc.array(value, { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 2, max: 5 }),
        (values, most) => {
          const quoted = values.map((text) => `"${text.replaceAll('"', '""')}",end`);
          const source = doc(`${quoted.join('\n')}\n`);
          const done = split(source, { headerRow: false, most });
          const width = done ? done.fieldCount(0) - 1 : 1;
          expect(width).toBe(Math.max(...values.map((text) => Math.min(most, text.split(';').length))));
          values.forEach((text, row) => {
            const read = done ?? source;
            const parts = Array.from({ length: width }, (_, col) => read.getValue(row, col));
            expect(parts.join(';').replace(/;+$/, '')).toBe(text.replace(/;+$/, ''));
            expect(read.getValue(row, width)).toBe('end');
          });
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('the headings of the new columns', () => {
  it('are numbered after the one that is split, past those there are', () => {
    expect(splitHeadings('name', 3, new Set(['name', 'name 2', 'name 4']))).toEqual([
      'name 3',
      'name 5',
      'name 6',
    ]);
    expect(splitHeadings('', 2, new Set(['']))).toEqual(['', '']);
  });
});
