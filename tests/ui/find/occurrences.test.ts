// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from 'vitest';
import { SearchRun, type SearchedSheet } from '../../../src/core/search-run';
import type { FindHighlight, TextRange } from '../../../src/ui/find/marks';
import { paintFindHighlights, snippetAround } from '../../../src/ui/find/occurrences';
import { doc } from '../../support/helpers';
import { csvSheet, q, readAll } from '../../support/search';

describe('snippetAround', () => {
  it('shows the whole line holding the anchor, marking the ranges in it', () => {
    const value = 'one cat\ntwo cat cat\nthree';

    const snippet = snippetAround(
      value,
      { start: 12, end: 15 },
      [
        { start: 12, end: 15 },
        { start: 16, end: 19 },
      ],
      120,
    );

    expect(snippet).toEqual({
      text: 'two cat cat',
      marks: [
        { start: 4, end: 7 },
        { start: 8, end: 11 },
      ],
    });
  });

  it('shows a window of a long line centred on the anchor, with ellipses where it was cut', () => {
    const value = `${'a'.repeat(50)}cat${'b'.repeat(50)}`;

    const snippet = snippetAround(value, { start: 50, end: 53 }, [{ start: 50, end: 53 }], 20);

    expect(snippet).toEqual({ text: '…aaaaaaaacatbbbbbbbbb…', marks: [{ start: 9, end: 12 }] });
  });

  it('clips a mark that runs past the window to the window', () => {
    const value = 'x'.repeat(100);

    const snippet = snippetAround(value, { start: 0, end: 30 }, [{ start: 0, end: 30 }], 20);

    expect(snippet).toEqual({ text: `…${'x'.repeat(20)}…`, marks: [{ start: 1, end: 21 }] });
  });

  it('shows nothing and marks nothing for an empty anchor in an empty text', () => {
    expect(snippetAround('', { start: 0, end: 0 }, [], 120)).toEqual({ text: '', marks: [] });
  });
});

describe('paintFindHighlights', () => {
  const query = q('a+b', { regex: true });
  const setup = () => {
    const grid = { setFindHighlight: vi.fn<(highlight: FindHighlight | null) => void>() };
    const text = { findSelection: { start: 0, end: 0 }, setMatches: vi.fn(), revealMatch: vi.fn() };
    const view = { active: true, findSurface: text, flushCommit: vi.fn() };
    return { grid, text, view };
  };

  it('has to be painted again once rows it knew nothing of were read', () => {
    const { grid } = setup();
    // The first cell is too long to be over in no time, so reading can end behind it.
    const found = new SearchRun([csvSheet(doc(`ab${'-'.repeat(100)}\nb\nab\nab\n`))], query);
    const isOld = paintFindHighlights(grid, [], { found, query, source: null, current: null, sheetId: '' });
    found.read(() => false);
    const cell = grid.setFindHighlight.mock.lastCall![0]!.found!;
    expect(cell(0, 0)).toHaveLength(1);
    expect(isOld()).toBe(false);
    expect(cell(2, 0)).toEqual([]);
    expect(isOld()).toBe(false);
    readAll(found);
    expect(isOld()).toBe(true);
  });

  it('has to be painted again once the text of the worksheet was read', () => {
    const { grid, text, view } = setup();
    const notes: SearchedSheet = {
      id: 'notes',
      name: 'Notes',
      rowCount: 1,
      fieldCount: () => 1,
      getValue: () => 'ab or b',
      oneText: true,
    };
    const found = new SearchRun([{ ...csvSheet(doc('b\nb\n')), id: 'rows' }, notes], query);
    found.read(() => false);
    const paint = { found, query, source: view, current: null, sheetId: 'notes' };
    const isOld = paintFindHighlights(grid, [view], paint);
    expect(grid.setFindHighlight).toHaveBeenLastCalledWith(null);
    expect(text.setMatches).toHaveBeenLastCalledWith([], -1, '');
    expect(isOld()).toBe(false);
    readAll(found);
    expect(isOld()).toBe(true);
    const isOldAgain = paintFindHighlights(grid, [view], paint);
    const range = expect.objectContaining({ start: 0, end: 2 }) as TextRange;
    expect(text.setMatches).toHaveBeenLastCalledWith([range], -1, 'ab or b');
    expect(isOldAgain()).toBe(false);
  });

  it('leaves it to the grid to find a plain text, which takes no time', () => {
    const { grid } = setup();
    const text = q('ab');
    const found = new SearchRun([csvSheet(doc('ab\n'))], text);
    paintFindHighlights(grid, [], { found, query: text, source: null, current: null, sheetId: '' });
    expect(grid.setFindHighlight).toHaveBeenLastCalledWith({ query: text, current: null, found: null });
  });
});
