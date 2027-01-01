// SPDX-License-Identifier: MIT
// How two files are written (`src/core/compare/writing.ts`). What matters most
// is that no difference stays unsaid: files of other bytes always get one.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareTables } from '../../../src/core/compare/tables';
import { compareWriting, writtenCell, type WritingDifference } from '../../../src/core/compare/writing';
import { encodeText, type EncodingId } from '../../../src/core/csv/encoding';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const rowsOf = (doc: LosslessDocument): string[][] =>
  Array.from({ length: doc.rowCount }, (_, row) =>
    Array.from({ length: doc.fieldCount(row) }, (_, col) => doc.getDisplayValue(row, col)),
  );

/** What is found in the writing of two documents, or of two files given as bytes or as text. */
async function look(
  ...files: [string | Uint8Array | LosslessDocument, string | Uint8Array | LosslessDocument]
): Promise<WritingDifference[]> {
  const [left, right] = files.map((file) =>
    file instanceof LosslessDocument
      ? file
      : LosslessDocument.fromBytes(typeof file === 'string' ? utf8(file) : file),
  );
  return compareWriting(await compareTables(rowsOf(left), rowsOf(right)), left, right);
}

const table = 'id,name,note\r\n1,one,a\r\n2,two,b\r\n3,three,c\r\n';

describe('what of the whole file differs', () => {
  it('is nothing for the same file', async () => {
    expect(await look(table, table)).toEqual([]);
  });

  it.each<[string, string | Uint8Array, Partial<WritingDifference>]>([
    ['its BOM', `\ufeff${table}`, { kind: 'bom', left: 'no', right: 'yes' }],
    ['the line endings', table.replaceAll('\r\n', '\n'), { kind: 'lineEndings', left: 'crlf', right: 'lf' }],
    ['one line ending', table.replace('\r\n', '\n'), { kind: 'lineEndings', left: 'crlf', right: 'mixed' }],
    ['the delimiter', table.replaceAll(',', '\t'), { kind: 'delimiter', left: ',', right: '\t' }],
    ['the line ending at the end', table.slice(0, -2), { kind: 'finalNewline', left: 'yes', right: 'no' }],
  ])('tells %s', async (_what, other, difference) => {
    expect(await look(table, other)).toEqual([
      expect.objectContaining({ count: 0, places: [], ...difference }),
    ]);
  });

  it('tells the encoding', async () => {
    const text = 'コード,名前\r\n1,佐藤\r\n2,鈴木花子\r\n3,高橋\r\n';
    const found = await look(encodeText(text, 'shift_jis'), text);
    expect(found).toMatchObject([{ kind: 'encoding', left: 'shift_jis', right: 'utf-8' }]);
  });
});

describe('what of single cells and rows differs', () => {
  it('counts the cells that got or lost their quotes, and names the first', async () => {
    const [difference, ...others] = await look(table, table.replace('two', '"two"').replace('c\r', '"c"\r'));
    expect(others).toEqual([]);
    expect(difference).toMatchObject({ kind: 'quotes', left: 0, right: 2, count: 2 });
    expect(difference.places[0]).toMatchObject({ at: 1, left: 2, right: 2, column: { name: 'name' } });
  });

  it('counts both ways, and finds the headings too', async () => {
    const found = await look(
      table.replace('id', '"id"').replace('one', '"one"'),
      table.replace('two', '"two"'),
    );
    expect(found).toMatchObject([
      { kind: 'quotes', left: 2, right: 1, count: 3, places: [{ at: -1, left: 0 }, { at: 0 }, { at: 1 }] },
    ]);
  });

  it('follows a row to where it stands in the other file', async () => {
    const rows = ['id,name', '1,one', '2,two', '3,three', '4,four'];
    const moved = [rows[0], rows[4], rows[2].replace('two', '"two"'), rows[3], rows[1]];
    const found = await look(rows.join('\n'), moved.join('\n'));
    expect(found).toMatchObject([{ kind: 'quotes', count: 1, places: [{ left: 2, right: 2 }] }]);
  });

  it('tells an empty text from no value', async () => {
    const empty = 'id,name,note\r\n1,,a\r\n2,,b\r\n3,x,c\r\n';
    const found = await look(empty, empty.replace('1,,', '1,"",'));
    expect(found).toMatchObject([{ kind: 'emptyQuotes', left: 0, right: 1, count: 1 }]);
  });

  it('sees blanks outside the quotes, and rows that end early', async () => {
    const quoted = 'id,name,note\n1,"one",a\n2,"two",\n3,"three",c\n';
    expect(await look(quoted, quoted.replace('"two"', ' "two"'))).toMatchObject([
      { kind: 'outerBlanks', left: 0, right: 1, count: 1 },
    ]);
    expect(await look(quoted, quoted.replace('"two",', '"two"'))).toMatchObject([
      { kind: 'missingCells', left: 0, right: 1, count: 1, places: [{ at: 1, column: null }] },
    ]);
  });

  it('tells cells apart that look the same because they cannot be read', async () => {
    const [a, b] = [utf8(table), utf8(table)];
    a[table.indexOf('two')] = 0xff;
    b[table.indexOf('two')] = 0xfe;
    expect(await look(a, b)).toMatchObject([{ kind: 'unreadable', count: 1, places: [{ at: 1 }] }]);
    expect(await look(a, a)).toEqual([]);
  });

  it('takes an edited value as a save would write it', async () => {
    const [left, right] = [table, table].map((text) => LosslessDocument.fromBytes(utf8(text)));
    left.setValue(2, 2, 'b, c');
    right.setValue(2, 2, 'b; c');
    expect(await look(left, right)).toMatchObject([{ kind: 'quotes', left: 1, right: 0, count: 1 }]);
  });
});

