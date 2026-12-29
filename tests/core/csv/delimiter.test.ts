// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { detectDelimiter } from '../../../src/core/csv/byte-csv-parser';
import { utf8 } from '../../support/helpers';

describe('detectDelimiter', () => {
  it.each([
    ['commas', 'a,b,c\n1,2,3\n', ','],
    ['semicolons', 'a;b;c\n1;2;3\n', ';'],
    ['tabs', 'a\tb\tc\n', '\t'],
    ['no delimiter at all', 'plain text', ','],
    ['an empty file', '', ','],
    ['delimiters inside quotes', '"a;b;c;d;e",x\n1,2\n', ','],
    ['a byte order mark', '\ufeffa;b\n', ';'],
    ['commas inside numbers, among tabs', 'item\tamount\nA\t1,234,567\nB\t12,345,678\n', '\t'],
    ['semicolons inside a value, among commas', 'id,note\r\n1,a;b;c;d;e\r\n', ','],
    ['decimal commas, among semicolons', 'x;y\n1,5;2,5\n3,5;4,5\n', ';'],
    ['decimal commas without headings', '1,5;2,5\n3;4,5\n5;6\n', ';'],
    ['a title and a blank line in front', 'Sales, 2024; draft\n\na\tb\tc\n1\t2\t3\n4\t5\t6\n', '\t'],
    ['a line break inside quotes', '"a\n;;"\tb\n"c\n;;;"\td\n', '\t'],
    ['rows cut short', 'n\tm\to\tp\n1,5\t2\t3\t4\n2,5\n3,5\t2\t3\t4\n4,5\n5,5\t2\t3\t4\n', '\t'],
    ['rows that all differ in length', 'a,b,c\n1,x;y\n1,2,x;y,4\n1,2,3,x;y,5\n', ','],
    ['a single record', 'a,b;c;d', ';'],
  ])('finds it with %s', (_, text, delimiter) => {
    expect(detectDelimiter(utf8(text))).toBe(delimiter);
  });

  it('leaves out the record that the limit of what it reads cuts off', () => {
    const rows = '1\t2\n'.repeat(16_382);
    expect(detectDelimiter(utf8(`n\tm\n${rows}1,2,3,4,5,6,7,8\t9\n`))).toBe('\t');
  });

  it('reads a single record that is longer than the limit', () => {
    expect(detectDelimiter(utf8('a;'.repeat(64 * 1024)))).toBe(';');
  });
});
