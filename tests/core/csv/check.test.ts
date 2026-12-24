// SPDX-License-Identifier: MIT
/**
 * Check sheets for CSV files (`src/core/csv/check.ts`): the check sheet file
 * is read as untrusted data, so anything unknown, malformed or over a limit
 * refuses the whole file; and a rule's column is found in a file by heading
 * or by position, as steps find theirs, never by a guess.
 */
import { describe, expect, it } from 'vitest';
import {
  CSV_CHECK_FILE_MAX_BYTES,
  CSV_CHECK_FILE_TYPE,
  CSV_CHECK_MAX_COLUMNS,
  CSV_CHECK_MAX_COUNT,
  CSV_CHECK_MAX_DECIMALS,
  CSV_CHECK_MAX_KEY_COLUMNS,
  CSV_CHECK_MAX_VALUES,
  CSV_CHECK_VALUE_MAX,
  lookUpCheckColumns,
  parseCsvCheckFile,
  readCsvCheckSheet,
  serializeCsvCheckSheet,
  type CsvCheckSheet,
} from '../../../src/core/csv/check';
import { MAX_PATTERN_LENGTH } from '../../../src/core/search';

/** The check sheet sketched in knowledge/formats/csv-check-sheets.md. */
const sketch = {
  type: 'refrain-sheet.csv-check',
  version: 1,
  name: '会計サービスの取り込み',
  headerRow: true,
  file: {
    encoding: 'shift_jis',
    bom: false,
    lineEndings: 'crlf',
    headings: { names: ['受注番号', '受注日', '品名', '金額'], match: 'exact' },
    rows: { min: 1, max: 10000 },
  },
  columns: [
    {
      column: { heading: '受注番号' },
      required: true,
      unique: true,
      format: { kind: 'digits', length: 10 },
    },
    {
      column: { heading: '受注日' },
      required: true,
      format: { kind: 'date', pattern: 'yyyy/mm/dd' },
    },
    { column: { heading: '品名' }, maxBytes: 40, refuse: ['halfwidthKana', 'vendor', 'invisible'] },
    { column: { heading: '金額' }, format: { kind: 'number', decimals: 0, negative: false } },
  ],
};

/** A sheet with every rule set at least once. */
const everyRule: CsvCheckSheet = {
  name: '全部の決まり',
  headerRow: true,
  file: {
    encoding: 'utf-8',
    bom: true,
    lineEndings: 'lf',
    delimiter: '\t',
    headings: { names: ['コード', '区分', '金額', '日付', 'メモ'], match: 'anyOrder' },
    columnCount: 5,
    rows: { max: 500 },
  },
  key: [{ heading: 'コード' }, { index: 3 }],
  columns: [
    { column: { heading: 'コード' }, required: true, unique: true, format: { kind: 'digits', maxLength: 8 } },
    { column: { heading: '区分' }, required: false, unique: false, allowed: ['売上', '返品', ''] },
    {
      column: { heading: '金額' },
      required: false,
      unique: false,
      format: { kind: 'number', decimals: 2, negative: true },
    },
    { column: { index: 3 }, required: false, unique: false, format: { kind: 'date', pattern: 'yyyymmdd' } },
    {
      column: { heading: 'メモ' },
      required: false,
      unique: false,
      maxChars: 200,
      maxWidth: 400,
      maxBytes: 600,
      refuse: ['unrepresentable', 'invisible'],
      regex: '^[^<>]*$',
    },
    { column: { index: 5 }, required: false, unique: false, format: { kind: 'digits' } },
  ],
};

function fileWith(overrides: Record<string, unknown>): string {
  return JSON.stringify({ ...sketch, ...overrides });
}

function fileWithRules(file: Record<string, unknown>, headerRow = true): string {
  return fileWith({ headerRow, file, columns: [] });
}

function fileWithColumn(rule: Record<string, unknown>, file: Record<string, unknown> = {}): string {
  return fileWith({ headerRow: true, file, columns: [rule] });
}

function problemOf(text: string): unknown {
  const read = parseCsvCheckFile(text);
  return 'problem' in read ? read.problem : null;
}

const outside = { kind: 'invalid', column: null };
const firstColumn = { kind: 'invalid', column: 0 };

