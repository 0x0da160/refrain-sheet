// SPDX-License-Identifier: MIT
/**
 * What a comparison found, in words (`src/app/commands/compare/wording.ts`):
 * the result in a sentence, which never says more than was compared, and the
 * lines for a message, which hold no value of the files.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ComparisonRun,
  type CompareRequest,
  type CompareResult,
} from '../../../src/app/commands/compare/run';
import {
  comparisonText,
  editLines,
  findingLines,
  findingTitle,
  matchingTexts,
  verdictOf,
  wordsFor,
} from '../../../src/app/commands/compare/wording';
import { getLocale, setLocale } from '../../../src/app/i18n';
import type { ComparedFile, Comparison } from '../../../src/app/state/comparisons';
import { changesOfSave } from '../../../src/core/csv/change-record';
import { RsfDocument } from '../../../src/core/rsf/document';
import { deleteRows, doc, enc, utf8 } from '../../support/helpers';

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => setLocale(locale));

const noPace = (): null => null;

const fileOf = (name: string, bytes: Uint8Array): ComparedFile => ({
  tab: null,
  loaded: { doc: doc(bytes), file: { name, bytes, handle: null, size: bytes.length }, textFile: null },
  sheetId: null,
  read: null,
});

const bytesOf = (content: string | Uint8Array): Uint8Array =>
  typeof content === 'string' ? utf8(content) : content;

const pair = (before: string | Uint8Array, after: string | Uint8Array): Comparison => ({
  ...{ id: 'c1', orderedBy: null },
  left: fileOf('old.csv', bytesOf(before)),
  right: fileOf('new.csv', bytesOf(after)),
});

const compare = (
  before: string | Uint8Array,
  after: string | Uint8Array,
  request: Partial<CompareRequest> = {},
): Promise<CompareResult> => new ComparisonRun(pair(before, after)).run({ as: 'table', ...request }, noPace);

/** The result of a comparison as its sign and its words. */
async function verdict(
  before: string | Uint8Array,
  after: string | Uint8Array,
  request?: Partial<CompareRequest>,
): Promise<string[]> {
  const { tone, text, limits } = verdictOf(await compare(before, after, request));
  return [tone, text, ...limits];
}

const HEAD = 'id,name,address';
const people = Array.from({ length: 12 }, (_, i) => [`N${i}`, `name${i}`, `street ${i * 7}`]);
const table = (rows: readonly string[][]): string =>
  [HEAD, ...rows.map((row) => row.join(','))].join('\n') + '\n';
const LIST = table(people);

