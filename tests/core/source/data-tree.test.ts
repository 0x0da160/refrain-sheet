// SPDX-License-Identifier: MIT
/**
 * The structure of a JSON or YAML text as a tree (`src/core/source/data-tree.ts`), for
 * the JSON and YAML sheets' preview: keys in order, values as written.
 */
import { describe, expect, it } from 'vitest';
import { formatDataPath, jsonTree, nodeAtPath, pathAt, yamlTree } from '../../../src/core/source/data-tree';

describe('jsonTree', () => {
  it('reads objects and lists in order, and each plain value as written', () => {
    expect(
      jsonTree('{"a": 1.0, "b": [true, null, "x\\"y"], "big": 12345678901234567890, "e": {}}'),
    ).toMatchObject({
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
    expect(jsonTree('  -1.5e+3 ')).toMatchObject({ kind: 'number', text: '-1.5e+3' });
    expect(jsonTree('{"\\u00e9\\n": [ ]}')).toMatchObject({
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
    ).toMatchObject([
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

describe('where each value is written', () => {
  it('places JSON keys and values in the text', () => {
    const text = '{"a": [1, {"b": true}]}';
    const root = jsonTree(text)!;
    expect(root).toMatchObject({ from: 0, to: text.length });
    if (root.kind !== 'object') throw new Error('object expected');
    const [entry] = root.entries;
    expect(text.slice(entry.keyFrom, entry.keyTo)).toBe('"a"');
    expect(text.slice(entry.value.from, entry.value.to)).toBe('[1, {"b": true}]');
  });

  it('places YAML keys and values, and the value of a key with none just after the key', () => {
    const text = 'a:\n  - x\nb:\n';
    const [root] = yamlTree(text)!;
    if (root.kind !== 'object') throw new Error('object expected');
    const [a, b] = root.entries;
    expect(text.slice(a.keyFrom, a.keyTo)).toBe('a');
    expect(a.value.kind).toBe('array');
    if (a.value.kind !== 'array') throw new Error('array expected');
    expect(text.slice(a.value.items[0].from, a.value.items[0].to)).toBe('x');
    expect(b.value).toMatchObject({ kind: 'null' });
    expect(b.value.from).toBe(b.value.to);
    expect(text.slice(b.keyTo, b.value.from)).toBe(':');
  });
});

describe('pathAt, nodeAtPath and formatDataPath', () => {
  const text = '{\n  "owners": [\n    {"name": "Aki", "first name": "A"}\n  ],\n  "n": 1\n}';
  const root = jsonTree(text)!;

  it('finds the path of the key or value under an offset, the deepest first', () => {
    expect(pathAt(root, text.indexOf('"Aki"') + 1)).toEqual([
      { key: 'owners', index: false },
      { key: '0', index: true },
      { key: 'name', index: false },
    ]);
    expect(pathAt(root, text.indexOf('"owners"') + 2)).toEqual([{ key: 'owners', index: false }]);
    // Just past a value still counts as on it.
    expect(pathAt(root, text.indexOf('1\n}') + 1)).toEqual([{ key: 'n', index: false }]);
    expect(pathAt(root, 0)).toEqual([]);
  });

  it('follows a path back to its node and key', () => {
    const found = nodeAtPath(root, [
      { key: 'owners', index: false },
      { key: '0', index: true },
      { key: 'first name', index: false },
    ])!;
    expect(text.slice(found.keyFrom!, found.keyTo!)).toBe('"first name"');
    expect(found.node).toMatchObject({ kind: 'string', text: 'A' });
    expect(nodeAtPath(root, [{ key: 'missing', index: false }])).toBeNull();
    expect(nodeAtPath(root, [{ key: '0', index: true }])).toBeNull();
  });

  it('writes a path with dots and brackets, quoting keys that are not plain words', () => {
    expect(
      formatDataPath([
        { key: 'owners', index: false },
        { key: '0', index: true },
        { key: 'first name', index: false },
        { key: 'id', index: false },
      ]),
    ).toBe('owners[0]["first name"].id');
    expect(formatDataPath([{ key: '2', index: true }])).toBe('[2]');
    expect(formatDataPath([])).toBe('');
  });
});
