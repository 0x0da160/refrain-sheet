// SPDX-License-Identifier: MIT
/**
 * A search that reads every row, a part at a time (`src/core/search-run.ts`):
 * what it says before it has read all of them, how a move has the rows it needs
 * read first, and that in whatever order the rows are read, it finds what a
 * plain look at every cell finds.
 */
import { describe, expect, it, vi } from 'vitest';
import { matchesInValue } from '../../src/core/search';
import {
  sameStop,
  SearchRun,
  type Direction,
  type Place,
  type SearchedSheet,
  type Stop,
} from '../../src/core/search-run';
import { doc } from '../support/helpers';
import { csvSheet, q, readAll, type Query } from '../support/search';

function grid(id: string, rows: string[][]): SearchedSheet {
  return {
    id,
    name: `Sheet ${id}`,
    rowCount: rows.length,
    fieldCount: (row) => rows[row].length,
    getValue: (row, col) => rows[row][col],
  };
}

function text(id: string, value: string): SearchedSheet {
  return { ...grid(id, [[value]]), oneText: true };
}

/** Says yes `times` times, then no. */
function times(count: number): () => boolean {
  let left = count;
  return () => left-- > 0;
}

const always = (): boolean => true;
const never = (): boolean => false;

const csv = (content: string): SearchedSheet => csvSheet(doc(content));

/** Behind what a cell holds: `more()` is asked after a cell this long, whatever is looked for. */
const LONG = ' '.repeat(5000);

/** Where a stop is, short enough to compare: worksheet, row, column and place in the text. */
const at = ({ sheet, row, col, ranges }: Stop): string =>
  `${sheet.id}:${row}:${col}${sheet.oneText ? `@${ranges[0].start}` : ''}`;

const from = (sheetId: string, row: number, col = 0, past = false): Place => ({ sheetId, row, col, past });

/** Ask for a move, reading what it needs `more` at a time. */
function move(run: SearchRun, place: Place, direction: Direction, more = never): string | null {
  for (;;) {
    const found = run.find(place, direction);
    if (found?.kind !== 'gap') {
      return found && `${at(found.stop)}${found.wrapped ? ' wrapped' : ''}`;
    }
    run.read(more, found);
  }
}

