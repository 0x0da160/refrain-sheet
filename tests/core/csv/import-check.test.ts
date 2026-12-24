// SPDX-License-Identifier: MIT
/**
 * Check Import (`src/core/csv/import-check.ts`): a CSV file checked against
 * a check sheet, never changing it. File rules are checked once, column
 * rules and the key on every data row, and every failing cell is counted.
 */
import { describe, expect, it } from 'vitest';
import type { CheckColumnRule, CsvCheckSheet } from '../../../src/core/csv/check';
import { lookUpCheckColumns } from '../../../src/core/csv/check';
import {
  ImportCheckScan,
  MAX_IMPORT_CHECK_CELLS,
  charCount,
  checkImport,
  halfWidthCount,
  type ImportCheckResult,
} from '../../../src/core/csv/import-check';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { concat, doc, enc } from '../../support/helpers';

function sheet(overrides: Partial<CsvCheckSheet>): CsvCheckSheet {
  return { name: 'x', headerRow: true, file: {}, columns: [], ...overrides };
}

function rule(column: CheckColumnRule['column'], rules: Partial<CheckColumnRule>): CheckColumnRule {
  return { column, required: false, unique: false, ...rules };
}

/** Each column the sheet names, at the place the lookup found it. */
function found(check: CsvCheckSheet, source: LosslessDocument): Map<string, number> {
  const headings = Array.from({ length: source.columnCount }, (_, col) =>
    source.rowCount > 0 && col < source.fieldCount(0) ? source.getValue(0, col) : '',
  );
  const map = new Map<string, number>();
  for (const lookup of lookUpCheckColumns(check, headings)) {
    if (lookup.status === 'found') {
      map.set(lookup.key, lookup.index);
    }
  }
  return map;
}

function run(check: CsvCheckSheet, source: LosslessDocument): ImportCheckResult {
  return checkImport(source, check, found(check, source));
}

/** Each failing cell as `kind row,col`, for compact expectations. */
function cells(result: ImportCheckResult): string[] {
  return result.failures.flatMap((failure) =>
    failure.cells.map((cell) => `${failure.kind} ${cell.row},${cell.col}`),
  );
}

describe('counting', () => {
  it('counts characters as code points', () => {
    expect(charCount('abc')).toBe(3);
    expect(charCount('𠮷野家')).toBe(3);
    expect(charCount('😀😀')).toBe(2);
    expect(charCount('\ud800x')).toBe(2);
  });

  it('counts half-width columns: one for ASCII and half-width katakana, two for anything else', () => {
    expect(halfWidthCount('ABC 123')).toBe(7);
    expect(halfWidthCount('ｶﾞｲﾄﾞ')).toBe(5);
    expect(halfWidthCount('山田')).toBe(4);
    expect(halfWidthCount('①é😀')).toBe(6);
  });
});