describe('the check sheet file', () => {
  it('reads the sketch in the design memo, and writes it back as the same text', () => {
    const text = `${JSON.stringify(sketch, null, 2)}\n`;
    const read = parseCsvCheckFile(text);
    expect(read).toEqual({
      sheet: {
        name: sketch.name,
        headerRow: true,
        file: sketch.file,
        columns: [
          { ...sketch.columns[0] },
          { ...sketch.columns[1], unique: false },
          { ...sketch.columns[2], required: false, unique: false },
          { ...sketch.columns[3], required: false, unique: false },
        ],
      },
    });
    expect('sheet' in read && serializeCsvCheckSheet(read.sheet)).toBe(text);
  });

  it('reads back exactly what it wrote, every rule included', () => {
    const text = serializeCsvCheckSheet(everyRule);
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toMatchObject({ type: CSV_CHECK_FILE_TYPE, version: 1 });
    expect(parseCsvCheckFile(text)).toEqual({ sheet: everyRule });
  });

  it('writes only the keys it knows, and required and unique only when true', () => {
    const extra = {
      ...everyRule,
      file: { ...everyRule.file, note: 'x' },
      columns: [{ ...everyRule.columns[1], column: { heading: '区分', note: 'x' }, note: 'x' }],
    } as unknown as CsvCheckSheet;
    const written = JSON.parse(serializeCsvCheckSheet(extra));
    expect(written.file).not.toHaveProperty('note');
    expect(written.columns).toEqual([{ column: { heading: '区分' }, allowed: ['売上', '返品', ''] }]);
  });

  it('reads false for required and unique as leaving them out', () => {
    const rule = { column: { index: 0 }, required: false, unique: false, maxChars: 3 };
    expect(parseCsvCheckFile(fileWithColumn(rule))).toMatchObject({
      sheet: { columns: [{ column: { index: 0 }, required: false, unique: false, maxChars: 3 }] },
    });
  });

  it('accepts a byte order mark before the JSON', () => {
    expect(parseCsvCheckFile(`\uFEFF${serializeCsvCheckSheet(everyRule)}`)).toEqual({ sheet: everyRule });
  });

  it('turns away text that is not JSON, other JSON, a steps file, and a newer version', () => {
    expect(problemOf('{')).toEqual({ kind: 'not-json' });
    expect(problemOf('[]')).toEqual({ kind: 'not-check' });
    expect(problemOf(JSON.stringify({ type: 'refrain-sheet.csv-steps', version: 1 }))).toEqual({
      kind: 'not-check',
    });
    expect(problemOf(fileWith({ version: '1' }))).toEqual({ kind: 'not-check' });
    expect(problemOf(fileWith({ version: 0 }))).toEqual({ kind: 'not-check' });
    expect(problemOf(fileWith({ version: 1.5 }))).toEqual({ kind: 'not-check' });
    expect(problemOf(fileWith({ version: 2 }))).toEqual({ kind: 'newer-version' });
  });

  it('refuses text over the size limit before parsing it', () => {
    const padding = ' '.repeat(CSV_CHECK_FILE_MAX_BYTES);
    expect(problemOf(`${serializeCsvCheckSheet(everyRule)}${padding}`)).toEqual({ kind: 'too-large' });
  });

  it('refuses an unknown key at the top, in the file rules, in a column rule, or in its column', () => {
    expect(problemOf(fileWith({ fix: true }))).toEqual(outside);
    expect(problemOf(fileWithRules({ encoding: 'utf-8', note: 'x' }))).toEqual(outside);
    expect(problemOf(fileWithRules({ rows: { min: 1, most: 2 } }))).toEqual(outside);
    expect(problemOf(fileWithRules({ headings: { names: ['a'], match: 'subset', trim: true } }))).toEqual(
      outside,
    );
    expect(problemOf(fileWithColumn({ column: { index: 0 }, required: true, fix: 'trim' }))).toEqual(
      firstColumn,
    );
    expect(problemOf(fileWithColumn({ column: { index: 0, heading: 'a' }, required: true }))).toEqual(
      firstColumn,
    );
    expect(
      problemOf(fileWithColumn({ column: { index: 0 }, format: { kind: 'digits', length: 3, pad: '0' } })),
    ).toEqual(firstColumn);
    // JSON.parse makes "__proto__" an own key, so it is refused like any other.
    expect(problemOf('{"type":"refrain-sheet.csv-check","version":1,"__proto__":{}}')).toEqual(outside);
  });

  it('names the first column rule it could not read, and reads none of the others', () => {
    const columns = [
      { column: { index: 0 }, required: true },
      { column: { index: 1 }, required: true },
      { column: { index: 2 }, runScript: true },
      { column: { index: 3 }, nonsense: true },
    ];
    expect(problemOf(fileWith({ columns }))).toEqual({ kind: 'invalid', column: 2 });
  });

  it('refuses a missing or empty name, a sheet with no rule, and too many column rules', () => {
    expect(problemOf(fileWith({ name: '' }))).toEqual(outside);
    expect(problemOf(fileWith({ name: undefined }))).toEqual(outside);
    expect(problemOf(fileWith({ file: undefined }))).toEqual(outside);
    expect(problemOf(fileWith({ columns: undefined }))).toEqual(outside);
    expect(problemOf(fileWith({ headerRow: 'yes' }))).toEqual(outside);
    expect(problemOf(fileWithRules({}))).toEqual(outside);
    const many = Array.from({ length: CSV_CHECK_MAX_COLUMNS + 1 }, (_, index) => ({
      column: { index },
      required: true,
    }));
    expect(problemOf(fileWith({ columns: many }))).toEqual(outside);
    expect(problemOf(fileWith({ columns: many.slice(0, CSV_CHECK_MAX_COLUMNS) }))).toBeNull();
  });

  it('has rules for each column once, by a heading only when there is a header row', () => {
    const twice = [
      { column: { heading: '品名' }, required: true },
      { column: { heading: ' 品名 ' }, maxChars: 4 },
    ];
    expect(problemOf(fileWith({ columns: twice }))).toEqual({ kind: 'invalid', column: 1 });
    const noHeader = fileWith({
      headerRow: false,
      file: {},
      columns: [{ column: { heading: 'a' }, required: true }],
    });
    expect(problemOf(noHeader)).toEqual(firstColumn);
    const byIndex = fileWith({
      headerRow: false,
      file: {},
      columns: [{ column: { index: 0 }, required: true }],
    });
    expect(problemOf(byIndex)).toBeNull();
    expect(problemOf(fileWithColumn({ column: { heading: '  ' }, required: true }))).toEqual(firstColumn);
    expect(problemOf(fileWithColumn({ column: { index: -1 }, required: true }))).toEqual(firstColumn);
    expect(problemOf(fileWithColumn({ required: true }))).toEqual(firstColumn);
  });

  it('reads check sheets kept on this device with the same checks, and cleans the name', () => {
    expect(readCsvCheckSheet({ ...everyRule, name: '  月次\u0000の 取り込み ' })).toEqual({
      sheet: { ...everyRule, name: '月次 の 取り込み' },
    });
    expect(readCsvCheckSheet({ ...everyRule, columns: [{ column: { index: 0 } }] })).toEqual({
      problem: { column: 0 },
    });
    expect(readCsvCheckSheet(null)).toEqual({ problem: { column: null } });
  });
});