describe('a cell as its file has it', () => {
  it('shows its quotes and the spaces outside them', () => {
    const doc = LosslessDocument.fromBytes(utf8('a,b,c,d\n"1,5", "x" ,"say ""hi""",\n9\n'));
    const row = (of: number): string[] => [0, 1, 2, 3].map((col) => writtenCell(doc, of, col));
    expect(row(1)).toEqual(['"1,5"', ' "x" ', '"say ""hi"""', '']);
    expect(row(2)).toEqual(['9', '', '', '']);
  });

  it('shows an edited one as a save would write it', () => {
    const doc = LosslessDocument.fromBytes(utf8('a,b\n"1",2\n'));
    doc.setValue(1, 0, '3');
    doc.setValue(1, 1, 'x, "y"');
    expect([writtenCell(doc, 1, 0), writtenCell(doc, 1, 1)]).toEqual(['"3"', '"x, ""y"""']);
  });

  it('shows the bytes of one that cannot be read', () => {
    const doc = LosslessDocument.fromBytes(new Uint8Array([...utf8('a\n'), 0x41, 0xff, 0x0a]));
    expect(writtenCell(doc, 1, 0)).toBe('41 FF');
  });
});

describe('nothing stays unsaid', () => {
  const cell = fc.constantFrom('', '1', 'x', '佐藤', 'a,b', 'say "hi"', 'two\nlines', ' 5');
  const values = fc.uniqueArray(fc.array(cell, { minLength: 2, maxLength: 2 }), {
    minLength: 2,
    maxLength: 6,
    selector: (row) => row.join('|'),
  });
  const style = fc.record({
    encoding: fc.constantFrom<EncodingId>('utf-8', 'shift_jis'),
    bom: fc.boolean(),
    delimiter: fc.constantFrom(',', '\t'),
    final: fc.boolean(),
    lineEnds: fc.array(fc.constantFrom('\r\n', '\n'), { minLength: 1, maxLength: 3 }),
    quotes: fc.array(fc.constantFrom('no', 'yes', 'blank'), { minLength: 1, maxLength: 5 }),
  });
  type Style = typeof style extends fc.Arbitrary<infer T> ? T : never;

  const write = (rows: string[][], how: Style): Uint8Array => {
    let n = 0;
    const one = (value: string): string => {
      const quote = how.quotes[n++ % how.quotes.length];
      const isQuoted = quote !== 'no' || /[",\t\n]/.test(value);
      return `${quote === 'blank' ? ' ' : ''}${isQuoted ? `"${value.replaceAll('"', '""')}"` : value}`;
    };
    const lines = rows.map((row) => row.map(one).join(how.delimiter));
    const text = lines.map(
      (line, i) => line + (i < lines.length - 1 || how.final ? how.lineEnds[i % how.lineEnds.length] : ''),
    );
    const bytes = encodeText(text.join(''), how.encoding);
    return how.bom && how.encoding === 'utf-8' ? Uint8Array.of(0xef, 0xbb, 0xbf, ...bytes) : bytes;
  };
  const read = (bytes: Uint8Array, { encoding, delimiter }: Style): LosslessDocument =>
    LosslessDocument.fromBytes(bytes, { encoding, delimiter: delimiter as ',' | '\t' });

  it('whenever two files of the same values are not the same bytes', async () => {
    await fc.assert(
      fc.asyncProperty(values, style, style, async (rows, one, other) => {
        const table = [['番号', '名前', 'メモ'], ...rows.map((row, i) => [`R${i}`, ...row])];
        const [a, b] = [write(table, one), write(table, other)];
        const found = await look(read(a, one), read(b, other));
        const isSame = a.length === b.length && a.every((byte, i) => byte === b[i]);
        expect(found.length > 0).toBe(!isSame || one.encoding !== other.encoding);
      }),
      { numRuns: 400 },
    );
  });

  it('even when it is nothing that has a name', async () => {
    // A quote that nothing closes takes in what follows, here up to the end.
    const [a, b] = ['id,name\n1,one\n2,"two', 'id,name\n1,one\n2,"two'].map(utf8);
    const unclosed = await look(a, b);
    expect(unclosed).toEqual([]);
    const notes = 'Report,,\nid,name,note\n1,a,x\n2,b,y\n3,c,z\n';
    expect(await look(notes, notes.replace('Report,,', '"Report",,'))).toMatchObject([
      { kind: 'quotes', count: 1, places: [{ at: -1, left: 0, column: null }] },
    ]);
  });
});
