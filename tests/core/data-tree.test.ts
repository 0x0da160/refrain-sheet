// SPDX-License-Identifier: MIT
/**
 * The structure of a JSON or YAML text as a tree (`core/data-tree.ts`), for
 * the JSON and YAML sheets' preview: keys in order, values as written.
 */
import { describe, expect, it } from 'vitest';
import { jsonTree, yamlTree } from '../../src/core/data-tree';

describe('jsonTree', () => {
  it('reads objects and lists in order, and each plain value as written', () => {
    expect(jsonTree('{"a": 1.0, "b": [true, null, "x\\"y"], "big": 12345678901234567890, "e": {}}')).toEqual({
      kind: 'object',
      entries: [
        { key: 'a', value: { kind: 'number', text: '1.0' } },
        {
          key: 'b',
          value: {
            kind: 'array',
            items: [
              { kind: 'boolean', text: 'true' },
              { kind: 'null', text: 'null' },
              { kind: 'string', text: 'x"y' },
            ],
          },
        },
        { key: 'big', value: { kind: 'number', text: '12345678901234567890' } },
        { key: 'e', value: { kind: 'object', entries: [] } },
      ],
    });
  });

  it('reads a lone value, escaped keys and every number form', () => {
    expect(jsonTree('  -1.5e+3 ')).toEqual({ kind: 'number', text: '-1.5e+3' });
    expect(jsonTree('{"\\u00e9\\n": [ ]}')).toEqual({
      kind: 'object',
      entries: [{ key: 'é\n', value: { kind: 'array', items: [] } }],
    });
  });

  it('keeps both of two equal keys, as the text has them', () => {
    expect(jsonTree('{"a": 1, "a": 2}')).toMatchObject({
      entries: [{ key: 'a' }, { key: 'a' }],
    });
  });

  it('has no tree for a blank text, a syntax error, or a text nested too deep', () => {
    expect(jsonTree('  ')).toBeNull();
    expect(jsonTree('{"a": 1,')).toBeNull();
    expect(jsonTree(`${'['.repeat(300)}${']'.repeat(300)}`)).toBeNull();
  });
});

describe('yamlTree', () => {
  it('reads each document, with anchors, aliases and values as written', () => {
    expect(
      yamlTree('a: 1.0\nb:\n  - yes\n  - ~\nc:\nd: &x {e: .inf}\nf: *x\n---\n- 0x1F\n- |\n  two\n  lines\n'),
    ).toEqual([
      {
        kind: 'object',
        entries: [
          { key: 'a', value: { kind: 'number', text: '1.0' } },
          {
            key: 'b',
            value: {
              kind: 'array',
              items: [
                { kind: 'string', text: 'yes' },
                { kind: 'null', text: '~' },
              ],
            },
          },
          { key: 'c', value: { kind: 'null', text: 'null' } },
          {
            key: 'd',
            value: {
              kind: 'object',
              anchor: 'x',
              entries: [{ key: 'e', value: { kind: 'number', text: '.inf' } }],
            },
          },
          { key: 'f', value: { kind: 'alias', text: '*x' } },
        ],
      },
      {
        kind: 'array',
        items: [
          { kind: 'number', text: '0x1F' },
          { kind: 'string', text: 'two\nlines\n' },
        ],
      },
    ]);
  });

  it('has no documents for a blank text, and no tree for an error or a duplicate key', () => {
    expect(yamlTree('\n')).toEqual([]);
    expect(yamlTree('a: [')).toBeNull();
    expect(yamlTree('a: 1\na: 2\n')).toBeNull();
  });
});
