// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { matchesInValue } from '../../../src/core/search';
import { markedText, rangesInShown } from '../../../src/ui/find/marks';
import { caretOffsetFromPoint } from '../../../src/ui/grid/cell-paint';
import { el } from '../../../src/ui/dom';
import { q } from '../../support/search';

function host(nodes: Node[]): HTMLElement {
  const div = document.createElement('div');
  div.append(...nodes);
  return div;
}

describe('markedText', () => {
  it('wraps each range in a mark and keeps the rest as text', () => {
    const div = host(
      markedText('one cat, two cats', [
        { start: 4, end: 7 },
        { start: 13, end: 16 },
      ]),
    );
    expect(div.textContent).toBe('one cat, two cats');
    const marks = Array.from(div.querySelectorAll('mark'));
    expect(marks.map((m) => m.textContent)).toEqual(['cat', 'cat']);
    expect(marks.every((m) => m.className === 'find-hit')).toBe(true);
  });

  it('emphasizes only the ranges it is told to', () => {
    const div = host(
      markedText(
        'a b a',
        [
          { start: 0, end: 1 },
          { start: 4, end: 5 },
        ],
        (i) => i === 1,
      ),
    );
    expect(div.querySelectorAll('mark.find-hit')).toHaveLength(2);
    expect(div.querySelectorAll('mark.find-hit-current')).toHaveLength(1);
    expect(div.querySelector('mark.find-hit-current')?.previousSibling?.textContent).toBe(' b ');
  });

  it('sets matched text as text, never as markup', () => {
    const div = host(markedText('<b>x</b> x', [{ start: 0, end: 8 }]));
    expect(div.querySelector('b')).toBeNull();
    expect(div.querySelector('mark')?.textContent).toBe('<b>x</b>');
  });

  it('skips empty ranges, and yields nothing for empty text', () => {
    expect(markedText('', [])).toEqual([]);
    const div = host(markedText('abc', [{ start: 1, end: 1 }]));
    expect(div.querySelector('mark')).toBeNull();
    expect(div.textContent).toBe('abc');
  });
});

describe('rangesInShown', () => {
  const found = (input: string, pattern: string) => matchesInValue(input, q(pattern, { regex: true }));

  it('moves what was found in the input by the gap the number format leaves before the text', () => {
    expect(rangesInShown(found('ab cab', 'ab'), 'ab cab', '  ab cab ')).toEqual([
      { start: 2, end: 4 },
      { start: 6, end: 8 },
    ]);
    expect(rangesInShown(found(' ab', 'ab'), ' ab', 'ab')).toEqual([{ start: 0, end: 2 }]);
  });

  it('leaves out a match whose text is not all there', () => {
    // The gap in the input is part of the match, and is not shown.
    expect(rangesInShown(found(' ab ab', '\\s+ab'), ' ab ab', 'ab ab')).toEqual([{ start: 2, end: 5 }]);
    // The cell was changed after the search.
    expect(rangesInShown(found('ab cab', 'ab'), 'xx cab', 'xx cab')).toEqual([{ start: 4, end: 6 }]);
  });
});

describe('caretOffsetFromPoint across find marks', () => {
  it('counts the marked and plain text before a hit, in document order', () => {
    const cell = el('div', { className: 'vcell' }, markedText('ab cd ef', [{ start: 3, end: 5 }]));
    document.body.append(cell);
    const last = cell.lastChild as Text;
    Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: last, offset: 2 }) });
    try {
      // 'ab ' (3) + the marked 'cd' (2) + 2 characters into ' ef'.
      expect(caretOffsetFromPoint(cell, 0, 0)).toBe(7);
    } finally {
      Reflect.deleteProperty(document, 'caretPositionFromPoint');
      cell.remove();
    }
  });
});