describe('the file rules', () => {
  it('take only the encodings, line endings and delimiters a CSV file can have', () => {
    expect(problemOf(fileWithRules({ encoding: 'utf-16' }))).toEqual(outside);
    expect(problemOf(fileWithRules({ encoding: 'Shift_JIS' }))).toEqual(outside);
    expect(problemOf(fileWithRules({ lineEndings: 'mixed' }))).toEqual(outside);
    expect(problemOf(fileWithRules({ delimiter: '|' }))).toEqual(outside);
    expect(problemOf(fileWithRules({ bom: 'no' }))).toEqual(outside);
    for (const encoding of ['utf-8', 'shift_jis', 'euc-jp']) {
      expect(problemOf(fileWithRules({ encoding }))).toBeNull();
    }
    for (const lineEndings of ['crlf', 'lf', 'cr']) {
      expect(problemOf(fileWithRules({ lineEndings }))).toBeNull();
    }
    for (const delimiter of [',', ';', '\t']) {
      expect(problemOf(fileWithRules({ delimiter }))).toBeNull();
    }
  });

  it('ask for a byte order mark only in UTF-8, but may forbid it in any encoding', () => {
    expect(problemOf(fileWithRules({ encoding: 'shift_jis', bom: true }))).toEqual(outside);
    expect(problemOf(fileWithRules({ encoding: 'shift_jis', bom: false }))).toBeNull();
    expect(problemOf(fileWithRules({ encoding: 'utf-8', bom: true }))).toBeNull();
    expect(problemOf(fileWithRules({ bom: true }))).toBeNull();
  });

  it('name headings only with a header row, each once and not empty, matched exactly, in any order or as a subset', () => {
    const headings = (names: unknown, match: unknown = 'exact') => ({ headings: { names, match } });
    expect(problemOf(fileWithRules(headings(['a', 'b'])))).toBeNull();
    expect(problemOf(fileWithRules(headings(['a', 'b'], 'anyOrder')))).toBeNull();
    expect(problemOf(fileWithRules(headings(['a', 'b'], 'subset')))).toBeNull();
    expect(problemOf(fileWithRules(headings(['a', 'b']), false))).toEqual(outside);
    expect(problemOf(fileWithRules(headings(['a', 'b'], 'any')))).toEqual(outside);
    expect(problemOf(fileWithRules(headings(['a', 'b'], 'loose')))).toEqual(outside);
    expect(problemOf(fileWithRules({ headings: { names: ['a', 'b'], order: 'exact' } }))).toEqual(outside);
    expect(problemOf(fileWithRules(headings([])))).toEqual(outside);
    expect(problemOf(fileWithRules(headings(['a', ' a'])))).toEqual(outside);
    expect(problemOf(fileWithRules(headings(['a', ' '])))).toEqual(outside);
    expect(problemOf(fileWithRules(headings(['a', 1])))).toEqual(outside);
    expect(problemOf(fileWithRules(headings('a')))).toEqual(outside);
    const many = Array.from({ length: CSV_CHECK_MAX_COLUMNS + 1 }, (_, index) => `h${index}`);
    expect(problemOf(fileWithRules(headings(many)))).toEqual(outside);
  });

  it('count columns and rows in whole numbers, with the headings and the minimum agreeing', () => {
    expect(problemOf(fileWithRules({ columnCount: 3 }))).toBeNull();
    expect(problemOf(fileWithRules({ columnCount: 0 }))).toEqual(outside);
    expect(problemOf(fileWithRules({ columnCount: 1.5 }))).toEqual(outside);
    expect(problemOf(fileWithRules({ columnCount: CSV_CHECK_MAX_COUNT + 1 }))).toEqual(outside);
    const headings = (columnCount: number, match: string) =>
      problemOf(fileWithRules({ columnCount, headings: { names: ['a', 'b'], match } }));
    expect(headings(2, 'exact')).toBeNull();
    expect(headings(3, 'exact')).toEqual(outside);
    expect(headings(1, 'anyOrder')).toEqual(outside);
    expect(headings(1, 'subset')).toBeNull();
    expect(headings(2, 'subset')).toBeNull();
    expect(headings(3, 'subset')).toEqual(outside);
    expect(problemOf(fileWithRules({ rows: { min: 0 } }))).toBeNull();
    expect(problemOf(fileWithRules({ rows: { max: 0 } }))).toBeNull();
    expect(problemOf(fileWithRules({ rows: { min: 5, max: 5 } }))).toBeNull();
    expect(problemOf(fileWithRules({ rows: { min: 6, max: 5 } }))).toEqual(outside);
    expect(problemOf(fileWithRules({ rows: { min: -1 } }))).toEqual(outside);
    expect(problemOf(fileWithRules({ rows: { max: '10' } }))).toEqual(outside);
    expect(problemOf(fileWithRules({ rows: {} }))).toEqual(outside);
  });
});