describe('SearchRun', () => {
  it('counts the matches and the cells they are in', () => {
    const run = readAll(new SearchRun([csv('apple,grape apple\npineapple apple,pear\n')], q('apple')));
    expect(run.result()).toEqual({
      complete: true,
      value: { matches: 4, cells: 3, sheets: 1, stops: 3 },
      rows: 2,
    });
    expect(run.first(10, false).map(at)).toEqual([':0:0', ':0:1', ':1:0']);
  });

  it('searches every worksheet in order, and says how many hold a match', () => {
    const sheets = [grid('a', [['foo'], ['x']]), grid('b', [['x']]), grid('c', [['foo', 'foo foo']])];
    const run = readAll(new SearchRun(sheets, q('foo')));
    expect(run.result()).toMatchObject({
      complete: true,
      value: { matches: 4, cells: 3, sheets: 2, stops: 3 },
    });
    expect(run.first(10, false).map(at)).toEqual(['a:0:0', 'c:0:0', 'c:0:1']);
  });

  it('says how far it is, and calls no count final before the last row is read', () => {
    const rows = Array.from({ length: 1000 }, (_, row) => [row % 10 === 0 ? 'x' : '-']);
    const run = new SearchRun([grid('a', rows)], q('x'));
    expect(run.result()).toEqual({
      complete: false,
      partial: { matches: 0, cells: 0, sheets: 0, stops: 0 },
      rowsRead: 0,
      rows: 1000,
      why: 'reading',
    });
    run.read(never);
    const early = run.result();
    expect(early.complete).toBe(false);
    if (!early.complete) {
      expect(early.rowsRead).toBeGreaterThan(0);
      expect(early.rowsRead).toBeLessThan(1000);
      expect(early.partial.matches).toBe(Math.ceil(early.rowsRead / 10));
    }
    readAll(run);
    expect(run.result()).toMatchObject({ complete: true, value: { matches: 100 }, rows: 1000 });
  });

  it('has nothing to read in a document without rows', () => {
    const run = new SearchRun([grid('a', [])], q('x'));
    expect(run.ended).toBe(true);
    expect(run.result()).toMatchObject({ complete: true, value: { stops: 0 }, rows: 0 });
    expect(run.find(from('a', 0), 1)).toBeNull();
    run.read(always);
    expect(run.first(10, true)).toEqual([]);
  });

  it('stops at each occurrence in a worksheet that holds one text', () => {
    const run = readAll(new SearchRun([text('t', 'cat dog cat')], q('cat')));
    expect(run.result()).toMatchObject({ value: { matches: 2, cells: 1, stops: 2 } });
    expect(run.occurrencesIn('t')?.map(({ ranges }) => ranges.map(({ start, end }) => [start, end]))).toEqual(
      [[[0, 3]], [[8, 11]]],
    );
  });

  it('tells rows without a match from rows not read yet', () => {
    const sheets = [grid('a', [[`x${LONG}`], [LONG], ['x']]), text('t', 'x')];
    const run = new SearchRun(sheets, q('x'));
    run.read(times(1));
    expect(run.rangesAt('a', 0, 0)).toHaveLength(1);
    expect(run.rangesAt('a', 1, 0)).toEqual([]);
    expect(run.rangesAt('a', 2, 0)).toBeNull();
    expect(run.occurrencesIn('t')).toBeNull();
    readAll(run);
    expect(run.rangesAt('a', 2, 0)).toHaveLength(1);
    expect(run.occurrencesIn('t')).toHaveLength(1);
    expect(run.rangesAt('gone', 0, 0)).toBeNull();
    expect(run.occurrencesIn('gone')).toBeNull();
  });

  it('asks whether to go on after a long cell, or after many cells that take no time', () => {
    const asked = (cells: string[], query: Query): number => {
      const more = vi.fn(always);
      new SearchRun([grid('a', [cells])], query).read(more);
      return more.mock.calls.length;
    };
    const short = Array.from({ length: 1000 }, () => 'aab');
    const pattern = q('a+b', { regex: true });
    for (const query of [q('ab'), pattern]) {
      expect(asked(short, query)).toBe(3);
      expect(asked([`ab${LONG}`, `ab${LONG}`, 'ab', 'ab'], query)).toBe(2);
    }
    // How long a cell has to be depends on the pattern.
    const middling = Array.from({ length: 10 }, () => 'a'.repeat(100));
    expect(asked(middling, q('ab'))).toBe(0);
    expect(asked(middling, pattern)).toBe(9);
  });

  it('reads a row in several parts when each cell can take long', () => {
    const sheet = grid('a', [
      [`ab${LONG}`, LONG, `aab${LONG}`, 'ab'],
      ['b', 'ab', 'b', 'b'],
    ]);
    const run = new SearchRun([sheet], q('a+b', { regex: true }));
    run.read(never);
    // One cell was read, and a row counts only when all of it is.
    expect(run.result()).toMatchObject({ rowsRead: 0, partial: { matches: 0 } });
    run.read(times(1));
    expect(run.result()).toMatchObject({ rowsRead: 0, partial: { matches: 0 } });
    readAll(run);
    expect(run.first(10, false).map(at)).toEqual(['a:0:0', 'a:0:2', 'a:0:3', 'a:1:1']);
  });

  it('reads a row again from its start when another place was read in between', () => {
    const sheet = grid('a', [[`ab${LONG}`, 'ab', 'ab'], ['b'], ['ab']]);
    const run = new SearchRun([sheet], q('ab'));
    run.read(never); // the first cell
    expect(move(run, from('a', 2), 1)).toBe('a:2:0');
    readAll(run);
    expect(run.result()).toMatchObject({ value: { matches: 4, cells: 4 } });
  });
});

