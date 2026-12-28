// SPDX-License-Identifier: MIT
/** One comparison as it is looked at: folded rows, hidden kinds, the changes Next Change stops at. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { ComparedFile } from '../../../src/app/state/comparisons';
import { CompareSession } from '../../../src/ui/compare/session';
import {
  changeOf,
  describeChange,
  fileDifferences,
  remarksOn,
  rowName,
  verdict,
} from '../../../src/ui/compare/words';
import { doc, enc } from '../../support/helpers';

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => setLocale(locale));

const noPace = (): null => null;

function sessionOf(left: string | Uint8Array, right: string | Uint8Array, names = ['a.csv', 'b.csv']) {
  const state = new AppState();
  const [a, b] = [left, right].map((content, i): ComparedFile => {
    const tab = state.addTab(names[i], doc(content), null);
    return { tab, loaded: null, sheetId: null, read: null };
  });
  return { state, session: new CompareSession(state.comparisons.open(a, b)) };
}

async function compared(left: string | Uint8Array, right: string | Uint8Array) {
  const { session } = sessionOf(left, right);
  await session.compute(noPace);
  return session;
}

/** A table of `count` rows, some of them given by number. */
const table = (count: number, rows: Record<number, string> = {}): string =>
  ['id,name,town', ...Array.from({ length: count }, (_, i) => rows[i] ?? `N${i},name ${i},town ${i}`)].join(
    '\n',
  ) + '\n';

describe('the rows that are shown', () => {
  it('fold what is far from a change', async () => {
    const session = await compared(table(30), table(30, { 15: 'N15,name 15,elsewhere' }));
    const rows = session.rows('around');
    expect(rows).toEqual([
      { from: 0, count: 12, same: true },
      12,
      13,
      14,
      15,
      16,
      17,
      18,
      { from: 19, count: 11, same: true },
    ]);
    session.touch();
    expect(session.rows('changes')).toEqual([
      { from: 0, count: 15, same: true },
      15,
      { from: 16, count: 14, same: true },
    ]);
    session.touch();
    expect(session.rows('all')).toHaveLength(30);
  });

  it('open again where the user asks', async () => {
    const session = await compared(table(30), table(30, { 0: 'N0,name 0,elsewhere' }));
    const fold = session.rows('around').find((row) => typeof row !== 'number');
    expect(fold).toMatchObject({ from: 4, count: 26 });
    session.unfold(fold as Exclude<typeof fold, number | undefined>);
    expect(session.rows('around')).toHaveLength(30);
  });
});

describe('Next Change', () => {
  it('takes rows added together as one stop, and goes round', async () => {
    const left = table(6, { 1: 'N1,name 1,old' });
    const right = table(6, { 1: 'N1,name 1,new' }) + 'X1,x,x\nX2,y,y\n';
    const session = await compared(left, right);
    expect(session.changeStops()).toEqual([1, 6]);
    expect(session.runLength(6)).toBe(2);
    expect(session.neighbor(1)).toBe(1);
    session.at = 6;
    expect(session.neighbor(1)).toBe(1);
    expect(session.neighbor(-1)).toBe(1);
  });

  it('passes rows that only write their values another way, unless there is nothing else', async () => {
    const left = table(6, { 1: 'N1,name 1,Rome', 3: 'N3,name 3,Oslo' });
    const style = { 1: 'N1,name 1,ROME' };
    const both = await compared(left, table(6, { ...style, 3: 'N3,name 3,Bonn' }));
    expect(both.changeStops()).toEqual([3]);
    const only = await compared(left, table(6, { ...style, 3: 'N3,name 3,Oslo' }));
    expect(only.changeStops()).toEqual([1]);
  });

  it('skips a kind that is hidden', async () => {
    const session = await compared(table(6), table(6, { 2: 'N2,name 2,new' }) + 'X1,x,x\n');
    session.toggleKind('added');
    expect(session.changeStops()).toEqual([2]);
    session.toggleKind('added');
    expect(session.changeStops()).toEqual([2, 6]);
  });
});