describe('the result in a sentence', () => {
  it('says that files are the same only when every byte is', async () => {
    expect(await verdict(LIST, LIST)).toEqual(['same', 'The two files are exactly the same.']);
    expect(await verdict(LIST, LIST, { skip: new Set(['=name']) })).toEqual([
      ...['same', 'The two files are exactly the same.'],
    ]);
    const only = 'Only how the files are written differs.';
    expect(await verdict(LIST, LIST.replaceAll('\n', '\r\n'))).toEqual([
      ...['style', `All values are the same. ${only}`],
    ]);
  });

  it('names the columns whose values went to other rows before anything else', async () => {
    const after = people.map((row, i) => [row[0], i === 3 ? 'x' : row[1], people[i + 1]?.[2] ?? 'new']);
    expect(await verdict(LIST, table(after))).toEqual([
      ...['harmful', 'Values of "address" stand in other rows than before.'],
    ]);
  });

  it('tells of leading zeros before other values', async () => {
    const before = 'code,n\n001,a\n002,b\n003,c\n004,d\n';
    expect(await verdict(before, before.replaceAll('\n00', '\n').replace('b', 'x'))).toEqual([
      ...['harmful', 'Values with leading zeros in only one of the files: 4 cell(s).'],
    ]);
  });

  it('counts other values and rows, and rows that moved', async () => {
    const after = [people[11], ...people.slice(0, 9), ['N99', 'new', 'here']];
    after[3] = [after[3][0], 'other', after[3][2]];
    expect(await verdict(LIST, table(after))).toEqual([
      'changed',
      'Found 1 cell(s) with another value, 1 row(s) added, 2 row(s) removed, 1 row(s) moved.',
    ]);
  });

  it('says that rows are only in another order', async () => {
    expect(await verdict(LIST, table([...people].reverse()))).toEqual([
      'changed',
      'The rows are in another order: 11 row(s) moved. All values are the same.',
    ]);
  });

  it('tells a difference in writing from one in the values', async () => {
    expect(await verdict(LIST, LIST.replace('name3', 'NAME3'))).toEqual([
      ...['style', 'The values differ only in how they are written: 1 cell(s).'],
    ]);
  });

  it('tells of the columns and of the notes above the headings', async () => {
    const wide = table(people)
      .replaceAll(/$(?=\n)/gm, ',1')
      .replace(`${HEAD},1`, `${HEAD},more`);
    expect(await verdict(LIST, wide)).toEqual(['changed', 'All values are the same. The columns differ.']);
    expect(await verdict(`Printed Monday,,\n${LIST}`, `Printed Friday,,\n${LIST}`)).toEqual([
      ...['changed', 'All values are the same. The notes above the headings differ.'],
    ]);
  });

  it('says no more than was compared', async () => {
    const skip = new Set(['=name']);
    expect(await verdict(LIST, LIST.replace('name3', 'x'), { skip })).toEqual([
      ...['same', 'The values in the compared columns are all the same.', 'Not compared: "name".'],
    ]);
    const book = RsfDocument.fromValues('b.rsf', ',', [HEAD.split(','), ...people], 3);
    const left: ComparedFile = { ...fileOf('b.rsf', utf8('')), sheetId: book.activeSheetId };
    left.loaded!.doc = book;
    const comparison = { ...pair('', LIST), left };
    const result = await new ComparisonRun(comparison).run({ as: 'table' }, noPace);
    expect(verdictOf(result)).toEqual({
      tone: 'same',
      text: 'All values are the same.',
      limits: ['Only the values of the cells were compared, not formulas, formatting or other sheets.'],
    });
  });

  it('says what it was when only a part of a file was read', async () => {
    const result = await compare(LIST, LIST.replace('name3', 'x'));
    if (result.as !== 'table') throw new Error('not compared as tables');
    const cut = { ...result, right: { ...result.right, cutFrom: 90_000 } };
    expect(verdictOf(cut).limits).toEqual(['Only the first 13 of 90,000 rows of After were compared.']);
  });

  it('speaks of lines where texts are compared', async () => {
    const as = 'text' as const;
    expect(await verdict(LIST, LIST.replace('name3', 'x'), { as })).toEqual([
      ...['changed', 'Lines that differ: 1 row(s).'],
    ]);
    expect(await verdict(LIST, LIST.replace('name3', 'NAME3'), { as })).toEqual([
      ...['style', 'The lines differ only in how they are written: 1 row(s).'],
    ]);
    const crlf = LIST.replaceAll('\n', '\r\n');
    expect(await verdict(LIST, crlf, { as })).toEqual([
      ...['style', 'All lines are the same. Only how the files are written differs.'],
    ]);
    // Two mixes of line endings may not be the same mix.
    const [first, last] = [crlf.replace('\r\n', '\n'), crlf.replace(/\r\n$/, '\n')];
    expect(await verdict(first, last, { as })).toEqual([
      ...['same', 'All lines are the same.'],
      'Only the text of the lines was compared, so the files may still hold other bytes.',
    ]);
  });
});

