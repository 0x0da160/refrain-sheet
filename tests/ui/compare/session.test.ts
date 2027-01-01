// SPDX-License-Identifier: MIT
/** One comparison as it is looked at: folded rows, hidden kinds, the changes Next Change stops at. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { ComparedFile } from '../../../src/app/state/comparisons';
import type { Finding, FindingKind } from '../../../src/core/compare/findings';
import { CompareSession } from '../../../src/ui/compare/session';
import { changeOf, describeChange, describeScope, rowName } from '../../../src/ui/compare/words';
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

/** What was found of `kind`, in the column `name` where one is given. */
function found(session: CompareSession, kind: FindingKind, name?: string): Finding {
  const finding = session.result?.findings.find(
    (one) => one.kind === kind && (name === undefined || one.column?.name === name),
  );
  if (!finding) throw new Error(`nothing found of the kind ${kind}`);
  return finding;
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
    // They are on the list of what was found all the same.
    expect(found(session, 'moved').count).toBeGreaterThan(30);
    // Once the user shows them, comparing again leaves them shown.
    session.toggleKind('moved');
    await session.compute(noPace);
    expect([...session.hidden]).toEqual([]);
  });

  it('starts shown where rows that moved are all there is to see', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `N${i},name ${i},town ${i}`);
    const session = await compared(
      ['id,name,town', ...lines].join('\n'),
      ['id,name,town', ...[...lines].reverse()].join('\n'),
    );
    expect([...session.hidden]).toEqual([]);
    expect(session.changeStops().length).toBeGreaterThan(30);
  });
});

describe('one finding in focus', () => {
  const LEFT = 'id,name,town,note\nN1,Ann,Rome,a\nN2,Bob,Oslo,b\nN3,Cy,Bern,c\n';

  it('shows its rows alone, and puts its cells before the others of the same row', async () => {
    const right = 'id,name,town,note\nN1,Ann,Rome,z\nN2,Rob,Lima,B\nN3,Cy,Bern,c\nN4,Di,Kyiv,d\n';
    const session = await compared(LEFT, right);
    expect(session.changeStops()).toEqual([0, 1, 3]);
    session.focusOn(found(session, 'values', 'town'));
    expect(session.changeStops()).toEqual([1]);
    expect(describeChange(session, 1)).toBe(
      'Row 3 N2 Rob: town Oslo → Lima, name Bob → Rob, note b → B (writing only)',
    );
    session.focusOn(null);
    expect(session.changeStops()).toEqual([0, 1, 3]);
    expect(describeChange(session, 1)).toMatch(/^Row 3 N2 Rob: name Bob → Rob, town/);
  });

  it('shows the rows that only their files write in another way, as the files write them', async () => {
    const session = await compared(LEFT, LEFT.replace('N2,Bob', 'N2,"Bob"'));
    expect([session.changes, session.changeStops()]).toEqual([0, []]);
    const quotes = found(session, 'writing');
    session.focusOn(quotes);
    expect(session.changeStops()).toEqual([1]);
    expect(session.shownKind(session.steps[1])).toBe('style');
    expect(describeChange(session, 1)).toBe('Row 3 N2 Bob: name Bob → "Bob" (writing only)');
    if (session.result?.as !== 'table') throw new Error('not compared as tables');
    const { table: both } = session.result;
    const inFocus = both.columns.map((column) => session.isInFocus(session.steps[1], column));
    expect(inFocus).toEqual([false, true, false, false]);
    // The column is shown although no value in it differs.
    session.changedColumnsOnly = true;
    expect(session.columnsOf(both).map((column) => column.name)).toEqual(['id', 'name']);
  });

  it('stays when the files are compared again and it is still there, and else goes', async () => {
    const { state, session } = sessionOf(LEFT, LEFT.replace('Oslo', 'Lima').replace('Cy', 'Di'));
    await session.compute(noPace);
    session.focusOn(found(session, 'values', 'town'));
    const { tab } = session.comparison.right;
    state.editCell(tab!, 1, 2, 'Kyiv');
    session.forgetFiles();
    await session.compute(noPace);
    expect(session.focus).toBe(found(session, 'values', 'town'));
    expect(session.changeStops()).toEqual([0, 1]);
    state.editCell(tab!, 1, 2, 'Rome');
    state.editCell(tab!, 2, 2, 'Oslo');
    session.forgetFiles();
    await session.compute(noPace);
    expect(session.focus).toBeNull();
    expect(session.changeStops()).toEqual([2]);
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

  it('say how much was compared, and in how much of it something differs', async () => {
    const { session } = sessionOf(table(1500), table(1500, { 7: 'N7,name 7,elsewhere' }));
    expect(describeScope(session)).toBe('');
    await session.compute(noPace);
    expect(describeScope(session)).toBe('1,500 row(s) compared, 1 with a difference');
    const same = await compared('名,b\n1,2\n', enc('名,b\r\n1,2\r\n', 'shift_jis'));
    expect(describeScope(same)).toBe('1 row(s) compared, none with a difference');
  });
});