describe('a cell a pattern takes too long to search', () => {
  const slow = q('(a+)+\\1?b', { regex: true });
  const long = 'a'.repeat(3000);

  it('ends the search, which keeps what it found before that cell', () => {
    const run = readAll(new SearchRun([csv(`x,aab\naab,${long}\naab,x\n`)], slow));
    expect(run.result()).toEqual({
      complete: false,
      partial: { matches: 2, cells: 2, sheets: 1, stops: 2 },
      rowsRead: 1,
      rows: 3,
      why: 'pattern-too-slow',
    });
    expect(run.first(10, true).map(at)).toEqual([':0:1', ':1:0']);
    expect(run.rangesAt('', 1, 0)).toHaveLength(1);
    expect(run.rangesAt('', 2, 0)).toBeNull();
  });

  it('is not said to be complete when that cell is in the last row', () => {
    const run = readAll(new SearchRun([csv(`aab\n${long}\n`)], slow));
    expect(run.result()).toMatchObject({ complete: false, rowsRead: 1, rows: 2 });
  });

  it('leaves the moves among the matches that were found', () => {
    const run = readAll(new SearchRun([csv(`aab\nx\n${long}\naab\n`)], slow));
    expect(move(run, from('', 0), 1)).toBe(':0:0');
    expect(move(run, from('', 0, 0, true), 1)).toBe(':0:0 wrapped');
    expect(move(run, from('', 3), -1)).toBe(':0:0');
    run.read(always);
    expect(run.result()).toMatchObject({ rowsRead: 2 });
  });

  it('never searches it again, however many matches come before it in its row', () => {
    const many = Array.from({ length: 300 }, () => 'ab').join(',');
    const run = readAll(new SearchRun([csv(`${many},${long}\n`)], slow));
    expect(run.result()).toMatchObject({ partial: { matches: 300, cells: 300 } });
    expect(run.first(1000, true)).toHaveLength(300);
    expect(move(run, from('', 0), -1)).toBe(':0:0');
    expect(run.rangesAt('', 0, 300)).toEqual([]);
  });
});

describe('the document changed after it was read', () => {
  it('gives no matches for rows that are gone, and stops at a cell that now takes too long', () => {
    // More matches than a part keeps, so their cells are read again when they are asked for.
    const rows = Array.from({ length: 300 }, () => Array.from({ length: 10 }, () => 'aab'));
    const sheet: SearchedSheet = {
      id: '',
      name: '',
      get rowCount() {
        return rows.length;
      },
      fieldCount: (row) => (row < rows.length ? rows[row].length : 0),
      getValue: (row, col) => rows[row][col],
    };
    const run = readAll(new SearchRun([sheet], q('(a+)+\\1?b', { regex: true })));
    expect(run.result()).toMatchObject({ value: { matches: 3000 } });
    rows.length = 200;
    rows[150][5] = 'a'.repeat(3000);
    expect(run.rangesAt('', 150, 4)).toHaveLength(1);
    expect(run.rangesAt('', 150, 5)).toEqual([]);
    expect(run.rangesAt('', 250, 0)).toEqual([]);
  });

  it('finds a match again in its cell, unless it is not there any more', () => {
    const rows = [['cat', 'dog'], ['cat']];
    const before = readAll(new SearchRun([grid('a', rows), text('t', 'a cat, a cat')], q('cat')));
    const [first, , , second] = before.first(10, false);
    rows[0][0] = 'the cat';
    const after = new SearchRun([grid('a', rows), text('t', 'x cat, a dog')], q('cat'));
    expect(after.again(first)?.ranges).toMatchObject([{ start: 4, end: 7 }]);
    expect(after.again(second)).toBeNull();
    rows[0][0] = 'dog';
    expect(after.again(first)).toBeNull();
    rows.shift();
    rows.shift();
    expect(new SearchRun([grid('a', rows)], q('cat')).again(first)).toBeNull();
    expect(new SearchRun([], q('cat')).again(first)).toBeNull();
  });
});

