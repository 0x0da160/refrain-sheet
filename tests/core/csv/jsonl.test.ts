// SPDX-License-Identifier: MIT
// JSON Lines files as a table: what each cell shows, and that a save changes
// the edited values in their lines and nothing else.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nestedJson, readRecords } from '../../../src/core/csv/jsonl';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { saveEffect } from '../../../src/core/csv/save-preview';
import { savedDocument } from '../../../src/core/csv/saved-document';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { concat, enc, saved, utf8 } from '../../support/helpers';

function open(text: string | Uint8Array, known?: readonly string[]): LosslessDocument {
  const read = LosslessDocument.fromRecords(typeof text === 'string' ? utf8(text) : text, 'jsonl', known);
  if (!read.ok) throw new Error(`not read: ${JSON.stringify(read.problem)}`);
  return read.doc;
}

const problemOf = (text: string | Uint8Array): unknown => {
  const read = readRecords(typeof text === 'string' ? utf8(text) : text, 'jsonl');
  return read.ok ? null : read.problem;
};

const rowsOf = (doc: LosslessDocument): string[][] =>
  Array.from({ length: doc.rowCount }, (_, r) =>
    Array.from({ length: doc.columnCount }, (_, c) => doc.getValue(r, c)),
  );

const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

/** The file after setting one cell. */
function edited(text: string, row: number, col: number, value: string): string {
  const doc = open(text);
  doc.setValue(row, col, value);
  return decode(saved(doc));
}

describe('a JSONL file as a table', () => {
  it('has the keys as its first row, in the order they first come up, and a row for each line', () => {
    const doc = open('{"id":1,"name":"Ann"}\n\n{"name":"Bo","age":30,"id":2}\n  \n');
    expect(rowsOf(doc)).toEqual([
      ['id', 'name', 'age'],
      ['1', 'Ann', ''],
      ['2', 'Bo', '30'],
    ]);
    expect(doc.kind).toBe('csv');
    expect(doc.diagnostics).toEqual([]);
    expect(doc.leadingNoteRows).toBe(0);
  });

  it('shows strings as their text and every other value as the file writes it', () => {
    const line = String.raw`{"s":"a \"b\", \u3042\n\ud83d\ude00\/","n":-1.50E+3,"big":12345678901234567890,"t":true,"z":null,"o":{"k": [1, "x"]},"a":[ ],"e":"","half":"\ud800x"}`;
    expect(rowsOf(open(line))[1]).toEqual([
      'a "b", あ\n😀/',
      '-1.50E+3',
      '12345678901234567890',
      'true',
      '',
      '{"k": [1, "x"]}',
      '[ ]',
      '',
      '\ufffdx',
    ]);
  });

  it('keeps keys and text that look like CSV syntax or notes as they are', () => {
    const doc = open('{"#a,b":" x ","\\"q\\"":"=1+1","":"\\u0009"}\n{"#a,b":"1\\r\\n2"}');
    expect(rowsOf(doc)).toEqual([
      ['#a,b', '"q"', ''],
      [' x ', '=1+1', '\t'],
      ['1\r\n2', '', ''],
    ]);
  });

  it('takes the last value of a key that a line has twice', () => {
    expect(rowsOf(open('{"a":1,"b":2,"a":3}'))[1]).toEqual(['3', '2']);
    expect(edited('{"a":1,"b":2,"a":3}', 1, 0, '4')).toBe('{"a":1,"b":2,"a":4}');
  });

  it('knows the BOM and the line endings of the file', () => {
    const doc = open('\ufeff{"a":1}\r\n{"a":2}\n{"a":3}');
    expect(doc.lineEndings).toEqual({ crlf: 1, lf: 1, cr: 0 });
    expect(doc.hasFinalNewline).toBe(false);
    expect(doc.bomLength).toBe(3);
    expect(doc.encoding).toBe('utf-8');
  });

  it('says why a file cannot be one', () => {
    expect(problemOf('{"a":1}\n\n[1,2]\n')).toEqual({ kind: 'line', line: 3 });
    expect(problemOf('{"a":1}\n{"a":}\n')).toEqual({ kind: 'line', line: 2 });
    expect(problemOf('{\n"a":1\n}\n')).toEqual({ kind: 'line', line: 1 });
    expect(problemOf(`{"a":${'['.repeat(600)}${']'.repeat(600)}}`)).toEqual({ kind: 'line', line: 1 });
    expect(problemOf('')).toEqual({ kind: 'empty' });
    expect(problemOf('\n \n{}\n')).toEqual({ kind: 'empty' });
    expect(problemOf(enc('{"a":"あ"}\n', 'shift_jis'))).toEqual({ kind: 'encoding' });
  });

  it('refuses a table with more cells than an import may make', () => {
    const lines = Array.from({ length: 4600 }, (_, i) => `{"k${i}":1}`).join('\n');
    expect(problemOf(lines)).toEqual({ kind: 'tooLarge' });
  });

  it('reads as an object exactly the lines JSON.parse does, with the same values', async () => {
    const piece = fc.constantFrom(
      ...['{', '}', '[', ']', ':', ',', '"', '\\', '\\u00e9', '\\u12', 'true', 'null', 'x', ' ', '\t'],
      ...['0', '01', '-', '1', '.5', 'e3', '"a"', '"b":', '"é"', '{"a":1}', '\u0001'],
    );
    const broken = fc.array(piece, { maxLength: 12 }).map((parts) => `{${parts.join('')}}`);
    const valid = fc
      .dictionary(fc.string({ unit: 'binary', maxLength: 4 }), fc.jsonValue(), { minKeys: 1, maxKeys: 5 })
      .map((value) => JSON.stringify(value));
    await fc.assert(
      fc.property(fc.oneof(broken, valid), (line) => {
        let expected: Record<string, unknown> | null = null;
        try {
          expected = JSON.parse(line) as Record<string, unknown>;
        } catch {
          // not JSON
        }
        const read = LosslessDocument.fromRecords(utf8(line), 'jsonl');
        if (expected === null || Object.keys(expected).length === 0) {
          expect(read.ok).toBe(false);
          return;
        }
        if (!read.ok) throw new Error(line);
        const { doc } = read;
        expect(doc.columnCount).toBe(Object.keys(expected).length);
        for (let col = 0; col < doc.columnCount; col++) {
          const value = Object.getOwnPropertyDescriptor(expected, doc.jsonl!.keys[col])!.value as unknown;
          const shown = doc.getValue(1, col);
          // As in a CSV cell: half a surrogate pair shows as U+FFFD, and a BOM in front as nothing.
          if (typeof value === 'string') expect(shown).toBe(new TextDecoder().decode(utf8(value)));
          else if (value === null) expect(shown).toBe('');
          else expect(JSON.parse(shown)).toEqual(value);
        }
      }),
      { numRuns: 1500 },
    );
  });
});

