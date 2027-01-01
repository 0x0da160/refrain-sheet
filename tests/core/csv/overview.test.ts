// SPDX-License-Identifier: MIT
/** What one look through a CSV file finds, for File > Check Before Sending… (design system D-111). */
import { describe, expect, it } from 'vitest';
import { CHAR_ISSUE_KINDS, checkCharacters } from '../../../src/core/csv/char-check';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { lookThroughCsv, type CsvOverview } from '../../../src/core/csv/overview';
import { findDuplicateRows } from '../../../src/core/csv/row-dedupe';
import { VALUE_CHANGE_KINDS } from '../../../src/core/csv/value-changes';
import { runAtOnce } from '../../../src/core/paced-work';
import { doc, enc } from '../../support/helpers';

const csv = (text: string): LosslessDocument => doc(text, { encoding: 'utf-8', delimiter: ',' });
const look = (file: LosslessDocument, firstRow = 1): CsvOverview => runAtOnce(lookThroughCsv(file, firstRow));
const characters = ({ characters: found }: CsvOverview): number => found.select(CHAR_ISSUE_KINDS).count;
const values = ({ values: found }: CsvOverview): number => found.count(VALUE_CHANGE_KINDS, null);

describe('a look through a CSV file', () => {
  it('finds nothing in a file that has nothing', () => {
    const seen = look(csv('code,name\nA-1,apple\nA-2,pear\n'));
    expect([characters(seen), values(seen), seen.duplicates]).toEqual([0, 0, 0]);
  });

  it('counts the characters, the values and the repeated rows', () => {
    const seen = look(csv('code,name\n007,a\u200bb\n007,a\u200bb\n=x,①\n'));
    // Two zero-width spaces and a letter some systems do not have.
    expect(characters(seen)).toBe(3);
    expect(values(seen)).toBe(3);
    expect(seen.duplicates).toBe(1);
  });

  it('finds what the tools it leads to find', () => {
    const file = csv('code,name\n1,ｱ\n1,ｱ\n2,髙\n1,ｱ\n');
    const seen = look(file);
    expect(characters(seen)).toBe(checkCharacters(file, 'utf-8').select(CHAR_ISSUE_KINDS).count);
    expect(seen.duplicates).toBe(findDuplicateRows(file, [1, 2, 3, 4], [0, 1]).duplicates.length);
  });

  it('checks for the encoding the file is in', () => {
    const text = 'name\n髙橋\n';
    const shift = doc(enc(text, 'shift_jis'), { encoding: 'shift_jis', delimiter: ',' });
    expect(shift.encoding).toBe('shift_jis');
    expect(characters(look(shift))).toBe(checkCharacters(shift, 'shift_jis').select(CHAR_ISSUE_KINDS).count);
  });

  it('does not take the rows above the values for repeated ones', () => {
    // Two headings that say the same, as in files put one after the other by hand.
    const text = 'a,b\na,b\n1,2\n';
    expect(look(csv(text), 0).duplicates).toBe(1);
    expect(look(csv(text), 1).duplicates).toBe(0);
  });

  it('looks through a file of no rows at all', () => {
    const seen = look(csv(''), 0);
    expect([characters(seen), values(seen), seen.duplicates]).toEqual([0, 0, 0]);
  });

  it('pauses in the middle of a long file', () => {
    const long = csv(Array.from({ length: 2000 }, (_, row) => `n${row}`).join('\n'));
    const work = lookThroughCsv(long, 1);
    const done: number[] = [];
    for (let step = work.next(); !step.done; step = work.next()) done.push(step.value);
    expect(done.length).toBeGreaterThan(2);
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(done.every((part) => part >= 0 && part <= 1)).toBe(true);
  });
});
