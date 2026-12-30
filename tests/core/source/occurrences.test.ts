// SPDX-License-Identifier: MIT
/** The word at a place, and where else a text has the same characters (`src/core/source/occurrences.ts`). */
import { describe, expect, it } from 'vitest';
import { nextSame, sameAs, wordAt } from '../../../src/core/source/occurrences';

/** The word at `|` in `marked`, or null. */
function word(marked: string): string | null {
  const offset = marked.indexOf('|');
  const line = marked.slice(0, offset) + marked.slice(offset + 1);
  const span = wordAt(line, offset);
  return span && line.slice(span.from, span.to);
}

describe('the word at a place', () => {
  it('is a whole name in code, also with the caret right behind it', () => {
    expect(word('let row_|total2 = 1')).toBe('row_total2');
    expect(word('|let x')).toBe('let');
    expect(word('let| x')).toBe('let');
    expect(word('a.leng|th')).toBe('length');
    expect(word('$|name')).toBe('$name');
    expect(word('naïve|')).toBe('naïve');
  });

  it('is one word of Japanese, not everything up to the next space', () => {
    expect(word('売上|を集計する')).toBe('を');
    expect(word('売|上を集計する')).toBe('売上');
    expect(word('売上を集計する|')).toBe('する');
    expect(word('total|売上')).toBe('売上');
    expect(word('データ|')).toBe('データ');
  });

  it('is none between other characters', () => {
    expect(word('a + | b')).toBeNull();
    expect(word('|')).toBeNull();
    expect(word('😀|')).toBeNull();
  });

  it('keeps a character of two halves whole', () => {
    expect(word('𠮷野家|')).toMatch(/家$/);
    expect(word('|𠮷')).toBe('𠮷');
  });
});

describe('the same characters elsewhere', () => {
  /** The places like the first stretch in `[` `]`, as the text with each in brackets. */
  function marks(marked: string): string {
    const from = marked.indexOf('[');
    const to = marked.indexOf(']') - 1;
    const text = marked.replace('[', '').replace(']', '');
    let out = '';
    let at = 0;
    for (const span of sameAs(text, { from, to })) {
      out += `${text.slice(at, span.from)}[${text.slice(span.from, span.to)}]`;
      at = span.to;
    }
    return out + text.slice(at);
  }

  it('are whole names when a whole name is selected', () => {
    expect(marks('[id] = row.id; width = hid + id2; id')).toBe('[id] = row.[id]; width = hid + id2; [id]');
  });

  it('are anywhere when a part of a name is selected', () => {
    expect(marks('to[ta]l data')).toBe('to[ta]l da[ta]');
  });

  it('are anywhere in Japanese', () => {
    expect(marks('[売上]と売上高、総売上')).toBe('[売上]と[売上]高、総[売上]');
  });

  it('tell upper and lower case apart, and can go over a line break', () => {
    expect(marks('[Id] id Id')).toBe('[Id] id [Id]');
    expect(marks('[a;\nb]; a;\nb;')).toBe('[a;\nb]; [a;\nb];');
  });

  it('are none over another', () => {
    expect(marks('[--]----')).toBe('[--][--][--]');
    expect([...sameAs('abc', { from: 1, to: 1 })]).toEqual([]);
  });
});

describe('the next one', () => {
  const text = 'x a x b x';

  it('comes after the last one added, and goes on from the start of the text', () => {
    const first = { from: 4, to: 5 };
    const second = nextSame(text, first, [first])!;
    expect(second).toEqual({ from: 8, to: 9 });
    const third = nextSame(text, second, [first, second])!;
    expect(third).toEqual({ from: 0, to: 1 });
    expect(nextSame(text, third, [first, second, third])).toBeNull();
  });
});