describe('a move to a match', () => {
  const rows = Array.from({ length: 5000 }, (_, row) => [row === 100 || row === 4000 ? 'x' : '-', '-']);

  it('has only the rows on its way read, from where it starts', () => {
    const run = new SearchRun([grid('a', rows)], q('x'));
    expect(move(run, from('a', 3990), 1)).toBe('a:4000:0');
    const { rowsRead } = run.result() as { rowsRead: number };
    expect(rowsRead).toBeLessThan(300);
    // The other matches are still to be counted, and the first of them is not known yet.
    expect(run.result()).toMatchObject({ complete: false, partial: { stops: 1 } });
    expect(run.first(10, false)).toEqual([]);
    expect(run.first(10, true).map(at)).toEqual(['a:4000:0']);
  });

  it('goes back in the same way, reading upwards', () => {
    const run = new SearchRun([grid('a', rows)], q('x'));
    expect(move(run, from('a', 4100), -1)).toBe('a:4000:0');
    expect((run.result() as { rowsRead: number }).rowsRead).toBeLessThan(500);
    expect(move(run, from('a', 4000, 0, true), -1)).toBe('a:100:0');
  });

  it('goes round at either end and says so', () => {
    const run = new SearchRun([grid('a', rows)], q('x'));
    expect(move(run, from('a', 4000, 0, true), 1)).toBe('a:100:0 wrapped');
    expect(move(run, from('a', 100, 0, true), -1)).toBe('a:4000:0 wrapped');
    expect(move(run, from('a', 100), -1)).toBe('a:100:0');
  });

  it('comes back to the only match, and finds nothing only when all rows are read', () => {
    const one = new SearchRun([grid('a', [['-'], ['x'], ['-']])], q('x'));
    expect(move(one, from('a', 1, 0, true), 1)).toBe('a:1:0 wrapped');
    expect(move(one, from('a', 1, 0, true), -1)).toBe('a:1:0 wrapped');
    const none = new SearchRun([grid('a', rows)], q('nothing'));
    expect(none.find(from('a', 9), 1)).toMatchObject({ kind: 'gap', row: 9 });
    expect(move(none, from('a', 9), 1)).toBeNull();
    expect(none.result()).toMatchObject({ complete: true, value: { stops: 0 } });
  });

  it('goes on from what is selected in a text', () => {
    const run = new SearchRun([text('t', 'cat dog cat dog cat')], q('cat'));
    const selected = (start: number, end: number, past = false): Place => ({
      ...from('t', 0, 0, past),
      range: { start, end },
    });
    expect(move(run, selected(0, 0), 1)).toBe('t:0:0@0');
    expect(move(run, selected(0, 3), 1)).toBe('t:0:0@8');
    expect(move(run, selected(9, 9), 1)).toBe('t:0:0@16');
    expect(move(run, selected(17, 17), 1)).toBe('t:0:0@0 wrapped');
    expect(move(run, selected(16, 19), -1)).toBe('t:0:0@8');
    expect(move(run, selected(5, 5), -1)).toBe('t:0:0@0');
    expect(move(run, selected(2, 2), -1)).toBe('t:0:0@16 wrapped');
  });

  it('goes past a match that holds no text, which would otherwise be found again', () => {
    const run = new SearchRun([text('t', 'aXb')], q('X*', { regex: true }));
    const past = (start: number, end: number): Place => ({ ...from('t', 0, 0, true), range: { start, end } });
    expect(move(run, past(0, 0), 1)).toBe('t:0:0@1');
    expect(move(run, past(1, 2), 1)).toBe('t:0:0@2');
    expect(move(run, past(2, 2), 1)).toBe('t:0:0@3');
    expect(move(run, past(3, 3), -1)).toBe('t:0:0@2');
  });

  it('starts from the first cell when the worksheet it starts on is not searched', () => {
    const run = new SearchRun([grid('a', [['x']])], q('x'));
    expect(move(run, from('gone', 7), 1)).toBe('a:0:0 wrapped');
  });
});

/** A small random number generator, so that a failure can be repeated. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (state >>> 0) % below;
  };
}

/** Worksheets with rows of different lengths, some empty, some full of matches, and one that holds a text. */
function randomSheets(pick: (below: number) => number): SearchedSheet[] {
  return Array.from({ length: 1 + pick(4) }, (_, index) => {
    const id = `s${index}`;
    const dense = pick(3) === 0;
    // A read can end after a long cell, so also in the middle of a row.
    const value = (): string =>
      (pick(dense ? 2 : 40) === 0 ? 'ab'.repeat(1 + pick(3)) : 'b-'.repeat(pick(3))) +
      (pick(20) === 0 ? LONG : '');
    if (pick(4) === 0) {
      return text(id, Array.from({ length: pick(300) }, value).join(' '));
    }
    return grid(
      id,
      Array.from({ length: pick(400) }, () => Array.from({ length: pick(5) }, value)),
    );
  });
}