describe('the column rules', () => {
  it('must check something besides finding the column', () => {
    expect(problemOf(fileWithColumn({ column: { index: 0 } }))).toEqual(firstColumn);
    expect(problemOf(fileWithColumn({ column: { index: 0 }, required: false, unique: false }))).toEqual(
      firstColumn,
    );
    expect(problemOf(fileWithColumn({ column: { index: 0 }, unique: true }))).toBeNull();
    expect(problemOf(fileWithColumn({ column: { index: 0 }, required: 'yes' }))).toEqual(firstColumn);
  });

  it('count characters, half-width columns and bytes from one, and bytes only in the encoding the file rules name', () => {
    expect(problemOf(fileWithColumn({ column: { index: 0 }, maxChars: 0 }))).toEqual(firstColumn);
    expect(problemOf(fileWithColumn({ column: { index: 0 }, maxChars: 2.5 }))).toEqual(firstColumn);
    expect(problemOf(fileWithColumn({ column: { index: 0 }, maxWidth: 64 }))).toBeNull();
    expect(problemOf(fileWithColumn({ column: { index: 0 }, maxWidth: 0 }))).toEqual(firstColumn);
    expect(problemOf(fileWithColumn({ column: { index: 0 }, maxWidth: '64' }))).toEqual(firstColumn);
    expect(problemOf(fileWithColumn({ column: { index: 0 }, maxBytes: 10 }))).toEqual(firstColumn);
    expect(
      problemOf(fileWithColumn({ column: { index: 0 }, maxBytes: 10 }, { encoding: 'euc-jp' })),
    ).toBeNull();
    expect(problemOf(fileWithColumn({ column: { index: 0 }, maxBytes: 0 }, { encoding: 'euc-jp' }))).toEqual(
      firstColumn,
    );
  });

  it('refuse the kinds of Check Characters, each once, and unrepresentable ones only with an encoding', () => {
    const refusing = (refuse: unknown, file: Record<string, unknown> = {}) =>
      problemOf(fileWithColumn({ column: { index: 0 }, refuse }, file));
    expect(refusing(['invisible', 'vendor', 'halfwidthKana'])).toBeNull();
    expect(refusing(['unrepresentable'])).toEqual(firstColumn);
    expect(refusing(['unrepresentable'], { encoding: 'shift_jis' })).toBeNull();
    expect(refusing([])).toEqual(firstColumn);
    expect(refusing(['invisible', 'invisible'])).toEqual(firstColumn);
    expect(refusing(['emoji'])).toEqual(firstColumn);
    expect(refusing('invisible')).toEqual(firstColumn);
  });

  it('take digits with an exact or a maximum length, but not both', () => {
    const format = (value: unknown) => problemOf(fileWithColumn({ column: { index: 0 }, format: value }));
    expect(format({ kind: 'digits' })).toBeNull();
    expect(format({ kind: 'digits', length: 7 })).toBeNull();
    expect(format({ kind: 'digits', maxLength: 7 })).toBeNull();
    expect(format({ kind: 'digits', length: 7, maxLength: 7 })).toEqual(firstColumn);
    expect(format({ kind: 'digits', length: 0 })).toEqual(firstColumn);
    expect(format({ kind: 'digits', maxLength: '7' })).toEqual(firstColumn);
  });

  it('take numbers with a number of decimals and a choice of sign, both written', () => {
    const format = (value: unknown) => problemOf(fileWithColumn({ column: { index: 0 }, format: value }));
    expect(format({ kind: 'number', decimals: 0, negative: false })).toBeNull();
    expect(format({ kind: 'number', decimals: CSV_CHECK_MAX_DECIMALS, negative: true })).toBeNull();
    expect(format({ kind: 'number', decimals: CSV_CHECK_MAX_DECIMALS + 1, negative: true })).toEqual(
      firstColumn,
    );
    expect(format({ kind: 'number', decimals: -1, negative: true })).toEqual(firstColumn);
    expect(format({ kind: 'number', decimals: 0.5, negative: true })).toEqual(firstColumn);
    expect(format({ kind: 'number', decimals: 0 })).toEqual(firstColumn);
    expect(format({ kind: 'number', negative: false })).toEqual(firstColumn);
  });

  it('take dates in one of the fixed patterns only', () => {
    const format = (value: unknown) => problemOf(fileWithColumn({ column: { index: 0 }, format: value }));
    for (const pattern of ['yyyy/mm/dd', 'yyyy/m/d', 'yyyy-mm-dd', 'yyyymmdd']) {
      expect(format({ kind: 'date', pattern })).toBeNull();
    }
    expect(format({ kind: 'date', pattern: 'dd/mm/yyyy' })).toEqual(firstColumn);
    expect(format({ kind: 'date', pattern: 'ggge年m月d日' })).toEqual(firstColumn);
    expect(format({ kind: 'date' })).toEqual(firstColumn);
    expect(format({ kind: 'time', pattern: 'hh:mm' })).toEqual(firstColumn);
    expect(format('date')).toEqual(firstColumn);
  });

  it('allow from one to the most values, each a string once and not too long', () => {
    const allowing = (allowed: unknown) => problemOf(fileWithColumn({ column: { index: 0 }, allowed }));
    expect(allowing(['A', 'B', ''])).toBeNull();
    expect(allowing([])).toEqual(firstColumn);
    expect(allowing(['A', 'A'])).toEqual(firstColumn);
    expect(allowing(['A', 1])).toEqual(firstColumn);
    expect(allowing(['x'.repeat(CSV_CHECK_VALUE_MAX)])).toBeNull();
    expect(allowing(['x'.repeat(CSV_CHECK_VALUE_MAX + 1)])).toEqual(firstColumn);
    const many = Array.from({ length: CSV_CHECK_MAX_VALUES + 1 }, (_, index) => `v${index}`);
    expect(allowing(many.slice(0, CSV_CHECK_MAX_VALUES))).toBeNull();
    expect(allowing(many)).toEqual(firstColumn);
  });

  it('take a regular expression only when a search would', () => {
    const matching = (regex: unknown) => problemOf(fileWithColumn({ column: { index: 0 }, regex }));
    expect(matching('^[A-Z]{2}-\\d{4}$')).toBeNull();
    expect(matching('(')).toEqual(firstColumn);
    expect(matching('')).toEqual(firstColumn);
    expect(matching('a'.repeat(MAX_PATTERN_LENGTH + 1))).toEqual(firstColumn);
    expect(matching(42)).toEqual(firstColumn);
  });
});

