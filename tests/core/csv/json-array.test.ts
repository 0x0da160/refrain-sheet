// SPDX-License-Identifier: MIT
/**
 * A JSON file that holds one array of objects, as a table and back
 * (`src/core/csv/jsonl.ts`): what it shows, that a save changes only the
 * edited values and the deleted objects, and what is refused.
 */
import { describe, expect, it } from 'vitest';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { jsonToJsonl } from '../../../src/core/interchange/jsonl-export';
import { savedDocument } from '../../../src/core/csv/saved-document';
import { deleteRows, enc, saved, utf8 } from '../../support/helpers';

const SHOP = `[
  {
    "id": 1,
    "name": "Ann",
    "price": 1.50,
    "tags": [
      "a",
      "b  c"
    ],
    "at": { "city": "Kofu" }
  },
  {
    "id": 12345678901234567890,
    "name": "\\u5927",
    "open": false
  },
  { "id": 3, "note": null }
]
`;

function open(json: string | Uint8Array): LosslessDocument {
  const read = LosslessDocument.fromRecords(typeof json === 'string' ? utf8(json) : json, 'json');
  if (!read.ok) {
    throw new Error(`not a table: ${JSON.stringify(read.problem)}`);
  }
  return read.doc;
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function rowsOf(doc: LosslessDocument): string[][] {
  return Array.from({ length: doc.rowCount }, (_, row) =>
    Array.from({ length: doc.columnCount }, (__, col) => doc.getValue(row, col)),
  );
}

/** Set a cell by its key, saving nothing. */
function set(doc: LosslessDocument, row: number, key: string, value: string): void {
  doc.setValue(row, doc.jsonl!.keys.indexOf(key), value);
}

describe('a JSON array as a table', () => {
  it('shows a row for each object and values as they are written, nested ones on one line', () => {
    expect(rowsOf(open(SHOP))).toEqual([
      ['id', 'name', 'price', 'tags', 'at', 'open', 'note'],
      ['1', 'Ann', '1.50', '[ "a", "b  c" ]', '{ "city": "Kofu" }', '', ''],
      ['12345678901234567890', '大', '', '', '', 'false', ''],
      ['3', '', '', '', '', '', ''],
    ]);
  });

  it('gives back the same bytes with no edit, also with a BOM and CRLF', () => {
    for (const json of [SHOP, `\ufeff${SHOP.replaceAll('\n', '\r\n')}`, '[{"a":1}]']) {
      expect(saved(open(json))).toEqual(utf8(json));
    }
    expect(open(SHOP.replaceAll('\n', '\r\n')).lineEndings).toMatchObject({
      lf: 0,
      crlf: SHOP.split('\n').length - 1,
    });
  });

  it.each([
    ['a text', 1, 'name', 'An"n', ['"Ann"', '"An\\"n"']],
    ['a number', 1, 'price', '2.00', ['1.50', '2.00']],
    ['a nested value', 1, 'at', '{ "city": "Ueda" }', ['"Kofu"', '"Ueda"']],
    ['true or false', 2, 'open', 'TRUE', ['false', 'true']],
    ['a number emptied', 1, 'price', '', ['1.50', 'null']],
    ['text in a file that escapes it', 2, 'name', '小', ['\\u5927', '\\u5c0f']],
    // A key the object did not have goes last, on a line of its own like the others.
    ['a new key', 2, 'price', '3', ['"open": false', '"open": false,\n    "price": 3']],
    ['a new key on one line', 3, 'name', 'Cy', ['"note": null', '"note": null, "name": "Cy"']],
  ])('changes %s and nothing else', (_what, row, key, value, [before, after]) => {
    const doc = open(SHOP);
    set(doc, row, key, value);
    expect(text(saved(doc))).toBe(SHOP.replace(before, after));
  });

  it('adds a key to an object of one key as the object is laid out', () => {
    const doc = open('[\n  {\n    "a": 1\n  },\n  {},\n  { "b": 2 }\n]');
    set(doc, 1, 'b', '3');
    set(doc, 2, 'b', '4');
    expect(text(saved(doc))).toBe('[\n  {\n    "a": 1,\n    "b": 3\n  },\n  {"b":4},\n  { "b": 2 }\n]');
  });

  it.each([
    [[1], '[\n  2,\n  3\n]'],
    [[2], '[\n  1,\n  3\n]'],
    [[3], '[\n  1,\n  2\n]'],
    [[2, 3], '[\n  1\n]'],
    [[1, 3], '[\n  2\n]'],
    [[1, 2, 3], '[\n]'],
  ])('deleting rows %j leaves no comma behind', (rows, left) => {
    const json = '[\n  1,\n  2,\n  3\n]'.replace(/\d/g, '{ "n": $& }');
    const doc = open(json);
    deleteRows(doc, rows);
    const bytes = saved(doc);
    expect(text(bytes)).toBe(left.replace(/\d/g, '{ "n": $& }'));
    // The file goes on as the table it was, its key still there without a row.
    expect(rowsOf(savedDocument(doc, bytes).doc)).toEqual(rowsOf(doc));
  });

  it('writes an edit in the object before deleted ones', () => {
    const doc = open('[{"n":1},{"n":2},{"n":3}]');
    set(doc, 2, 'n', '20');
    deleteRows(doc, [3]);
    expect(text(saved(doc))).toBe('[{"n":1},{"n":20}]');
  });

  it('keeps every other byte in arrays of all kinds, whatever is edited and deleted', () => {
    let seed = 7;
    const random = (below: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % below;
    };
    const pick = <T>(from: readonly T[]): T => from[random(from.length)];
    const space = (): string => pick(['', ' ', '\n', '\n  ', '\r\n\t', '  ']);
    const values = ['1', '-2.50', '"x"', '"a,b\\n"', 'true', 'null', '[1,\n 2]', '{"k":"}],"}', '""'];
    for (let round = 0; round < 300; round++) {
      const objects = Array.from({ length: 1 + random(6) }, () => {
        const keys = ['a', 'b', 'c'].filter(() => random(3) > 0);
        const members = keys.map((key) => `${space()}"${key}"${space()}:${space()}${pick(values)}${space()}`);
        return `{${members.length > 0 ? members.join(',') : space()}}`;
      });
      objects.push('{"a":0,"b":0,"c":0}');
      const json = `${space()}[${space()}${objects.join(`${space()},${space()}`)}${space()}]${space()}`;
      const doc = open(json);
      const gone = objects.map((_, i) => i).filter(() => random(4) === 0);
      const edited = objects.map((_, i) => i).filter((i) => !gone.includes(i) && random(3) === 0);
      for (const i of edited) set(doc, i + 1, 'a', 'new text');
      if (gone.length > 0) {
        deleteRows(
          doc,
          gone.map((i) => i + 1),
        );
      }
      const bytes = text(saved(doc));
      const kept = objects.map((_, i) => i).filter((i) => !gone.includes(i));
      const expected = kept.map((i) => {
        const object = JSON.parse(objects[i]) as Record<string, unknown>;
        return edited.includes(i) ? { ...object, a: 'new text' } : object;
      });
      expect(JSON.parse(bytes)).toEqual(expected);
      for (const i of kept) {
        if (!edited.includes(i)) expect(bytes).toContain(objects[i]);
      }
    }
  });
});

describe('a JSON file that is no such array', () => {
  it.each([
    ['an object', '{"items":[]}', { kind: 'notArray' }],
    ['nothing', '', { kind: 'notArray' }],
    ['an empty array', '[ ]', { kind: 'empty' }],
    ['a list of numbers', '[\n  1, 2\n]', { kind: 'notObject', line: 2 }],
    ['a list of lists', '[["a"]]', { kind: 'notObject', line: 1 }],
    ['an unclosed array', '[\n  {"a":1}\n', { kind: 'syntax', line: 3 }],
    ['an unclosed object', '[\n  {"a":1,\n', { kind: 'syntax', line: 3 }],
    ['a comma too many', '[\n  {"a":1},\n]', { kind: 'syntax', line: 3 }],
    ['a comma missing', '[\n  {"a":1}\n  {"a":2}\n]', { kind: 'syntax', line: 3 }],
    ['a text without quotes', '[{"a":x}]', { kind: 'syntax', line: 1 }],
    ['something after the array', '[{"a":1}]\n\nend', { kind: 'syntax', line: 3 }],
  ])('refuses %s', (_what, json, problem) => {
    expect(LosslessDocument.fromRecords(utf8(json), 'json')).toEqual({ ok: false, problem });
  });

  it('refuses another encoding', () => {
    const read = LosslessDocument.fromRecords(enc('[{"a":"日本"}]', 'shift_jis'), 'json');
    expect(read).toEqual({ ok: false, problem: { kind: 'encoding' } });
  });
});

it('writes the objects one to a line as JSON Lines, values untouched', () => {
  expect(
    text(jsonToJsonl(utf8('[\n  {\n    "a": 1.50,\n    "b": [\n      1\n    ]\n  },\n  {"a": 2}\n]'))),
  ).toBe('{ "a": 1.50, "b": [ 1 ] }\n{"a": 2}\n');
});
