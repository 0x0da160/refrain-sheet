// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { CODE_EXTENSIONS, codeLanguageOf } from '../../../src/core/source/code-language';

describe('codeLanguageOf', () => {
  it.each([
    ['query.sql', 'sql'],
    ['app.LOG', 'log'],
    ['設定.ini', 'ini'],
    ['.env', 'ini'],
    ['集計.ps1', 'powershell'],
    ['a.b.py', 'python'],
    ['Module1.bas', 'vba'],
    ['feed.xml', 'html'],
  ] as const)('tells the language of %s by its extension', (name, language) => {
    expect(codeLanguageOf(name)).toBe(language);
  });

  it.each(['memo.txt', 'table.csv', 'sql', 'constructor', 'query.sql.txt', ''])(
    'knows no language for "%s"',
    (name) => {
      expect(codeLanguageOf(name)).toBeNull();
    },
  );

  it('lists each extension once, in the form a file dialog takes', () => {
    expect(new Set(CODE_EXTENSIONS).size).toBe(CODE_EXTENSIONS.length);
    for (const extension of CODE_EXTENSIONS) {
      expect(extension).toMatch(/^\.[a-z0-9]+$/);
    }
  });
});
