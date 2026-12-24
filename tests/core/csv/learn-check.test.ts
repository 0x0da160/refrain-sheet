// SPDX-License-Identifier: MIT
/**
 * Make a check sheet from this file (`src/core/csv/learn-check.ts`): the
 * rules the file meets now, proposed one at a time, and a check sheet made
 * of the chosen ones that the file passes.
 */
import { describe, expect, it } from 'vitest';
import { lookUpCheckColumns, readCsvCheckSheet, serializeCsvCheckSheet } from '../../../src/core/csv/check';
import { checkImport } from '../../../src/core/csv/import-check';
import {
  CheckLearner,
  checkSheetFromDraft,
  learnCheckSheet,
  proposalStartsChosen,
  type CheckDraft,
  type ColumnProposal,
} from '../../../src/core/csv/learn-check';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { doc, enc } from '../../support/helpers';

/** The proposals of the column at `col`, by kind. */
function proposalsOf(draft: CheckDraft, col: number): Record<string, ColumnProposal> {
  return Object.fromEntries(draft.columns[col].proposals.map((p) => [p.kind, p]));
}

/** Every proposal chosen. */
const all = () => true;

/** The check of `source` against `draft` with every proposal chosen. */
function checkAll(source: LosslessDocument, draft: CheckDraft) {
  const sheet = checkSheetFromDraft(draft, 'Learned', all);
  const headings = Array.from({ length: source.columnCount }, (_, col) =>
    source.fieldCount(0) > col ? source.getValue(0, col) : '',
  );
  const columnAt = new Map<string, number>();
  for (const lookup of lookUpCheckColumns(sheet, headings)) {
    if (lookup.status === 'found') {
      columnAt.set(lookup.key, lookup.index);
    }
  }
  return checkImport(source, sheet, columnAt);
}

