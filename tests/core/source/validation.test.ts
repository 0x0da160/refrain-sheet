// SPDX-License-Identifier: MIT
/** JSON/YAML syntax checking for the source worksheets (`src/core/source/validation.ts`). */
import { describe, expect, it } from 'vitest';
import { validateJson, validateYaml } from '../../../src/core/source/validation';

describe('validateJson', () => {
  it('accepts valid JSON and a blank sheet', () => {
    expect(validateJson('{"a": [1, 2]}')).toBeNull();
    expect(validateJson('  \n')).toBeNull();
  });

  it('reports the first error with its line and column', () => {
    const problem = validateJson('{\n "a" 1}');
    expect(problem).toMatchObject({ line: 2, col: 6, offset: 7, count: 1 });
    expect(problem?.message).not.toMatch(/position/);
  });

  it('finds the error itself when the message gives no position', () => {
    // V8 says only "Unexpected token '}'" here; the error is the bare word.
    const text = '{"a": [1, 2],\n "b": tru}';
    expect(validateJson(text)).toMatchObject({ offset: text.indexOf('tru'), line: 2 });
  });

  it('places a missing comma just after the value before it, where the comma goes', () => {
    const text = '{\n "a": 1\n "b": 2}';
    expect(validateJson(text)).toMatchObject({
      line: 2,
      col: 8,
      offset: text.indexOf('1') + 1,
      detail: { kind: 'reason', reason: 'jsonCommaOrBrace' },
    });
    expect(validateJson('[1\n 2]')).toMatchObject({ offset: 2, detail: { reason: 'jsonCommaOrBracket' } });
  });

  it('points at an extra comma before a closing bracket', () => {
    const object = '{"a": 1,\n}';
    expect(validateJson(object)).toMatchObject({
      offset: object.indexOf(','),
      detail: { kind: 'reason', reason: 'jsonTrailingComma' },
    });
    const list = '[1, 2, ]';
    expect(validateJson(list)).toMatchObject({
      offset: list.lastIndexOf(','),
      detail: { reason: 'jsonTrailingComma' },
    });
  });

  it('names the common errors so they can be said in the user’s language', () => {
    expect(validateJson('{"a": "open')?.detail).toMatchObject({ reason: 'jsonUnterminatedString' });
    expect(validateJson('{"a" 1}')?.detail).toMatchObject({ reason: 'jsonColon' });
    expect(validateJson("{'a': 1}")?.detail).toMatchObject({ reason: 'jsonPropertyName' });
    expect(validateJson('[1, 2')?.detail).toMatchObject({ reason: 'jsonUnexpectedEnd' });
    expect(validateJson('{"a": tru}')?.detail).toMatchObject({ reason: 'jsonUnexpected', char: 't' });
    expect(validateJson('{"a": -}')?.detail).toMatchObject({ reason: 'jsonBadNumber' });
    expect(validateJson('{} x')?.detail).toMatchObject({ reason: 'jsonTrailingText' });
  });

  it('places an unexpected end at the end of the text', () => {
    const text = '[1, 2';
    expect(validateJson(text)).toMatchObject({ offset: text.length, line: 1 });
  });
});

describe('validateYaml', () => {
  it('accepts valid YAML, several documents, and a blank sheet', () => {
    expect(validateYaml('a: 1\nb:\n  - x\n')).toBeNull();
    expect(validateYaml('---\na: 1\n---\nb: 2\n')).toBeNull();
    expect(validateYaml('')).toBeNull();
  });

  it('names the common errors so they can be said in the user’s language', () => {
    expect(validateYaml('a: 1\na: 2')?.detail).toEqual({ kind: 'reason', reason: 'duplicateKey', name: 'a' });
    expect(validateYaml('a:\n\t- x')?.detail).toMatchObject({ reason: 'yamlTabIndent' });
    expect(validateYaml('a: "open')?.detail).toMatchObject({ reason: 'yamlCloseQuote', char: '"' });
    expect(validateYaml('{a: 1')?.detail).toMatchObject({ reason: 'yamlFlowEnd', char: '}' });
    expect(validateYaml('key: value: x')?.detail).toMatchObject({ reason: 'yamlNestedMapping' });
    expect(validateYaml('a:\n  - 1\n - 2')?.detail).toMatchObject({ reason: 'yamlBadIndent' });
    expect(validateYaml('- a\nb: 1')?.detail).toMatchObject({ reason: 'yamlUnexpected' });
    expect(validateYaml('a: @b')?.detail).toMatchObject({ reason: 'yamlReservedStart', char: '@' });
    expect(validateYaml('a: |\n x\nb')?.detail).toMatchObject({ reason: 'yamlKeyNeedsValue' });
  });

  it('reports duplicate keys and tab indentation as errors', () => {
    expect(validateYaml('a: 1\na: 2')).toMatchObject({ line: 2, col: 1, message: 'Map keys must be unique' });
    expect(validateYaml('a:\n\tb: 1')?.line).toBe(2);
  });

  it('counts every error and reports the first', () => {
    const problem = validateYaml('a: 1\n b: 2');
    expect(problem).toMatchObject({ line: 1, col: 4 });
    expect(problem!.count).toBeGreaterThan(1);
    expect(problem!.message).not.toMatch(/at line/);
  });
});

describe('validateYaml likely mistakes', () => {
  it('reports a list item indented into the value above it', () => {
    const text = 'name: test\nlist:\n- a\n  - b\n';
    expect(validateYaml(text)).toMatchObject({
      line: 4,
      col: 3,
      detail: { kind: 'continuation', valueLine: 3 },
    });
  });

  it('reports a key indented under a scalar value, and stray brackets', () => {
    expect(validateYaml('k: v\n  x y: z\n')).not.toBeNull();
    expect(validateYaml('k: v\n  }}}{{{\n')).toMatchObject({ line: 2, col: 3 });
  });

  it('accepts ordinary wrapped prose and URLs', () => {
    expect(
      validateYaml('text: a long line\n  that wraps onto the next line\nurl: https://example.com/a\n'),
    ).toBeNull();
    expect(validateYaml('text: first\n  see https://example.com/x\n')).toBeNull();
  });

  it('reports an alias with no anchor', () => {
    expect(validateYaml('a: &x 1\nb: *y\n')).toMatchObject({
      line: 2,
      col: 4,
      detail: { kind: 'unknownAlias', name: 'y' },
    });
    expect(validateYaml('a: &x 1\nb: *x\n')).toBeNull();
  });
});