/** Every stop, found by looking at every cell. */
function everyStop(sheets: readonly SearchedSheet[], query: Query): Stop[] {
  return sheets.flatMap((sheet) =>
    Array.from({ length: sheet.rowCount }, (_, row) =>
      Array.from({ length: sheet.fieldCount(row) }, (__, col) => {
        const ranges = matchesInValue(sheet.getValue(row, col), query);
        if (sheet.oneText) {
          return ranges.map((range) => ({ sheet, row, col, ranges: [range] }));
        }
        return ranges.length > 0 ? [{ sheet, row, col, ranges }] : [];
      }).flat(),
    ).flat(),
  );
}

/** Where a move from `place` leads, found by looking at every stop in turn. */
function expectedMove(stops: Stop[], order: string[], place: Place, direction: Direction): string | null {
  const beyond = (stop: Stop): boolean => {
    const ahead =
      order.indexOf(stop.sheet.id) - order.indexOf(place.sheetId) ||
      stop.row - place.row ||
      stop.col - place.col;
    if (ahead !== 0 || !stop.sheet.oneText || !place.range) {
      return ahead === 0 ? !place.past : ahead * direction > 0;
    }
    const [{ start, end }] = stop.ranges;
    if (place.past) {
      return (start - place.range.start) * direction > 0;
    }
    return direction === 1 ? start >= place.range.end : end <= place.range.start;
  };
  const turned = direction === 1 ? stops : [...stops].reverse();
  const next = turned.find(beyond);
  if (next) {
    return at(next);
  }
  return turned.length > 0 ? `${at(turned[0])} wrapped` : null;
}

describe('whatever is read first', () => {
  it.each(Array.from({ length: 60 }, (_, seed) => seed))('finds what every cell holds (seed %i)', (seed) => {
    const pick = numbers(seed + 1);
    const sheets = randomSheets(pick);
    const order = sheets.map(({ id }) => id);
    const query = pick(2) === 0 ? q('ab') : q('(ab)+', { regex: true });
    const stops = everyStop(sheets, query);
    const run = new SearchRun(sheets, query);
    const place = (): Place => {
      const sheet = sheets[pick(sheets.length)];
      // Half the moves start on a match, as they do after another move.
      const known = pick(2) === 0 && stops.length > 0 ? stops[pick(stops.length)] : null;
      const start = pick(600);
      return known
        ? { ...from(known.sheet.id, known.row, known.col, true), range: known.ranges[0] }
        : {
            ...from(sheet.id, pick(sheet.rowCount + 2), pick(5), false),
            ...(sheet.oneText ? { row: 0, col: 0, range: { start, end: start + pick(4) } } : {}),
          };
    };
    let steps = 0;
    while (steps < 40 || !run.ended) {
      steps += 1;
      if (pick(3) > 0) {
        run.read(times(pick(4)));
        continue;
      }
      const start = place();
      const direction = pick(2) === 0 ? 1 : -1;
      expect(move(run, start, direction, times(pick(4)))).toBe(expectedMove(stops, order, start, direction));
    }
    expect(run.result()).toEqual({
      complete: true,
      value: {
        matches: stops.reduce((sum, { ranges }) => sum + ranges.length, 0),
        cells: new Set(stops.map(({ sheet, row, col }) => `${sheet.id}:${row}:${col}`)).size,
        sheets: new Set(stops.map(({ sheet }) => sheet.id)).size,
        stops: stops.length,
      },
      rows: sheets.reduce((sum, { rowCount }) => sum + rowCount, 0),
    });
    expect(run.first(10_000, false).map(at)).toEqual(stops.map(at));
    expect(run.first(7, false).map(at)).toEqual(stops.slice(0, 7).map(at));
    for (const index of [0, stops.length >> 1, stops.length - 1]) {
      const stop: Stop | undefined = stops[index];
      if (stop) {
        expect(run.indexOf(stop)).toBe(index);
        if (stop.sheet.oneText) {
          expect(run.occurrencesIn(stop.sheet.id)?.some((each) => sameStop(each, stop))).toBe(true);
        } else {
          expect(run.rangesAt(stop.sheet.id, stop.row, stop.col)).toEqual(stop.ranges);
          expect(run.rangesAt(stop.sheet.id, stop.row, stop.col + 9)).toEqual([]);
        }
      }
    }
  });
});
