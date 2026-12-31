// SPDX-License-Identifier: MIT
/**
 * How Find reads a file beside everything else (`src/ui/find/search.ts`): a few
 * milliseconds at a time, the rows near the selection first, then those a move
 * waits for, and nothing more once it is stopped or the document is changed.
 *
 * The clock is the test's: a cell costs as many milliseconds as its worksheet
 * says, and the page's turn between two parts is taken by `turn()`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Nearest, SearchedSheet } from '../../../src/core/search-run';
import { FindSearch } from '../../../src/ui/find/search';
import { q } from '../../support/search';

let time = 0;
let waiting: Array<() => void> = [];

beforeEach(() => {
  time = 0;
  waiting = [];
  vi.stubGlobal('performance', { now: () => time });
  vi.stubGlobal('scheduler', {
    postTask: (task: () => void) =>
      new Promise<void>((resolve) =>
        waiting.push(() => {
          task();
          resolve();
        }),
      ),
  });
});

afterEach(() => vi.unstubAllGlobals());

/** Everything else has had its turn: the next part is read. */
async function turn(times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    for (const resume of waiting.splice(0)) {
      resume();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Behind what a cell holds: the time is looked at after a cell this long, whatever is looked for. */
const LONG = ' '.repeat(5000);

/** A column of `rows` cells that cost `cost` ms each, with an "x" in the rows `hits`; `read` tells which were read. */
function column(
  rows: number,
  hits: readonly number[],
  cost = 1,
  id = 'a',
): SearchedSheet & { read: number[] } {
  const read: number[] = [];
  return {
    id,
    name: id,
    rowCount: rows,
    fieldCount: () => 1,
    getValue(row) {
      time += cost;
      read.push(row);
      return (hits.includes(row) ? 'x' : '-') + LONG;
    },
    read,
  };
}

const x = q('x', { regex: true });
const at = (row: number, past = false, sheetId = 'a') => ({ sheetId, row, col: 0, past });
const always = (): boolean => true;

function setup() {
  const events = { report: vi.fn(), outdated: vi.fn() };
  const arrived: Array<string | null> = [];
  const search = new FindSearch(events);
  const arrive = (found: Nearest | null): void => {
    arrived.push(found && `${found.stop.row}${found.wrapped ? ' wrapped' : ''}`);
  };
  return { search, arrive, arrived, ...events };
}

describe('FindSearch', () => {
  it('has the result of a small file at once, and reports nothing by itself', () => {
    const { search, report } = setup();
    expect(search.scan).toBeNull();
    search.start([column(8, [2, 5])], x, at(0), always);
    expect(search.reading).toBe(false);
    expect(search.scan).toMatchObject({ complete: true, value: { matches: 2 }, rows: 8 });
    expect(waiting).toEqual([]);
    expect(report).not.toHaveBeenCalled();
  });

  it('reads for a few milliseconds at a time, the rows near the selection first', async () => {
    const { search } = setup();
    const sheet = column(100, []);
    search.start([sheet], x, at(50), always);
    expect(search.reading).toBe(true);
    expect(sheet.read[0]).toBe(50);
    expect(sheet.read).toHaveLength(12);
    await turn();
    expect(sheet.read[12]).toBe(0);
    expect(sheet.read).toHaveLength(24);
    await turn(20);
    expect(search.reading).toBe(false);
    expect([...sheet.read].sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, row) => row));
  });

  it('reads one cell in each part, however long it takes', async () => {
    const { search } = setup();
    const sheet = column(3, [], 100);
    search.start([sheet], x, at(0), always);
    expect(sheet.read).toEqual([0]);
    await turn();
    expect(sheet.read).toEqual([0, 1]);
  });

  it('reports now and then once it takes a while, and when it is over', async () => {
    const { search, report } = setup();
    search.start([column(400, [399])], x, at(0), always);
    await turn(11);
    expect(time).toBeLessThan(150);
    expect(search.isSlow).toBe(false);
    expect(report).not.toHaveBeenCalled();
    await turn();
    expect(time).toBeGreaterThanOrEqual(150);
    expect(search.isSlow).toBe(true);
    expect(report).toHaveBeenCalledTimes(1);
    expect(search.scan).toMatchObject({ complete: false, why: 'reading', partial: { matches: 0 } });
    await turn(12);
    expect(report).toHaveBeenCalledTimes(1);
    await turn(30);
    expect(report).toHaveBeenCalledTimes(3);
    expect(search.isSlow).toBe(false);
    expect(search.scan).toMatchObject({ complete: true, value: { matches: 1 } });
    expect(waiting).toEqual([]);
  });

  it('goes to a match in the rows read already before the move returns', async () => {
    const { search, arrive, arrived, report } = setup();
    search.start([column(100, [5, 90])], x, at(0), always);
    search.go(at(0), 1, arrive);
    expect(arrived).toEqual(['5']);
    expect(report).not.toHaveBeenCalled();
  });

  it('has the rows a move needs read before all others, and reports once it arrived', async () => {
    const { search, arrive, arrived, report } = setup();
    const sheet = column(1000, [5, 640]);
    search.start([sheet], x, at(0), always);
    search.go(at(600), 1, arrive);
    // Four parts of 12 rows: one before the move returns, and one in each turn.
    await turn(3);
    expect(arrived).toEqual([]);
    expect(report).not.toHaveBeenCalled();
    await turn();
    expect(arrived).toEqual(['640']);
    expect(report).toHaveBeenCalledTimes(1);
    expect(sheet.read.slice(12, 60)).toEqual(Array.from({ length: 48 }, (_, i) => 600 + i));
    // Then on with the rest, from the first row not read.
    expect(sheet.read[60]).toBe(12);
  });

  it('still arrives when the last row of the file is read just as the time of a part is up', async () => {
    for (const [hits, found] of [
      [[23], '23'],
      [[], null],
    ] as const) {
      const { search, arrive, arrived, report } = setup();
      search.start([column(24, hits)], x, at(0), always);
      search.go(at(5), 1, arrive);
      expect(search.scan).toMatchObject({ complete: true });
      expect(arrived).toEqual([]);
      await turn();
      expect(arrived).toEqual([found]);
      expect(report).toHaveBeenCalledTimes(1);
      expect(search.reading).toBe(false);
    }
  });

  it('says that there is no match only after the last row', async () => {
    const { search, arrive, arrived } = setup();
    search.start([column(100, [])], x, at(0), always);
    search.go(at(50), 1, arrive);
    await turn(6);
    expect(arrived).toEqual([]);
    await turn(6);
    expect(arrived).toEqual([null]);
  });

  it('forgets a move for the next one, and when the user turned to something else', async () => {
    const { search, arrive, arrived } = setup();
    search.start([column(1000, [500, 900])], x, at(0), always);
    search.go(at(400), 1, arrive);
    search.go(at(800), 1, arrive);
    await turn(20);
    expect(arrived).toEqual(['900']);
    search.go(at(400), 1, arrive);
    search.dropMove();
    await turn(80);
    expect(arrived).toEqual(['900']);
    expect(search.scan).toMatchObject({ complete: true, value: { matches: 2 } });
  });

  it('reads nothing more once stopped, but still what a move needs, and goes on when asked', async () => {
    const { search, arrive, arrived, report } = setup();
    const sheet = column(400, [30, 200]);
    search.start([sheet], x, at(0), always);
    search.stop();
    expect(search.reading).toBe(false);
    expect(search.scan).toMatchObject({ complete: false, why: 'cancelled', rowsRead: 12 });
    await turn(5);
    expect(sheet.read).toHaveLength(12);

    search.go(at(12), 1, arrive);
    await turn(5);
    expect(arrived).toEqual(['30']);
    expect(sheet.read).toHaveLength(36);
    expect(search.scan).toMatchObject({ why: 'cancelled' });

    report.mockClear();
    search.goOn();
    expect(search.reading).toBe(true);
    // The user asked for it: say so at once.
    expect(search.isSlow).toBe(true);
    await turn(40);
    expect(report).toHaveBeenCalled();
    expect(search.scan).toMatchObject({ complete: true, value: { matches: 2 } });
    const { length } = sheet.read;
    search.goOn();
    expect(sheet.read).toHaveLength(length);
  });

  it('reads nothing of a document that was changed, and says so once', async () => {
    const { search, arrive, arrived, report, outdated } = setup();
    const sheet = column(1000, [900]);
    let isCurrent = true;
    search.start([sheet], x, at(0), () => isCurrent);
    search.go(at(800), 1, arrive);
    const { length } = sheet.read;
    isCurrent = false;
    await turn(5);
    expect(outdated).toHaveBeenCalledTimes(1);
    expect(sheet.read).toHaveLength(length);
    expect(arrived).toEqual([]);
    expect(report).not.toHaveBeenCalled();
    search.resume();
    expect(sheet.read).toHaveLength(length);
  });

  it('lets other work go first while it is paused', async () => {
    const { search } = setup();
    const sheet = column(100, [90]);
    search.start([sheet], x, at(0), always);
    search.pause();
    await turn(5);
    expect(sheet.read).toHaveLength(12);
    search.resume();
    await turn(20);
    expect(search.scan).toMatchObject({ complete: true, value: { matches: 1 } });
    search.resume();
    expect(waiting).toEqual([]);
  });

  it('ends the search before it when another one starts, and all of it when cleared', async () => {
    const { search, arrive, arrived } = setup();
    const first = column(1000, [900]);
    search.start([first], x, at(0), always);
    search.go(at(500), 1, arrive);
    const { length } = first.read;
    const second = column(1000, [1]);
    search.start([second], x, at(0), always);
    await turn(5);
    expect(first.read).toHaveLength(length);
    expect(second.read.length).toBeGreaterThan(12);
    search.clear();
    const read = second.read.length;
    await turn(5);
    expect(second.read).toHaveLength(read);
    expect(search.found).toBeNull();
    expect(search.scan).toBeNull();
    expect(search.reading).toBe(false);
    expect(arrived).toEqual([]);
  });

  it('reads the worksheet the user looks at first, then the others in order', async () => {
    const { search } = setup();
    const sheets = [column(30, [], 1, 'a'), column(30, [2], 1, 'b')];
    search.start(sheets, x, at(0, false, 'b'), always);
    expect(sheets.map(({ read }) => read.length)).toEqual([0, 12]);
    await turn(10);
    expect(search.scan).toMatchObject({ complete: true, value: { matches: 1, sheets: 1 }, rows: 60 });
  });
});