describe('saving a JSONL file', () => {
  const FILE =
    '\ufeff{ "id": 1, "name": "Ann", "tags": ["x", "y"] }\r\n\r\n{"name":"Bo",  "id":2.0,"ok":true}\n{"id":null}';

  it('writes the same bytes when nothing was edited', () => {
    const bytes = utf8(FILE);
    expect(saved(open(bytes))).toBe(bytes);
  });

  it('changes only the edited value, with every other byte kept', () => {
    const doc = open(FILE);
    doc.setValue(2, 1, 'B "o"\n');
    expect(decode(saved(doc))).toBe(FILE.replace('"Bo"', String.raw`"B \"o\"\n"`));
    expect(saveEffect(doc, KEEP_SAVE_OPTIONS)).toMatchObject({ editedCells: 1, uneditedBytesKept: true });
  });

  it('keeps the type of a value while the new text fits it', () => {
    const file = '{"n":1,"s":"1","b":true,"o":{"a":1}}';
    expect(edited(file, 1, 0, '2.50')).toBe('{"n":2.50,"s":"1","b":true,"o":{"a":1}}');
    expect(edited(file, 1, 1, '2')).toBe('{"n":1,"s":"2","b":true,"o":{"a":1}}');
    expect(edited(file, 1, 2, 'FALSE')).toBe('{"n":1,"s":"1","b":false,"o":{"a":1}}');
    expect(edited(file, 1, 3, '[1,\n  2]')).toBe('{"n":1,"s":"1","b":true,"o":[1, 2]}');
  });

  it('writes text where the new value does not fit, and names those cells first', () => {
    const doc = open('{"n":1,"s":"1","b":true,"o":{"a":1}}\n{"n":2}\n');
    doc.setValue(1, 0, '1,000');
    doc.setValue(1, 1, 'text');
    doc.setValue(1, 3, '{"a":');
    doc.setValue(2, 0, '3');
    doc.setValue(2, 1, '007');
    expect(doc.listJsonlTypeChanges()).toEqual([
      { row: 1, col: 0 },
      { row: 1, col: 3 },
    ]);
    expect(decode(saved(doc))).toBe('{"n":"1,000","s":"text","b":true,"o":"{\\"a\\":"}\n{"n":3,"s":"007"}\n');
  });

  it('empties text to "" and any other value to null', () => {
    const doc = open('{"n":1,"s":"x","b":true,"o":[1]}');
    for (let col = 0; col < 4; col++) doc.setValue(1, col, '');
    expect(doc.listJsonlTypeChanges()).toEqual([]);
    expect(decode(saved(doc))).toBe('{"n":null,"s":"","b":null,"o":null}');
  });

  it('gives null and missing values the type of their column', () => {
    const file = '{"n":1,"s":"x","m":1}\n{"n":null,"m":"a"}\n{}\n';
    expect(edited(file, 2, 0, '5')).toContain('\n{"n":5,"m":"a"}\n');
    expect(edited(file, 2, 0, 'five')).toContain('\n{"n":"five","m":"a"}\n');
    expect(edited(file, 2, 1, '5')).toContain('\n{"n":null,"m":"a","s":"5"}\n');
    // The column has text somewhere, so a number is text there too.
    expect(edited(file, 3, 2, '5')).toBe('{"n":1,"s":"x","m":1}\n{"n":null,"m":"a"}\n{"m":"5"}\n');
  });

  it('adds a missing key as the line is spaced', () => {
    expect(edited('{ "a": 1 }\n{ "a": 1, "b": 2 }\n', 1, 1, '3')).toBe(
      '{ "a": 1, "b": 3 }\n{ "a": 1, "b": 2 }\n',
    );
    expect(edited('{"a" : 1 ,"b" : 2}\n{"c":"x"}\n', 1, 2, 'y')).toBe(
      '{"a" : 1 ,"b" : 2 ,"c" : "y"}\n{"c":"x"}\n',
    );
  });

  it('writes other characters than ASCII as escapes where the file does', () => {
    expect(edited(String.raw`{"a":"\u3042"}`, 1, 0, 'é😀')).toBe(String.raw`{"a":"\u00e9\ud83d\ude00"}`);
    expect(edited('{"a":"あ\\u3042"}', 1, 0, 'い')).toBe('{"a":"い"}');
    expect(edited('{"a":"b\\n"}', 1, 0, 'い')).toBe('{"a":"い"}');
  });

  it('leaves out the lines of deleted rows', () => {
    const doc = open(FILE);
    doc.deleteRecords(Uint32Array.of(2));
    doc.setValue(2, 0, '9');
    expect(decode(saved(doc))).toBe('\ufeff{ "id": 1, "name": "Ann", "tags": ["x", "y"] }\r\n\r\n{"id":9}');
    const last = open('{"a":1}\r\n{"a":2}');
    last.deleteRecords(Uint32Array.of(2));
    expect(decode(saved(last))).toBe('{"a":1}');
    const all = open('{"a":1}\n');
    all.deleteRecords(Uint32Array.of(1));
    expect(decode(saved(all))).toBe('');
  });

  it('reads the saved file with the same columns, even one whose key is gone', () => {
    const doc = open('{"b":1}\n{"a":2,"b":3}\n');
    doc.deleteRecords(Uint32Array.of(1));
    const again = savedDocument(doc, saved(doc)).doc;
    expect(rowsOf(again)).toEqual([
      ['b', 'a'],
      ['3', '2'],
    ]);
    // The deleted line is kept for Undo, so the one that is left is still the second.
    again.deleteRecords(Uint32Array.of(2));
    expect(rowsOf(savedDocument(again, saved(again)).doc)).toEqual([['b', 'a']]);
  });

  it('gives the saved file the values the table shows, whatever was edited', async () => {
    const value = fc.oneof(
      fc.constantFrom('', '1', '-0.5', 'true', '{"a":1}', '[', '007', ' 5 ', 'null'),
      fc.string({ unit: 'grapheme', maxLength: 6 }),
    );
    const object = fc.dictionary(fc.constantFrom('a', 'b', 'c', 'あ'), fc.jsonValue({ maxDepth: 1 }), {
      minKeys: 1,
    });
    await fc.assert(
      fc.property(
        fc.array(object, { minLength: 1, maxLength: 6 }),
        fc.array(fc.tuple(fc.nat(), fc.nat(), value), { maxLength: 6 }),
        (objects, edits) => {
          const doc = open(objects.map((o) => JSON.stringify(o)).join('\n'));
          for (const [row, col, text] of edits) {
            doc.setValue(1 + (row % objects.length), col % doc.columnCount, text);
          }
          const shown = rowsOf(doc);
          const again = rowsOf(savedDocument(doc, saved(doc)).doc);
          shown.forEach((cells, r) =>
            cells.forEach((text, c) => {
              const back = again[r][c];
              // A number, a word or a nested value is written without the blanks around it.
              if (back !== text) expect(back.toLowerCase()).toBe(text.trim().toLowerCase());
            }),
          );
        },
      ),
      { numRuns: 400 },
    );
  });
});

describe('nestedJson', () => {
  it('takes one object or array, and puts it on one line', () => {
    expect(nestedJson('{"a":\r\n [1]}')).toBe('{"a": [1]}');
    for (const text of ['', '1', '"a"', '[1] [2]', '{a:1}']) expect(nestedJson(text)).toBeNull();
    expect(nestedJson(decode(concat(utf8('['), utf8(']'))))).toBe('[]');
  });
});