describe('the key', () => {
  const keyed = (key: unknown, headerRow = true) =>
    problemOf(fileWith({ headerRow, file: {}, key, columns: [] }));

  it('is one to the most columns, each named once, by a heading only with a header row', () => {
    expect(keyed([{ heading: '商品管理番号' }, { heading: 'SKU管理番号' }])).toBeNull();
    expect(keyed([{ index: 0 }], false)).toBeNull();
    expect(keyed([{ heading: 'ID' }], false)).toEqual(outside);
    expect(keyed([])).toEqual(outside);
    expect(keyed([{ heading: 'ID' }, { heading: ' ID ' }])).toEqual(outside);
    expect(keyed([{ index: 0, note: 'x' }])).toEqual(outside);
    expect(keyed({ heading: 'ID' })).toEqual(outside);
    const columns = Array.from({ length: CSV_CHECK_MAX_KEY_COLUMNS + 1 }, (_, index) => ({ index }));
    expect(keyed(columns.slice(0, CSV_CHECK_MAX_KEY_COLUMNS))).toBeNull();
    expect(keyed(columns)).toEqual(outside);
  });

  it('counts as a rule on its own, and is written only when set', () => {
    const read = parseCsvCheckFile(fileWith({ file: {}, key: [{ heading: '受注番号' }], columns: [] }));
    expect(read).toEqual({
      sheet: { name: sketch.name, headerRow: true, file: {}, key: [{ heading: '受注番号' }], columns: [] },
    });
    expect('sheet' in read && JSON.parse(serializeCsvCheckSheet(read.sheet)).key).toEqual([
      { heading: '受注番号' },
    ]);
    const unkeyed = parseCsvCheckFile(JSON.stringify(sketch));
    expect('sheet' in unkeyed && unkeyed.sheet).not.toHaveProperty('key');
    expect('sheet' in unkeyed && JSON.parse(serializeCsvCheckSheet(unkeyed.sheet))).not.toHaveProperty('key');
  });
});

