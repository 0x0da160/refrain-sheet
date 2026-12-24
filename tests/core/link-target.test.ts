// SPDX-License-Identifier: MIT
/** What a link leads to (`link-target.ts`): only the web, mail and places in the file are ever opened. */
import { describe, expect, it } from 'vitest';
import { MAX_REF_COLUMN, MAX_REF_ROW } from '../../src/core/formula';
import {
  linkPlace,
  openableAddress,
  placeCells,
  placeTarget,
  shownTarget,
  typedAddress,
} from '../../src/core/link-target';

describe('openableAddress', () => {
  it('is the address of the web and of mail', () => {
    expect(openableAddress('https://example.com/a?b=c#d')).toBe('https://example.com/a?b=c#d');
    expect(openableAddress('HTTP://Example.com')).toBe('http://example.com/');
    expect(openableAddress('mailto:a@example.com?subject=x')).toBe('mailto:a@example.com?subject=x');
    expect(openableAddress('  https://例え.jp/ ')).toMatch(/^https:\/\/xn--/);
  });

  it('is nothing for a script, a program, a file or a name, however it is written', () => {
    const never = [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      '\u0001javascript:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'jav&#x61;script:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:x',
      'blob:https://example.com/x',
      'file:///C:/a.xlsx',
      '\\\\server\\share\\a.xlsx',
      '//example.com/a',
      'C:\\a.xlsx',
      'ms-excel:ofe|u|https://example.com/a.xlsx',
      'tel:0312345678',
      'ftp://example.com/',
      'a.xlsx',
      '#A1',
      'https://',
      'https:',
      '',
    ];
    for (const target of never) expect(openableAddress(target), JSON.stringify(target)).toBeNull();
  });

  it('agrees with a browser about the scheme of what it opens', () => {
    for (const target of ['ht\ntps://example.com/', '\u0000https://example.com/', 'https:example.com']) {
      const address = openableAddress(target);
      expect(new URL(address!).protocol).toBe('https:');
    }
  });
});

describe('typedAddress', () => {
  it('completes what a person types', () => {
    expect(typedAddress('example.com')).toBe('https://example.com');
    expect(typedAddress(' www.example.co.jp/a b ')).toBe('https://www.example.co.jp/a b');
    expect(typedAddress('localhost.test:8080/x')).toBe('https://localhost.test:8080/x');
    expect(typedAddress('taro@example.com')).toBe('mailto:taro@example.com');
    expect(typedAddress('http://example.com')).toBe('http://example.com');
    expect(typedAddress('mailto:taro@example.com')).toBe('mailto:taro@example.com');
  });

  it('takes nothing a press would not open', () => {
    for (const text of [
      '',
      'hello',
      'りんご',
      '1.5',
      '12:30',
      'javascript:alert(1)',
      'file:///a',
      '@a',
      'A1',
    ]) {
      expect(typedAddress(text), text).toBeNull();
    }
  });
});

describe('places in the file', () => {
  const cell = (top: number, left: number, bottom = top, right = left) => ({ top, left, bottom, right });

  it('are read with and without a sheet', () => {
    expect(linkPlace('#B5')).toEqual({ sheet: null, range: cell(4, 1) });
    expect(linkPlace('#Sheet2!$B$5:A1')).toEqual({ sheet: 'Sheet2', range: cell(0, 0, 4, 1) });
    expect(linkPlace("#'It''s 1'!C3")).toEqual({ sheet: "It's 1", range: cell(2, 2) });
    expect(linkPlace('#売上!C:D')).toEqual({ sheet: '売上', range: cell(0, 2, MAX_REF_ROW, 3) });
    expect(linkPlace('#S!2:4')).toEqual({ sheet: 'S', range: cell(1, 0, 3, MAX_REF_COLUMN) });
  });

  it('are none for anything else', () => {
    for (const target of [
      'B5',
      '#',
      '#S!',
      '#!A1',
      '#Name',
      '#A1:B2:C3',
      '#A1:C',
      '#S!B',
      "#'S!A1",
      'https://a.b/#A1',
    ]) {
      expect(linkPlace(target), target).toBeNull();
    }
  });

  it('are written so that they are read again', () => {
    for (const sheet of ['S', 'My Sheet', "It's", '売上', 'A1', '2026']) {
      const whole = [cell(0, 2, MAX_REF_ROW, 3), cell(1, 0, 3, MAX_REF_COLUMN)];
      for (const range of [cell(4, 1), cell(0, 0, 4, 1), ...whole]) {
        expect(linkPlace(placeTarget(sheet, range))).toEqual({ sheet, range });
      }
    }
    expect(placeTarget('My Sheet', cell(4, 1))).toBe("#'My Sheet'!B5");
    expect([placeCells(cell(4, 1)), placeCells(cell(4, 1, 8, 3))]).toEqual(['B5', 'B5:D9']);
  });

  it('are shown without the mark, as mail is without its scheme', () => {
    expect(shownTarget('#S!A1')).toBe('S!A1');
    expect(shownTarget('mailto:a@example.com')).toBe('a@example.com');
    expect(shownTarget('https://example.com/#a')).toBe('https://example.com/#a');
  });
});
