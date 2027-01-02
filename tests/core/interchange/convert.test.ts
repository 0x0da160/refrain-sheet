// SPDX-License-Identifier: MIT
/** What a text holds as a table, and JSON and YAML as each other. */
import { describe, expect, it } from 'vitest';
import {
  jsonInputs,
  jsonRows,
  jsonToYaml,
  looksTabular,
  markdownTables,
  usedRows,
  yamlToJson,
} from '../../../src/core/interchange/convert';

describe('the table a text holds', () => {
  it('is found in a list of records, and not in a single value or a broken text', () => {
    expect(looksTabular('[{"a":1},{"a":2}]')).toBe(true);
    expect(looksTabular('{"a":1}')).toBe(false);
    expect(looksTabular('[{"a":1}')).toBe(false);
  });

  it('has the names of the records as its first row', () => {
    expect(jsonRows('[{"id":1,"at":{"city":"Kofu"}},{"id":2}]')).toEqual([
      ['id', 'at'],
      ['1', '{"city":"Kofu"}'],
      ['2', ''],
    ]);
    expect(jsonRows('not json')).toBeNull();
  });

  it('keeps a text that looks like a number or a formula a text in a spreadsheet', () => {
    const rows = jsonInputs('[{"code":"007","note":"=1+1","n":7}]')!;
    expect(rows[1]).toEqual(['="007"', '="=1+1"', '7']);
  });

  it('is read from every table of a Markdown text', () => {
    const text = '# List\n\n| a | b |\n| - | - |\n| 1 | x\\|y |\n\nText\n\n| c |\n| - |\n| 2 |\n';
    expect(markdownTables(text)).toEqual([
      [
        ['a', 'b'],
        ['1', 'x|y'],
      ],
      [['c'], ['2']],
    ]);
  });

  it('ends at the last row and column with a value', () => {
    expect(
      usedRows([
        ['a', '', ''],
        ['', 'b', ''],
        ['', '', ''],
      ]),
    ).toEqual([
      ['a', ''],
      ['', 'b'],
    ]);
  });
});

describe('JSON and YAML', () => {
  it('keep a number too long to calculate with', () => {
    const yaml = jsonToYaml('[{"id": 12345678901234567890, "name": "007"}]')!;
    expect(yaml).toContain('id: 12345678901234567890');
    expect(JSON.parse(yamlToJson(yaml)!.replace('12345678901234567890', '1'))).toEqual([
      { id: 1, name: '007' },
    ]);
    expect(yamlToJson(yaml)).toContain('12345678901234567890');
  });

  it('are refused when they cannot be read', () => {
    expect(jsonToYaml('{')).toBeNull();
    expect(yamlToJson('a: [')).toBeNull();
  });
});
