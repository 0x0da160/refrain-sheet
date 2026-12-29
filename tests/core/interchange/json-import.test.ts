// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parseJsonWorkbook } from '../../../src/core/interchange/json-import';
import { buildJsonExport } from '../../../src/core/interchange/json-export';
import { RsfDocument } from '../../../src/core/rsf/document';

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe('parseJsonWorkbook: round trip with this app’s own export', () => {
  it('reads back a table produced by buildJsonExport', () => {
    const rows = [
      ['a', 'b'],
      ['1', 'hello'],
      ['2', 'world'],
    ];
    const result = parseJsonWorkbook(buildJsonExport(rows));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.columnCount).toBe(2);
    expect(result.rows).toEqual(rows);
  });

  it('round-trips TRUE/FALSE and blank cells through export and back', () => {
    const rows = [
      ['flag', 'note'],
      ['TRUE', ''],
      ['FALSE', 'x'],
    ];
    const result = parseJsonWorkbook(buildJsonExport(rows));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toEqual(rows);
  });
});

describe('parseJsonWorkbook: flat array-of-objects shape', () => {
  it('reads a simple array of flat objects into a dense grid, the keys in row 1', () => {
    const result = parseJsonWorkbook(
      bytesOf(
        JSON.stringify([
          { a: 1, b: 'x' },
          { a: 2, b: 'y' },
        ]),
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.columnCount).toBe(2);
    expect(result.rows).toEqual([
      ['a', 'b'],
      ['1', 'x'],
      ['2', 'y'],
    ]);
  });

  it('uses the union of every object’s keys, in first-seen order, as columns', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([{ a: 1 }, { b: 2 }, { a: 3, c: 4 }])));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.columnCount).toBe(3);
    expect(result.rows).toEqual([
      ['a', 'b', 'c'],
      ['1', '', ''],
      ['', '2', ''],
      ['3', '', '4'],
    ]);
  });

  it('converts booleans to TRUE/FALSE and null to a blank cell, matching XLSX import', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([{ a: true, b: false, c: null }])));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.slice(1)).toEqual([['TRUE', 'FALSE', '']]);
  });

  it('converts numbers to their plain decimal text', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([{ a: 42 }, { a: -3.5 }])));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.slice(1)).toEqual([['42'], ['-3.5']]);
  });
});

/** What the grid shows for the first column under its key, as an RSF worksheet calculates it. */
function shown(json: string): string[] {
  const result = parseJsonWorkbook(bytesOf(json));
  if (!result.ok) throw new Error(result.error);
  const doc = RsfDocument.fromValues('t.rsf', ',', result.rows, result.columnCount, 'Sheet1', 'en');
  return result.rows.slice(1).map((_, i) => doc.getDisplayValue(i + 1, 0));
}

describe('parseJsonWorkbook: a cell shows what the file has', () => {
  it('keeps every digit of a long whole number', () => {
    const digits = ['1234567890123456', '9007199254740993', '-12345678901234567890'];
    expect(shown(`[${digits.map((n) => `{"id":${n}}`).join(',')}]`)).toEqual(digits);
  });

  it('keeps a string that a cell would read as another number, or as a formula', () => {
    const texts = ['00123', '1234567890123456', '1e3', '+81', '0.12345678901234567', '=1+2', 'say "hi"'];
    expect(shown(JSON.stringify(texts.map((id) => ({ id }))))).toEqual(texts);
  });

  it('keeps a number in quotes a number, so that it can be added up', () => {
    const result = parseJsonWorkbook(bytesOf('[{"price":"120"},{"price":"-1.5"},{"price":"2.50"}]'));
    expect(result.ok && result.rows.slice(1)).toEqual([['120'], ['-1.5'], ['2.50']]);
  });

  it('keeps a number too large for a number as its text', () => {
    expect(shown('[{"n":1e400}]')).toEqual(['1e400']);
  });

  it('keeps the columns in the order of the file, also for keys that are numbers', () => {
    const result = parseJsonWorkbook(bytesOf('[{"name":"a","2026":1,"2025":2}]'));
    expect(result).toEqual({
      ok: true,
      rows: [
        ['name', '2026', '2025'],
        ['a', '1', '2'],
      ],
      columnCount: 3,
    });
  });

  it('reads escapes, and brackets and commas inside a string', () => {
    const texts = ['a\\', '"', '}, {', '[x]: y', 'line\nbreak', 'é漢'];
    expect(
      shown(
        JSON.stringify(
          texts.map((v) => ({ v })),
          null,
          2,
        ),
      ),
    ).toEqual(texts);
    expect(shown('[{"\\u0061\\"":"\\u6f22\\/"}]')).toEqual(['漢/']);
  });

  it('takes the last value of a key written twice in one object, and refuses one that is nested', () => {
    expect(shown('[{"a":1,"a":2}]')).toEqual(['2']);
    for (const nested of ['{"b":1}', '{}', '[1,2]', '[]']) {
      const result = parseJsonWorkbook(bytesOf(`[{"a":${nested},"a":1}]`));
      expect(result).toEqual({ ok: false, error: 'not-flat-object' });
    }
  });

  it('leaves a blank row for an object with no keys', () => {
    const result = parseJsonWorkbook(bytesOf('[{},{"a":1},{ }]'));
    expect(result.ok && result.rows).toEqual([['a'], [''], ['1'], ['']]);
  });

  it('refuses more cells than a workbook holds', () => {
    const sparse = Array.from({ length: 5000 }, (_, i) => `{"k${i}":1}`).join(',');
    expect(parseJsonWorkbook(bytesOf(`[${sparse}]`))).toEqual({ ok: false, error: 'too-large' });
  });
});

describe('parseJsonWorkbook: malformed or unsupported input is rejected, never partially imported', () => {
  it('rejects bytes that are not valid JSON at all', () => {
    const result = parseJsonWorkbook(bytesOf('not json'));
    expect(result).toEqual({ ok: false, error: 'invalid-json' });
  });

  it('rejects a top-level JSON object instead of an array', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify({ a: 1 })));
    expect(result).toEqual({ ok: false, error: 'not-an-array' });
  });

  it('rejects a top-level array of primitives', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([1, 2, 3])));
    expect(result).toEqual({ ok: false, error: 'not-flat-object' });
  });

  it('rejects an empty array', () => {
    const result = parseJsonWorkbook(bytesOf('[]'));
    expect(result).toEqual({ ok: false, error: 'empty-array' });
  });

  it('rejects an element that is itself an array', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([[1, 2]])));
    expect(result).toEqual({ ok: false, error: 'not-flat-object' });
  });

  it('rejects a null element', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([null])));
    expect(result).toEqual({ ok: false, error: 'not-flat-object' });
  });

  it('rejects a nested object as a property value', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([{ a: { nested: true } }])));
    expect(result).toEqual({ ok: false, error: 'not-flat-object' });
  });

  it('rejects an array as a property value', () => {
    const result = parseJsonWorkbook(bytesOf(JSON.stringify([{ a: [1, 2] }])));
    expect(result).toEqual({ ok: false, error: 'not-flat-object' });
  });
});