describe('columns', () => {
  const sheet: CsvCheckSheet = {
    name: 'x',
    headerRow: true,
    file: {},
    key: [{ heading: 'メモ' }, { heading: '品名' }],
    columns: [
      { column: { heading: '品名' }, required: true, unique: false },
      { column: { index: 4 }, required: true, unique: false },
      { column: { heading: '受注番号' }, required: true, unique: false },
      { column: { heading: '備考' }, required: true, unique: false },
      { column: { index: 9 }, required: true, unique: false },
    ],
  };

  it('finds the key and then each column once, by heading wherever it moved, or by position, and never guesses', () => {
    const headings = ['金額', ' 品名 ', '受注番号', '受注日', '受注番号', 'メモ'];
    expect(lookUpCheckColumns(sheet, headings)).toEqual([
      { key: 'h:メモ', column: { heading: 'メモ' }, status: 'found', index: 5 },
      { key: 'h:品名', column: { heading: '品名' }, status: 'found', index: 1 },
      { key: 'i:4', column: { index: 4 }, status: 'found', index: 4 },
      { key: 'h:受注番号', column: { heading: '受注番号' }, status: 'ambiguous', candidates: [2, 4] },
      { key: 'h:備考', column: { heading: '備考' }, status: 'missing' },
      { key: 'i:9', column: { index: 9 }, status: 'missing' },
    ]);
  });
});