describe('learning the file rules', () => {
  it('proposes the encoding, BOM, line ending, delimiter, headings and field count', () => {
    const source = doc('﻿id;name\r\n1;a\r\n2;b\r\n', { delimiter: ';' });
    const draft = learnCheckSheet(source).draft(true);
    expect(draft.file).toEqual([
      { kind: 'encoding', encoding: 'utf-8' },
      { kind: 'bom', bom: true },
      { kind: 'lineEndings', lineEndings: 'crlf' },
      { kind: 'delimiter', delimiter: ';' },
      { kind: 'headings', names: ['id', 'name'] },
      { kind: 'columnCount', columnCount: 2 },
    ]);
  });

  it('leaves out what the file does not keep to', () => {
    // Mixed line endings, ragged rows, a repeated heading, and Shift_JIS (no BOM).
    const source = doc(enc('a,a\r\n1,2\n3\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    const draft = learnCheckSheet(source).draft(true);
    expect(draft.file).toEqual([
      { kind: 'encoding', encoding: 'shift_jis' },
      { kind: 'delimiter', delimiter: ',' },
    ]);
    // The second "a" cannot name its column alone, so it is named by position.
    expect(draft.columns.map((column) => column.column)).toEqual([{ index: 0 }, { index: 1 }]);
  });

  it('names columns by heading, or by position without a header row', () => {
    const learner = learnCheckSheet(doc('code,name\n001,x\n'));
    expect(learner.draft(true).columns.map((column) => column.column)).toEqual([
      { heading: 'code' },
      { heading: 'name' },
    ]);
    const asData = learner.draft(false);
    expect(asData.columns.map((column) => column.column)).toEqual([{ index: 0 }, { index: 1 }]);
    expect(asData.file.some((proposal) => proposal.kind === 'headings')).toBe(false);
  });
});

describe('learning the column rules', () => {
  it('proposes a code with its leading zeros as digits of one length', () => {
    const draft = learnCheckSheet(doc('code\n001\n042\n100\n')).draft(true);
    expect(proposalsOf(draft, 0).format).toEqual({ kind: 'format', format: { kind: 'digits', length: 3 } });
  });

  it('proposes digits up to the longest when lengths differ', () => {
    const draft = learnCheckSheet(doc('code\n01\n123\n')).draft(true);
    expect(proposalsOf(draft, 0).format).toEqual({
      kind: 'format',
      format: { kind: 'digits', maxLength: 3 },
    });
  });

  it('proposes a number with its sign and decimals', () => {
    const draft = learnCheckSheet(doc('a,b,c\n12,1.5,-3\n7,2.25,4\n')).draft(true);
    expect(proposalsOf(draft, 0).format).toEqual({
      kind: 'format',
      format: { kind: 'number', decimals: 0, negative: false },
    });
    expect(proposalsOf(draft, 1).format).toEqual({
      kind: 'format',
      format: { kind: 'number', decimals: 2, negative: false },
    });
    expect(proposalsOf(draft, 2).format).toEqual({
      kind: 'format',
      format: { kind: 'number', decimals: 0, negative: true },
    });
  });

  it('proposes the date pattern every value has, preferring two-digit months and days', () => {
    const draft = learnCheckSheet(doc('a,b,c,d\n2026/01/05,2026/1/5,2026-12-16,20261216\n')).draft(true);
    expect([0, 1, 2, 3].map((col) => proposalsOf(draft, col).format)).toEqual(
      ['yyyy/mm/dd', 'yyyy/m/d', 'yyyy-mm-dd', 'yyyymmdd'].map((pattern) => ({
        kind: 'format',
        format: { kind: 'date', pattern },
      })),
    );
  });

  it('proposes no format for text or for an impossible date', () => {
    const draft = learnCheckSheet(doc('a,b\napple,2026/02/30\n')).draft(true);
    expect(proposalsOf(draft, 0).format).toBeUndefined();
    expect(proposalsOf(draft, 1).format).toBeUndefined();
  });

  it('proposes the longest value in characters, width and bytes, skipping empty values', () => {
    const source = doc(enc('name\nｱｲ\n日本語\n   \n', 'shift_jis'), { encoding: 'shift_jis' });
    const proposals = proposalsOf(learnCheckSheet(source).draft(true), 0);
    expect(proposals.maxChars).toEqual({ kind: 'maxChars', max: 3 });
    expect(proposals.maxWidth).toEqual({ kind: 'maxWidth', max: 6 });
    expect(proposals.maxBytes).toEqual({ kind: 'maxBytes', max: 6 });
  });

  it('proposes refusing the character kinds no value holds', () => {
    const draft = learnCheckSheet(doc('a,b\n①,x\nｱ,y\n')).draft(true);
    expect(proposalsOf(draft, 0).refuse).toEqual({ kind: 'refuse', kinds: ['invisible', 'unrepresentable'] });
    expect(proposalsOf(draft, 1).refuse).toEqual({
      kind: 'refuse',
      kinds: ['invisible', 'unrepresentable', 'vendor', 'halfwidthKana'],
    });
  });

  it('proposes allowed values when a few values repeat, never for values that never repeat', () => {
    const many = Array.from({ length: 21 }, (_, i) => `v${i}`);
    const source = doc(
      `kind,id,many\n${['A', 'B', 'A'].map((kind, i) => `${kind},${i},${many[i]}`).join('\n')}\n${many
        .slice(3)
        .map((v) => `A,x${v},${v}`)
        .join('\n')}\n${many.map(() => 'B,y,v0').join('\n')}\n`,
    );
    const draft = learnCheckSheet(source).draft(true);
    expect(proposalsOf(draft, 0).allowed).toEqual({ kind: 'allowed', values: ['A', 'B'] });
    expect(proposalsOf(learnCheckSheet(doc('id\n1\n2\n')).draft(true), 0).allowed).toBeUndefined();
    // 21 different values are more than a list to choose from.
    expect(proposalsOf(draft, 2).allowed).toBeUndefined();
  });

  it('counts row 1 as data when it holds no headings', () => {
    const learner = learnCheckSheet(doc('Tokyo\nOsaka\nTokyo\n'));
    expect(proposalsOf(learner.draft(false), 0).allowed).toEqual({
      kind: 'allowed',
      values: ['Tokyo', 'Osaka'],
    });
    expect(proposalsOf(learner.draft(true), 0).allowed).toBeUndefined();
  });

  it('starts limits read from this file cleared and the rest chosen', () => {
    expect(proposalStartsChosen({ kind: 'maxChars', max: 3 })).toBe(false);
    expect(proposalStartsChosen({ kind: 'allowed', values: ['a'] })).toBe(false);
    expect(proposalStartsChosen({ kind: 'format', format: { kind: 'digits' } })).toBe(true);
    expect(proposalStartsChosen({ kind: 'encoding', encoding: 'utf-8' })).toBe(true);
  });
});

describe('making the check sheet', () => {
  const FILE =
    'code,name,kind,date,price\n001,りんご,A,2026/12/01,100\n002,みかん,B,2026/12/02,80.5\n003,ぶどう,A,2026/12/03,300\n';

  it('makes a check sheet the file passes, with every proposal chosen', () => {
    const source = doc(FILE);
    const draft = learnCheckSheet(source).draft(true);
    const result = checkAll(source, draft);
    expect(result.file).toEqual([]);
    expect(result.failures).toEqual([]);
    // It is a check sheet a file holds as it is.
    const sheet = checkSheetFromDraft(draft, 'Learned', all);
    const read = readCsvCheckSheet(JSON.parse(serializeCsvCheckSheet(sheet)));
    expect(read).toEqual({ sheet });
  });

  it('passes the file with row 1 as data, and in Shift_JIS', () => {
    const plain = doc('1,a\n2,b\n');
    expect(checkAll(plain, learnCheckSheet(plain).draft(false)).failures).toEqual([]);
    const sjis = doc(enc(FILE, 'shift_jis'), { encoding: 'shift_jis' });
    const result = checkAll(sjis, learnCheckSheet(sjis).draft(true));
    expect([result.file, result.failures]).toEqual([[], []]);
  });

  it('keeps only the chosen proposals and leaves out a column with none', () => {
    const draft = learnCheckSheet(doc(FILE)).draft(true);
    const sheet = checkSheetFromDraft(draft, 'Shop', (proposal, column) =>
      column === null ? proposal.kind === 'encoding' : column.col === 0 && proposal.kind === 'format',
    );
    expect(sheet).toEqual({
      name: 'Shop',
      headerRow: true,
      file: { encoding: 'utf-8' },
      columns: [
        {
          column: { heading: 'code' },
          required: false,
          unique: false,
          format: { kind: 'digits', length: 3 },
        },
      ],
    });
  });

  it('leaves out bytes and unrepresentable characters without the encoding', () => {
    const draft = learnCheckSheet(doc('name\nりんご\n')).draft(true);
    const sheet = checkSheetFromDraft(draft, 'No encoding', (proposal) => proposal.kind !== 'encoding');
    expect(sheet.file.encoding).toBeUndefined();
    expect(sheet.columns[0].maxBytes).toBeUndefined();
    expect(sheet.columns[0].refuse).toEqual(['invisible', 'vendor', 'halfwidthKana']);
    expect(readCsvCheckSheet(JSON.parse(serializeCsvCheckSheet(sheet)))).toEqual({ sheet });
  });

  it('reads a row at a time to the same draft', () => {
    const source = doc(FILE);
    const learner = new CheckLearner(source);
    for (let row = source.rowCount - 1; row >= 0; row--) {
      learner.scanRow(row);
    }
    expect(learner.draft(true)).toEqual(learnCheckSheet(source).draft(true));
  });
});