describe('the file rules', () => {
  it('pass a file that meets them all', () => {
    const source = doc(concat(enc('id,name\r\n1,山田\r\n', 'shift_jis')), { encoding: 'shift_jis' });
    const check = sheet({
      file: {
        encoding: 'shift_jis',
        bom: false,
        lineEndings: 'crlf',
        delimiter: ',',
        headings: { names: ['id', 'name'], match: 'exact' },
        columnCount: 2,
        rows: { min: 1, max: 1 },
      },
    });
    expect(run(check, source)).toEqual({ file: [], failures: [], stoppedRegex: [] });
  });

  it('find another encoding, a byte order mark, other line endings and another delimiter', () => {
    const source = doc('\uFEFFid;name\n1;a\r\n2;b\n');
    const check = sheet({
      file: { encoding: 'shift_jis', bom: false, lineEndings: 'crlf', delimiter: ',' },
    });
    expect(run(check, source).file).toEqual([
      { kind: 'encoding', expected: 'shift_jis', actual: 'utf-8' },
      { kind: 'bom', expected: false },
      { kind: 'lineEndings', expected: 'crlf', others: 2 },
      { kind: 'delimiter', expected: ',', actual: ';' },
    ]);
    expect(run(sheet({ file: { bom: true } }), doc('a\n1\n')).file).toEqual([
      { kind: 'bom', expected: true },
    ]);
  });

  it('compare headings exactly, in any order, or as a subset, ignoring the spaces around them', () => {
    const source = doc('id, name ,price\n1,a,2\n');
    const names = (list: string[], match: 'exact' | 'anyOrder' | 'subset') =>
      run(sheet({ file: { headings: { names: list, match } } }), source).file;
    expect(names(['id', 'name', 'price'], 'exact')).toEqual([]);
    expect(names(['id', 'price', 'name'], 'exact')).toEqual([
      { kind: 'headings', missing: [], unknown: [], repeated: [], outOfOrder: true },
    ]);
    expect(names(['id', 'price', 'name'], 'anyOrder')).toEqual([]);
    expect(names(['id', 'name', 'price', 'tax'], 'anyOrder')).toEqual([
      { kind: 'headings', missing: ['tax'], unknown: [], repeated: [], outOfOrder: false },
    ]);
    expect(names(['id', 'name', 'price', 'tax'], 'subset')).toEqual([]);
    expect(names(['id', 'name'], 'subset')).toEqual([
      { kind: 'headings', missing: [], unknown: ['price'], repeated: [], outOfOrder: false },
    ]);
    const twice = doc('id,id,ﾅﾏｴ\n');
    expect(
      run(sheet({ file: { headings: { names: ['id', 'name'], match: 'subset' } } }), twice).file,
    ).toEqual([{ kind: 'headings', missing: [], unknown: ['ﾅﾏｴ'], repeated: ['id'], outOfOrder: false }]);
  });

  it('do not compare headings without a header row', () => {
    const check = sheet({ headerRow: false, file: { headings: { names: ['x'], match: 'exact' } } });
    expect(run(check, doc('a,b\n')).file).toEqual([]);
  });

  it('count data rows without the header row, and list the rows with another number of fields', () => {
    const source = doc('a,b\n1,2\n3\n4,5,6\n');
    expect(run(sheet({ file: { rows: { max: 2 } } }), source).file).toEqual([
      { kind: 'rows', count: 3, max: 2 },
    ]);
    expect(run(sheet({ headerRow: false, file: { rows: { min: 5 } } }), source).file).toEqual([
      { kind: 'rows', count: 4, min: 5 },
    ]);
    expect(run(sheet({ file: { columnCount: 2 } }), source).file).toEqual([
      { kind: 'columnCount', expected: 2, count: 2, rows: [2, 3] },
    ]);
  });

  it('report a column the check sheet names that the file does not have, and skip its rules', () => {
    const source = doc('id,name\n,a\n');
    const check = sheet({
      key: [{ heading: 'code' }],
      columns: [rule({ heading: 'id' }, { required: true }), rule({ index: 5 }, { required: true })],
    });
    const result = run(check, source);
    expect(result.file).toEqual([
      { kind: 'column', column: { heading: 'code' } },
      { kind: 'column', column: { index: 5 } },
    ]);
    expect(cells(result)).toEqual(['required 1,0']);
  });
});