describe('what would bury the changes', () => {
  it('starts hidden: rows that only moved in a table that was sorted again', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `N${i},name ${i},town ${i}`);
    const sorted = [...lines].reverse();
    sorted[4] = sorted[4].replace(/town \d+/, 'elsewhere');
    const session = await compared(
      ['id,name,town', ...lines].join('\n'),
      ['id,name,town', ...sorted].join('\n'),
    );
    expect([...session.hidden]).toEqual(['moved']);
    expect(session.changeStops()).toHaveLength(1);
    expect(remarksOn(session).map(({ action }) => action?.run)).toContain('moved');
    // Once the user shows them, comparing again leaves them shown.
    session.toggleKind('moved');
    await session.compute(noPace);
    expect([...session.hidden]).toEqual([]);
  });
});

describe('comparing again', () => {
  it('reads an edited file again, and gives way to a later call', async () => {
    const { state, session } = sessionOf('id,n\n1,a\n2,b\n', 'id,n\n1,a\n2,b\n');
    await session.compute(noPace);
    expect(session.changes).toBe(0);
    const { tab } = session.comparison.right;
    state.editCell(tab!, 1, 1, 'z');
    expect(session.outdated).toBe(true);
    session.forgetFiles();
    const [first, second] = await Promise.all([
      session.compute(() => Promise.resolve()),
      session.compute(() => Promise.resolve()),
    ]);
    expect([first, second]).toEqual([false, true]);
    expect(session.changes).toBe(1);
    expect(session.outdated).toBe(false);
  });

  it('finds the same place when a table is compared as a text', async () => {
    const session = await compared(table(9), table(9, { 7: 'N7,name 7,"two\nlines"' }));
    session.at = 7;
    const place = session.lineOf(session.at)!;
    expect(place).toEqual({ side: 'right', line: 8 });
    session.as = 'text';
    await session.compute(noPace);
    expect(session.steps[session.nearestTo(place)]).toMatchObject({ right: 8 });
  });
});

describe('the words about a comparison', () => {
  it('tell a change with its row, its columns and by how much a number changed', async () => {
    const session = await compared(
      'id,item,count\nN1,pen,1200\nN2,ink,5\n',
      'id,item,count\nN1,pen,1350\nN2,ink,5\n',
    );
    expect(describeChange(session, 0)).toBe('Row 2 N1 pen: count 1200 → 1350 (＋150)');
    expect(changeOf('3', 'x')).toBe('');
    expect(changeOf('10', '2.5')).toBe('−7.5');
  });

  it('shorten a long value to the part where it differs', async () => {
    const long = 'word '.repeat(60);
    const session = await compared(`id,text\nN1,${long}old\n`, `id,text\nN1,${long}new\n`);
    const text = describeChange(session, 0);
    expect(text).toContain('…');
    expect(text).toMatch(/old → ….*new$/);
    expect(text.length).toBeLessThan(140);
    if (session.result?.as === 'table') {
      const [, name] = rowName(session, session.result.table, session.steps[0]);
      expect(name).toHaveLength(41);
    }
  });

  it('say that files are the same only when every byte is', async () => {
    const same = await compared('a,b\n1,2\n', 'a,b\n1,2\n');
    const written = await compared('名,b\n1,2\n', enc('名,b\r\n1,2\r\n', 'shift_jis'));
    expect(same.result?.identical).toBe(true);
    expect(written.result?.identical).toBe(false);
    expect(verdict(same)).not.toBe(verdict(written));
    expect(fileDifferences(same)).toEqual([]);
    expect(fileDifferences(written)).toHaveLength(2);
  });

  it('name columns that only one file has', async () => {
    const session = await compared('id,a\nN1,1\nN2,2\n', 'id,a,extra\nN1,1,x\nN2,2,y\n');
    expect(fileDifferences(session).join()).toContain('extra');
    expect(session.changes).toBe(0);
  });
});
