// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOGS, getLocale, markedTemplate, setLocale, stripMarks, t } from '../../src/app/i18n';

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

describe('locale catalogs', () => {
  it('en and ja have exactly the same keys', () => {
    const enKeys = Object.keys(CATALOGS.en).sort();
    const jaKeys = Object.keys(CATALOGS.ja).sort();
    expect(jaKeys).toEqual(enKeys);
  });

  it('no catalog value is empty', () => {
    for (const catalog of Object.values(CATALOGS)) {
      for (const [key, value] of Object.entries(catalog)) {
        expect(value.length, `empty value for ${key}`).toBeGreaterThan(0);
      }
    }
  });

  // The typography rules in knowledge/ui/ui-writing-and-wording.md §3.
  describe('typography', () => {
    /** Technical reference text, where names next to code keep a space, and official names with one. */
    const REFERENCE = /^(formula\.fn\.|dialog\.formulaHelp\.|dialog\.sqlQuery\.help\.|font\.)/;
    const OFFICIAL = ['Google ドライブ', 'PDF に保存', 'や tomato', 'の ddd'];
    const KEYS = new Set([
      'Ctrl',
      'Cmd',
      'Alt',
      'Option',
      'Shift',
      'Enter',
      'Tab',
      'Esc',
      'Delete',
      'Backspace',
    ]);
    const JA = '[\\u3040-\\u309f\\u30a0-\\u30ff\\u4e00-\\u9fff\\u3005]';
    const CODE = '[A-Za-z0-9+$:=_./\\\\#(\\[{-]';
    const WORD = '[A-Za-z][A-Za-z0-9_-]*';
    const spaced = [
      new RegExp(`(?<!${CODE})(${WORD}) (?=${JA})`, 'g'),
      new RegExp(`(?<=${JA}) (${WORD})(?!${CODE})`, 'g'),
    ];
    const isName = (word: string): boolean =>
      (word.match(/[A-Za-z]/g)?.length ?? 0) >= 2 && !KEYS.has(word) && !/^[A-Z]{1,3}\d+$/.test(word);

    it('Japanese puts no space between a Latin name and Japanese text', () => {
      const offending: string[] = [];
      for (const [key, value] of Object.entries(CATALOGS.ja)) {
        if (REFERENCE.test(key)) continue;
        const text = OFFICIAL.reduce((v, name) => v.split(name).join('·'), value);
        for (const pattern of spaced) {
          for (const match of text.matchAll(pattern)) {
            if (isName(match[1])) offending.push(`${key}: …${match[0]}…`);
          }
        }
      }
      expect(offending).toEqual([]);
    });

    it('Japanese writes a colon as an ASCII colon', () => {
      const offending = Object.entries(CATALOGS.ja).filter(
        ([key, v]) => !REFERENCE.test(key) && v.includes('：'),
      );
      expect(offending.map(([key]) => key)).toEqual([]);
    });

    it('English uses straight quotes and apostrophes', () => {
      const offending = Object.entries(CATALOGS.en).filter(([, v]) => /[“”’]/.test(v));
      expect(offending.map(([key]) => key)).toEqual([]);
    });
  });

  // The formatting marks of knowledge/ui/ui-writing-and-wording.md §3.2 (src/ui/formatted-text.ts).
  it('closes every formatting mark on the line it opens, and both languages mark the same keys', () => {
    for (const [locale, catalog] of Object.entries(CATALOGS)) {
      for (const [key, value] of Object.entries(catalog)) {
        if (key.startsWith('sample.')) continue;
        for (const line of value.split('\n')) {
          expect(line.split('**').length % 2, `${locale} ${key}: unclosed **`).toBe(1);
          expect(line.split('`').length % 2, `${locale} ${key}: unclosed backquote`).toBe(1);
        }
      }
    }
    const marked = (value: string): boolean => /\*\*|`/.test(value);
    for (const key of Object.keys(CATALOGS.en)) {
      if (key.startsWith('sample.')) continue;
      expect(marked(CATALOGS.ja[key]), `marks in one language only: ${key}`).toBe(marked(CATALOGS.en[key]));
    }
  });

  it('en and ja use the same substitution placeholders per key', () => {
    for (const key of Object.keys(CATALOGS.en)) {
      expect(placeholders(CATALOGS.ja[key] ?? ''), `placeholder mismatch for ${key}`).toEqual(
        placeholders(CATALOGS.en[key]),
      );
    }
  });
});

describe('t()', () => {
  afterEach(() => setLocale('en'));

  it('translates in the current locale', () => {
    setLocale('ja');
    expect(getLocale()).toBe('ja');
    expect(t('menu.file')).toBe('ファイル');
    setLocale('en');
    expect(t('menu.file')).toBe('File');
  });

  it('falls back to English, then to the key itself', () => {
    setLocale('ja');
    // Every real key exists in both catalogs; a fabricated key must fall
    // back to the key text instead of crashing.
    expect(t('nonexistent.key')).toBe('nonexistent.key');
  });

  it('drops the formatting marks, but never from a parameter or a sample document', () => {
    setLocale('en');
    expect(markedTemplate('dialog.convert.note')).toContain('**The original CSV file is not changed**');
    expect(t('dialog.convert.note')).toContain(
      'saving creates an .rsf file. The original CSV file is not changed.',
    );
    expect(t('dialog.unsaved.messageOne', { name: '**a** `b`' })).toContain('"**a** `b`"');
    expect(t('sample.notes.text')).toBe(CATALOGS.en['sample.notes.text']);
    expect(stripMarks('a **b** `c`')).toBe('a b c');
  });

  it('substitutes parameters', () => {
    setLocale('en');
    expect(t('status.cell', { row: 3, col: 7 })).toBe('Row 3, Column 7');
    expect(t('find.count', { matches: 5, cells: 2 })).toBe('5 matches in 2 cells');
  });

  it('leaves unknown placeholders intact', () => {
    expect(t('status.cell', { row: 1 })).toBe('Row 1, Column {col}');
  });
});