describe('the column rules', () => {
  const one = (rules: Partial<CheckColumnRule>, text: string, file: CsvCheckSheet['file'] = {}) =>
    run(sheet({ file, columns: [rule({ heading: 'v' }, rules)] }), doc(text));

  it('need a value that is not only spaces, and let every other rule pass an empty value', () => {
    const result = one({ required: true, maxChars: 1, format: { kind: 'digits' } }, 'v\n\n" "\n　\n12\n');
    expect(cells(result)).toEqual(['required 1,0', 'required 2,0', 'required 3,0', 'maxChars 4,0']);
  });

  it('find a repeated value, naming the row it first appeared in', () => {
    const result = one({ unique: true }, 'v\nA\nB\nA\n\n\nA\n');
    expect(result.failures).toEqual([
      {
        kind: 'unique',
        columnRule: 0,
        col: 0,
        count: 2,
        cells: [
          { row: 3, col: 0, detail: { kind: 'unique', firstRow: 1 } },
          { row: 6, col: 0, detail: { kind: 'unique', firstRow: 1 } },
        ],
      },
    ]);
  });

  it('count characters, half-width columns and bytes in the check sheet encoding', () => {
    const text = 'v\nabcd\n山田太郎\nｶﾅｶﾅ\n';
    expect(cells(one({ maxChars: 3 }, text))).toEqual(['maxChars 1,0', 'maxChars 2,0', 'maxChars 3,0']);
    const width = one({ maxWidth: 6 }, text);
    expect(width.failures[0].cells).toEqual([
      { row: 2, col: 0, detail: { kind: 'maxWidth', count: 8, max: 6 } },
    ]);
    const sjis = one({ maxBytes: 6 }, text, { encoding: 'shift_jis' });
    expect(sjis.failures[0].cells).toEqual([
      { row: 2, col: 0, detail: { kind: 'maxBytes', count: 8, max: 6 } },
    ]);
    const eucjp = one({ maxBytes: 6 }, text, { encoding: 'euc-jp' });
    expect(eucjp.failures[0].cells.map((cell) => cell.detail)).toEqual([
      { kind: 'maxBytes', count: 8, max: 6 },
      { kind: 'maxBytes', count: 8, max: 6 },
    ]);
    const utf8 = one({ maxBytes: 6 }, text, { encoding: 'utf-8' });
    expect(utf8.failures[0].cells.map((cell) => cell.detail)).toEqual([
      { kind: 'maxBytes', count: 12, max: 6 },
      { kind: 'maxBytes', count: 12, max: 6 },
    ]);
  });

  it('refuse each chosen kind of character, a character counting for every kind it fits', () => {
    const result = one({ refuse: ['unrepresentable', 'halfwidthKana'] }, 'v\nｶﾅ\nx\u200by\n①\n', {
      encoding: 'shift_jis',
    });
    expect(result.failures[0].cells).toEqual([
      { row: 1, col: 0, detail: { kind: 'refuse', groups: [{ kind: 'halfwidthKana', chars: ['ｶ', 'ﾅ'] }] } },
      {
        row: 2,
        col: 0,
        detail: { kind: 'refuse', groups: [{ kind: 'unrepresentable', chars: ['\u200b'] }] },
      },
    ]);
  });

  it('do not count a character the file encoding cannot hold in a cell a save writes back as it was', () => {
    const source = doc(enc('v\n①\n', 'shift_jis'), { encoding: 'shift_jis' });
    const check = sheet({
      file: { encoding: 'shift_jis' },
      columns: [rule({ heading: 'v' }, { refuse: ['unrepresentable', 'vendor'] })],
    });
    expect(run(check, source).failures[0].cells[0].detail).toEqual({
      kind: 'refuse',
      groups: [{ kind: 'vendor', chars: ['①'] }],
    });
    source.setValue(1, 0, '😀');
    expect(run(check, source).failures[0].cells[0].detail).toEqual({
      kind: 'refuse',
      groups: [{ kind: 'unrepresentable', chars: ['😀'] }],
    });
  });

  it('take digits with an exact or a maximum length, and only half-width digits', () => {
    const text = 'v\n0123\n123\n０１２３\n12a4\n';
    expect(cells(one({ format: { kind: 'digits', length: 4 } }, text))).toEqual([
      'format 2,0',
      'format 3,0',
      'format 4,0',
    ]);
    expect(cells(one({ format: { kind: 'digits', maxLength: 3 } }, text))).toEqual([
      'format 1,0',
      'format 3,0',
      'format 4,0',
    ]);
  });

  it('take numbers with at most the decimals, a minus sign only when allowed, and nothing else', () => {
    const text = 'v\n12\n-3\n1.5\n1.25\n"1,000"\n+4\n.5\n1e3\n';
    expect(cells(one({ format: { kind: 'number', decimals: 0, negative: false } }, text))).toEqual([
      'format 2,0',
      'format 3,0',
      'format 4,0',
      'format 5,0',
      'format 6,0',
      'format 7,0',
      'format 8,0',
    ]);
    expect(cells(one({ format: { kind: 'number', decimals: 1, negative: true } }, text))).toEqual([
      'format 4,0',
      'format 5,0',
      'format 6,0',
      'format 7,0',
      'format 8,0',
    ]);
  });

  it('take real calendar dates in the chosen pattern only', () => {
    const text = 'v\n2024/02/29\n2023/02/29\n2024/2/9\n2024-02-09\n20240209\n2024/13/01\n';
    expect(cells(one({ format: { kind: 'date', pattern: 'yyyy/mm/dd' } }, text))).toEqual([
      'format 2,0',
      'format 3,0',
      'format 4,0',
      'format 5,0',
      'format 6,0',
    ]);
    expect(cells(one({ format: { kind: 'date', pattern: 'yyyy/m/d' } }, text))).toEqual([
      'format 2,0',
      'format 4,0',
      'format 5,0',
      'format 6,0',
    ]);
    expect(cells(one({ format: { kind: 'date', pattern: 'yyyy-mm-dd' } }, text)).length).toBe(5);
    expect(cells(one({ format: { kind: 'date', pattern: 'yyyymmdd' } }, text))).not.toContain('format 5,0');
  });

  it('allow only the listed values, compared exactly', () => {
    expect(cells(one({ allowed: ['売上', '返品'] }, 'v\n売上\n売上 \n返品\nその他\n'))).toEqual([
      'allowed 2,0',
      'allowed 4,0',
    ]);
  });

  it('match the whole value against a regular expression, case sensitive', () => {
    expect(cells(one({ regex: '[A-Z]{2}-\\d+' }, 'v\nAB-12\nab-12\nXAB-12\nAB-12x\n'))).toEqual([
      'regex 2,0',
      'regex 3,0',
      'regex 4,0',
    ]);
    expect(cells(one({ regex: 'a|b' }, 'v\na\nb\nab\n'))).toEqual(['regex 3,0']);
  });

  it('test a pattern that would try every split of a value, and stop one that takes too long', () => {
    const long = 'a'.repeat(3000);
    const nested = one({ regex: '(\\w+\\s?)*' }, `v\n${long}\n${long}!\n`);
    expect(cells(nested)).toEqual(['regex 2,0']);
    expect(nested.stoppedRegex).toEqual([]);
    const endless = one({ regex: '(a+)+\\1?b' }, `v\nx\n${long}\nx\n`);
    expect(cells(endless)).toEqual(['regex 1,0']);
    expect(endless.stoppedRegex).toEqual([0]);
  });

  it('list the rules of a column in a fixed order, and only those that fail', () => {
    const result = one({ required: true, maxChars: 2, allowed: ['ab'] }, 'v\nabc\n\n');
    expect(result.failures.map((failure) => failure.kind)).toEqual(['required', 'maxChars', 'allowed']);
  });

  it('never check row 1 when it holds headings, and check it when it does not', () => {
    const check = (headerRow: boolean) =>
      cells(
        run(
          sheet({ headerRow, columns: [rule({ index: 0 }, { format: { kind: 'digits' } })] }),
          doc('id\n1\n'),
        ),
      );
    expect(check(true)).toEqual([]);
    expect(check(false)).toEqual(['format 0,0']);
  });
});