describe('the findings in lines', () => {
  it('stand by group, with how many there are of each', async () => {
    const after = people.map((row, i) => [row[0], row[1], people[i + 1]?.[2] ?? 'new']);
    after[2][1] = 'NAME2';
    const bytes = enc(table([...after, ['N99', 'new', 'here']]).replaceAll('\n', '\r\n'), 'utf-8');
    const { findings } = await compare(LIST, new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]));
    expect(findingLines(findings)).toEqual([
      'Values in other rows: "address" 11 cell(s) (1 row(s) higher up than before)',
      'Other values: "address" 1 cell(s)',
      'Rows: Added 1 row(s)',
      'Only written in another way: "name" 1 cell(s) (upper and lower case), BOM No → Yes, Line endings LF → CRLF',
    ]);
    const [first] = findings;
    expect(findingTitle(first)).toBe('Showing only: Values in other rows › address');
    expect(wordsFor(first).cause).toContain('deleted or inserted');
  });

  it('say of a column what became of it', async () => {
    const { findings } = await compare(
      'id,name,old,former\nN1,a,1,k1\nN2,b,2,k2\nN3,c,3,k3\n',
      'name,id,is,new\na,N1,k1,7\nb,N2,k2,8\nc,N3,k3,9\n',
    );
    expect(findingLines(findings)).toEqual([
      'Columns: "old" (only in Before), "is" (was former), "new" (only in After), In another order 1 column(s)',
    ]);
  });

  it('name a column without a heading by its letter', async () => {
    const { findings } = await compare('1,5\n2,6\n3,7\n', '1,5\n2,6\n3,8\n', { header: 'no' });
    expect(findingLines(findings)).toEqual(['Other values: Column B 1 cell(s)']);
  });

  it('count the rest of very many columns', async () => {
    const row = (of: (i: number) => string): string => Array.from({ length: 31 }, (_, i) => of(i)).join(',');
    const text = (mark: string): string =>
      [
        row((i) => `h${i}`),
        ...[1, 2, 3].map((n) => row((i) => (i === 0 ? `N${n}` : `${mark}${i}${n}`))),
      ].join('\n');
    const [line] = findingLines((await compare(text('a'), text('b'))).findings);
    expect(line).toMatch(/^Other values: "h1" 3 cell\(s\), .*"h20" 3 cell\(s\), and 10 more$/);
  });

  it('say the edits of a save the same way', () => {
    const edited = doc('id,name\n1,Ann\n2,Bob\n3,Cy\n');
    edited.setValue(1, 1, 'Anna');
    deleteRows(edited, [3]);
    expect(editLines(changesOfSave(edited, true))).toEqual([
      'Other values: 1 cell(s)',
      'Rows: Removed 1 row(s)',
    ]);
  });
});

describe('the result as text for a message', () => {
  it('has the names, the result, what was found and how the rows were matched, but no value', async () => {
    const comparison = pair(LIST, LIST.replace('name3', 'secret'));
    const result = await new ComparisonRun(comparison).run({ as: 'table' }, noPace);
    const text = comparisonText(comparison, result);
    expect(text.split('\n')).toEqual([
      'Compared old.csv (before) with new.csv (after)',
      'Found 1 cell(s) with another value.',
      '',
      '- Other values: "name" 1 cell(s)',
      '',
      'Rows with the same "id" were compared with each other.',
    ]);
  });

  it('is the result alone for files that are the same', async () => {
    const comparison = pair(LIST, LIST);
    const result = await new ComparisonRun(comparison).run({ as: 'text' }, noPace);
    expect(comparisonText(comparison, result).split('\n')).toEqual([
      'Compared old.csv (before) with new.csv (after)',
      'The two files are exactly the same.',
    ]);
  });

  it('reads as Japanese in the Japanese app', async () => {
    setLocale('ja');
    const after = people.map((row, i) => [row[0], row[1], people[i + 1]?.[2] ?? 'new']);
    const comparison = pair(LIST, table(after));
    const result = await new ComparisonRun(comparison).run({ as: 'table' }, noPace);
    expect(comparisonText(comparison, result).split('\n')).toEqual([
      '「old.csv」（前）と「new.csv」（後）を比べました',
      '「address」の値が、別の行に移っています。',
      '',
      '・別の行に移った値: 「address」 11 個（1 行ずつ上にずれています）',
      '・値の違い: 「address」 1 個',
      '',
      '「id」が同じ行どうしを比べました。',
    ]);
  });
});

describe('how the rows were matched', () => {
  it('says what was decided, a sentence for each thing to know of it', async () => {
    const texts = async (...args: Parameters<typeof compare>): Promise<string[]> => {
      const result = await compare(...args);
      if (result.as !== 'table') throw new Error('not compared as tables');
      return matchingTexts(result);
    };
    expect(await texts('1,5\n2,6\n3,7\n', '1,5\n2,6\n3,8\n', { header: 'no', match: 'order' })).toEqual([
      ...['Rows were compared in order from the top.', 'The tables were taken as having no headings.'],
    ]);
    expect(await texts(`Printed Monday,,\n${LIST}`, `Printed Friday,,\n${LIST}`)).toEqual([
      ...['Rows with the same "id" were compared with each other.', 'Row 2 was taken as the headings.'],
    ]);
  });
});