describe('the key', () => {
  it('finds rows whose key columns repeat another row, and skips rows with an empty key', () => {
    const source = doc('item,sku,name\nA,1,x\nA,2,y\nA,1,z\n,,w\n,,v\nB,,u\nB,,t\n');
    const check = sheet({ key: [{ heading: 'item' }, { heading: 'sku' }] });
    expect(run(check, source).failures).toEqual([
      {
        kind: 'key',
        columnRule: null,
        col: 0,
        count: 2,
        cells: [
          { row: 3, col: 0, detail: { kind: 'key', firstRow: 1 } },
          { row: 7, col: 0, detail: { kind: 'key', firstRow: 6 } },
        ],
      },
    ]);
  });

  it('keeps values apart that would run together', () => {
    const source = doc('a,b\nab,c\na,bc\n');
    expect(run(sheet({ key: [{ index: 0 }, { index: 1 }] }), source).failures).toEqual([]);
  });

  it('comes first, before the column rules', () => {
    const source = doc('id\n1\n1\n');
    const check = sheet({ key: [{ heading: 'id' }], columns: [rule({ heading: 'id' }, { unique: true })] });
    expect(run(check, source).failures.map((failure) => failure.kind)).toEqual(['key', 'unique']);
  });
});

describe('a long check', () => {
  it('lists the first cells of a rule and counts them all', () => {
    const rows = Array.from({ length: MAX_IMPORT_CHECK_CELLS + 5 }, () => '');
    const source = doc(`v\n${rows.map(() => '""').join('\n')}\n`);
    const result = run(sheet({ columns: [rule({ heading: 'v' }, { required: true })] }), source);
    expect(result.failures[0].count).toBe(MAX_IMPORT_CHECK_CELLS + 5);
    expect(result.failures[0].cells).toHaveLength(MAX_IMPORT_CHECK_CELLS);
  });

  it('gives the same result row by row as all at once', () => {
    const source = doc('id,v\n1,a\n1,\n2,ccc\n');
    const check = sheet({
      key: [{ heading: 'id' }],
      file: { columnCount: 2 },
      columns: [rule({ heading: 'v' }, { required: true, maxChars: 2 })],
    });
    const scan = new ImportCheckScan(source, check, found(check, source));
    for (let row = 0; row < source.rowCount; row++) {
      scan.scanRow(row);
    }
    expect(scan.result()).toEqual(run(check, source));
  });
});
