// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Find in a file that takes a while to search: what it says until the last row
 * is read, stopping and going on, and moves that do not wait for the rest.
 *
 * The clock is the test's: each look at it takes a millisecond, and a cell too
 * long for the pattern to be over in no time is followed by one. So a file of
 * 3,000 such cells takes at least three seconds, whatever computer this runs on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import type { EditorDocument } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Worksheet } from '../../../src/core/workbook/worksheet';
import { FindBar } from '../../../src/ui/find/bar';
import type { SourceFindView } from '../../../src/ui/find/occurrences';
import { Grid } from '../../../src/ui/grid';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

/** A cell a pattern takes too long to match, and that pattern. */
const TOO_LONG = 'a'.repeat(3000);
const SLOW_PATTERN = '(a+)+\\1?b';

beforeEach(() => {
  document.body.textContent = '';
  vi.useFakeTimers();
  let looks = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (looks += 1));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setLocale('en');
});

/** Behind what each cell holds in a file that takes a while. The patterns here are over in no time in a shorter cell. */
const LONG = ' '.repeat(80);

/** A CSV file of `rows` rows of one cell, "ab" in the rows `hits` and "-" in the others, each with `behind` after it. */
const column = (rows: number, hits: readonly number[], behind = ''): EditorDocument =>
  doc(Array.from({ length: rows }, (_, row) => `${hits.includes(row) ? 'ab' : '-'}${behind}\n`).join(''));

/** A file of 3,000 rows that takes a while. */
const slowColumn = (hits: readonly number[]): EditorDocument => column(3000, hits, LONG);

/** `document` open with the panel over it, looking for the regular expression `pattern`. */
function finding(content: EditorDocument, pattern = 'a+b', views: SourceFindView[] = []) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  const tab = state.addTab('data.csv', content, null);
  const bar = new FindBar(state, commands, grid, views);
  document.body.append(bar.strip.element, grid.element, bar.element);
  state.subscribe((event) => {
    if (['doc', 'sheets', 'active', 'tabs'].includes(event)) {
      grid.refresh();
      bar.refresh();
    }
  });
  const part = <T extends HTMLElement>(selector: string): T => bar.element.querySelector<T>(selector)!;
  const type = (text: string): void => {
    part<HTMLInputElement>('.find-input').value = text;
    part('.find-input').dispatchEvent(new Event('input'));
  };
  bar.open(false);
  bar.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].checked = true;
  type(pattern);
  return {
    state,
    tab,
    grid,
    bar,
    part,
    type,
    press: (selector: string) => part(selector).click(),
    said: () => part('.find-count').textContent,
    error: () => part('.find-error').textContent,
    progress: () => (part('.find-progress').hidden ? null : part('.find-progress .dialog-note').textContent),
    rows: () => [...bar.element.querySelectorAll<HTMLElement>('.result-row')],
    select: (row: number, col = 0) => state.setSelection(tab, { row, col }),
  };
}

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
/** Long enough for any of these files to be read to its end. */
const untilRead = (): Promise<unknown> => pass(5000);
const place = (tab: Tab): [number, number] => [tab.selection!.row, tab.selection!.col];

describe('a search that takes a while', () => {
  it('says that it is searching and how far it is, and the count only at the end', async () => {
    const { said, progress, part } = finding(slowColumn([10, 2990]));
    await pass(170);
    expect(said()).toBe('Searching…');
    expect(progress()).toMatch(/^\d{3} of 3,000 rows \(\d+%\), 1 matches$/);
    expect(part('.find-stop').textContent).toBe('Stop Searching');
    await untilRead();
    expect(said()).toBe('2 matches in 2 cells');
    expect(progress()).toBeNull();
  });

  it('says that there is no match only after the last row, and writes nothing twice', async () => {
    const { bar, part } = finding(slowColumn([]));
    const writes = vi.fn();
    const seen = new MutationObserver((changes) =>
      changes.forEach(() => writes(part('.find-count').textContent)),
    );
    seen.observe(part('.find-count'), { childList: true });
    await untilRead();
    seen.disconnect();
    expect(writes.mock.calls).toEqual([['Searching…'], ['No matches']]);
    expect(bar.element.querySelector('.find-error')!.textContent).toBe('');
  });

  it('keeps what was said before for a search that is over in a moment', async () => {
    const h = finding(column(100, [1, 2]));
    const heard = new Set<string | null>();
    const seen = new MutationObserver(() => heard.add(h.said()));
    seen.observe(h.part('.find-count'), { childList: true });
    await untilRead();
    h.type('-');
    await untilRead();
    seen.disconnect();
    expect([...heard]).toEqual(['2 matches in 2 cells', '98 matches in 98 cells']);
  });

  it('stops when asked, says how far it got, and goes on', async () => {
    const { said, progress, press, part } = finding(slowColumn([10, 2990]));
    await pass(170);
    press('.find-stop');
    const [, read] = /^1 matches in 1 cells so far \(searched ([\d,]+) of 3,000 rows\)$/.exec(said()!)!;
    expect(part('.find-stop').textContent).toBe('Continue Searching');
    expect(progress()).toBe('');
    await untilRead();
    expect(said()).toContain(`searched ${read} of 3,000 rows`);

    press('.find-stop');
    expect(said()).toBe('Searching…');
    expect(part('.find-stop').textContent).toBe('Stop Searching');
    await untilRead();
    expect(said()).toBe('2 matches in 2 cells');
  });

  it('leaves the keyboard on Find Next when the stop button goes', async () => {
    const { part } = finding(slowColumn([]));
    await pass(170);
    part('.find-stop').focus();
    await untilRead();
    expect(document.activeElement).toBe(part('.find-next'));
  });

  it('starts over for another text, and forgets what it found for the one before', async () => {
    const { said, type } = finding(slowColumn([10, 2990]));
    await pass(170);
    type('-+\\s');
    await pass(170);
    expect(said()).toBe('Searching…');
    await untilRead();
    expect(said()).toBe('2,998 matches in 2,998 cells');
    type('(');
    await pass(120);
    expect(said()).toBe('');
  });

  it('starts over when the file is changed', async () => {
    const { state, tab, said } = finding(slowColumn([10, 2990]));
    await pass(170);
    state.editCell(tab, 20, 0, 'ab', 'history.editCell');
    await untilRead();
    expect(said()).toBe('3 matches in 3 cells');
  });

  it('says how far it is in the small bar, outside what a screen reader reads out', async () => {
    const { bar } = finding(slowColumn([10]));
    bar.close();
    bar.find();
    const strip = (part: string): string | null =>
      bar.strip.element.querySelector(`.find-strip-${part}`)!.textContent;
    await pass(170);
    expect(strip('status')).toBe('Searching…');
    expect(strip('percent')).toMatch(/^\d+%$/);
    await untilRead();
    expect(strip('status')).toBe('1 found');
    expect(strip('percent')).toBe('');
  });
});

describe('a search ended by a cell that takes too long', () => {
  it('says that the matches are not all of them, and offers no going on', async () => {
    const rows = ['ab', TOO_LONG, 'ab'].join('\n');
    const { bar, said, error, progress } = finding(doc(rows), SLOW_PATTERN);
    await untilRead();
    expect(said()).toBe('1 matches in 1 cells so far (searched 1 of 3 rows)');
    expect(error()).toBe(t('find.aborted'));
    expect(progress()).toBeNull();
    bar.close();
    bar.find();
    await untilRead();
    const status = bar.strip.element.querySelector('.find-strip-status')!;
    expect(status.textContent).toBe('1 found so far');
    expect(bar.strip.element.classList.contains('find-strip-partial')).toBe(true);
  });

  it('never has the pattern matched to mark the cells', async () => {
    const { state, tab, grid } = finding(doc('ab,x\nab,x\n'), SLOW_PATTERN);
    await untilRead();
    const marked = (): number => grid.element.querySelectorAll('mark.find-hit').length;
    grid.refresh();
    const before = marked();
    // The grid shows this cell before it is searched again.
    expect(() => state.editCell(tab, 0, 1, TOO_LONG, 'history.editCell')).not.toThrow();
    expect(marked()).toBe(before);
  });
});

describe('a move while the file is still read', () => {
  it('goes to a match far below without waiting for the rows above', async () => {
    const { tab, said, press, select } = finding(slowColumn([10, 2500, 2990]));
    select(2400);
    await pass(130);
    press('.find-next');
    await pass(20);
    expect(place(tab)).toEqual([2500, 0]);
    await pass(30);
    press('.find-next');
    await pass(60);
    expect(place(tab)).toEqual([2990, 0]);
    // The place among all matches is known when all of them are.
    expect(said()).toBe('Searching…');
    await untilRead();
    expect(said()).toBe('3 matches in 3 cells — 3 of 3');
  });

  it('does not lead away from what the user turned to meanwhile', async () => {
    const { tab, press, select, said } = finding(slowColumn([2990]));
    select(5);
    await pass(130);
    press('.find-next');
    expect(place(tab)).toEqual([5, 0]);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    select(7);
    await untilRead();
    expect(place(tab)).toEqual([7, 0]);
    expect(said()).toBe('1 matches in 1 cells');
  });

  it('is not dropped by a key that only goes with others, or by one in the panel', async () => {
    const { tab, press, part, select } = finding(slowColumn([2990]));
    select(5);
    await pass(130);
    press('.find-next');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
    part('.replace-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await untilRead();
    expect(place(tab)).toEqual([2990, 0]);
  });

  it('is what a stopped search still reads for, and no more', async () => {
    const { tab, press, select, said } = finding(slowColumn([2000, 2990]));
    await pass(170);
    press('.find-stop');
    select(1990);
    press('.find-next');
    await untilRead();
    expect(place(tab)).toEqual([2000, 0]);
    expect(said()).toMatch(/^1 matches in 1 cells so far \(searched \d+ of 3,000 rows\)$/);
  });
});

describe('Find All while the file is still read', () => {
  it('lists more matches as they are found, and leaves the rows listed where they are', async () => {
    const { press, rows, part } = finding(slowColumn([10, 20, 2990]));
    await pass(170);
    press('.find-all');
    const listed = rows();
    expect(listed.map((row) => row.querySelector('.result-row-ref')!.textContent)).toEqual(['A11', 'A21']);
    listed[1].focus();
    await untilRead();
    expect(rows().slice(0, 2)).toEqual(listed);
    expect(rows()).toHaveLength(3);
    expect(document.activeElement).toBe(listed[1]);
    expect(part('.find-results + .dialog-note, .dialog-note:has(+ .find-results)').hidden).toBe(true);
  });

  it('goes on with a search that was stopped', async () => {
    const { press, rows, said } = finding(slowColumn([10, 2990]));
    await pass(170);
    press('.find-stop');
    press('.find-all');
    await untilRead();
    expect(rows()).toHaveLength(2);
    expect(said()).toBe('2 matches in 2 cells');
  });

  it('says how many there are when it does not list them all', async () => {
    const { press, rows, bar } = finding(column(3000, []), '-');
    press('.find-all');
    await untilRead();
    expect(rows()).toHaveLength(1000);
    expect(bar.element.textContent).toContain('Showing the first 1,000 of 3,000 matching cells.');
  });
});

describe('Find Next and Previous', () => {
  it('start from the selection, in the direction asked for', async () => {
    const back = finding(column(20, [2, 8, 12]));
    back.select(5);
    await untilRead();
    back.press('.find-prev');
    expect(place(back.tab)).toEqual([2, 0]);
    expect(back.said()).toBe('3 matches in 3 cells — 1 of 3');
    back.press('.find-prev');
    expect(place(back.tab)).toEqual([12, 0]);
    expect(back.said()).toBe('3 matches in 3 cells — 3 of 3 (wrapped around to the last match)');
    back.press('.find-next');
    expect(back.said()).toBe('3 matches in 3 cells — 1 of 3 (wrapped around)');
  });

  it('go on from a cell the user selected after a move', async () => {
    const { tab, press, select } = finding(column(20, [2, 8, 12]));
    select(0);
    await untilRead();
    press('.find-next');
    expect(place(tab)).toEqual([2, 0]);
    select(9);
    press('.find-next');
    expect(place(tab)).toEqual([12, 0]);
    select(8);
    press('.find-prev');
    expect(place(tab)).toEqual([2, 0]);
  });

  it('look for the text as it is now, also right after it was typed', async () => {
    const { tab, part, type, select } = finding(doc('ab\nb\ncb\n'), 'ab');
    select(1);
    await untilRead();
    type('cb');
    part('.find-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(place(tab)).toEqual([2, 0]);
    await untilRead();
    expect(place(tab)).toEqual([2, 0]);
  });

  it('keep saying that they went round, also after what the move itself changed', async () => {
    const book = RsfDocument.empty('b.rsf', 3, 1, 'One');
    book.setCell(0, 0, 'ab');
    book.insertSheetAt(1, book.createWorksheet('Two'));
    book.sheets[1].setCell(1, 0, 'ab');
    book.setActiveSheetId(book.sheets[1].id);
    const { tab, bar, press, said, select } = finding(book);
    const scope = bar.element.querySelector<HTMLSelectElement>('.find-scope')!;
    scope.value = 'workbook';
    select(1);
    await untilRead();
    press('.find-next');
    press('.find-next');
    expect(book.activeSheetId).toBe(book.sheets[0].id);
    expect(place(tab)).toEqual([0, 0]);
    const words = '2 matches in 2 cells across 2 sheets — 1 of 2 on "One" (wrapped around)';
    expect(said()).toBe(words);
    await untilRead();
    expect(said()).toBe(words);
    setLocale('ja');
    bar.refresh();
    await untilRead();
    expect(said()).toBe('2 枚のシートの 2 セルで 2 件一致 — 1 / 2（「One」）（先頭に戻りました）');
  });
});

describe('Replace and Replace All', () => {
  it('keeps saying what Replace All did, until the next action', async () => {
    const { tab, part, press, said } = finding(column(20, [2, 8, 12]));
    part<HTMLInputElement>('.replace-input').value = 'z';
    press('.find-replace-all');
    await untilRead();
    expect(tab.doc.getValue(8, 0)).toBe('z');
    expect(said()).toBe('Replaced 3 occurrences in 3 cells');
    press('.find-next');
    expect(said()).toBe('No matches');
  });

  it('says when nothing was replaced because a cell takes too long', async () => {
    const { tab, part, press, error, select } = finding(doc(`ab\n${TOO_LONG}\n`), SLOW_PATTERN);
    part<HTMLInputElement>('.replace-input').value = 'z';
    press('.find-replace-all');
    await untilRead();
    expect(error()).toBe(t('find.replaceTooSlow'));
    expect(tab.doc.getValue(0, 0)).toBe('ab');
    select(1);
    press('.find-replace');
    expect(error()).toBe(t('find.replaceTooSlow'));
    expect(tab.doc.getValue(1, 0)).toBe(TOO_LONG);
  });

  it('replaces the selected cell before the search has come to it, and goes to the next match', async () => {
    const { tab, part, press, select } = finding(slowColumn([2400, 2990]));
    await pass(130);
    select(2400);
    part<HTMLInputElement>('.replace-input').value = 'ab ab';
    press('.find-replace');
    expect(tab.doc.getValue(2400, 0)).toBe(`ab ab${LONG}`);
    await pass(100);
    // The replaced cell still matches, and is gone past.
    expect(place(tab)).toEqual([2990, 0]);
  });

  it('leaves a selection outside the file alone', async () => {
    const { tab, part, press, said, select } = finding(doc('ab,ab\nx\n'));
    await untilRead();
    select(1, 1);
    part<HTMLInputElement>('.replace-input').value = 'z';
    press('.find-replace');
    expect(place(tab)).toEqual([0, 0]);
    expect(said()).toContain(t('find.notOnMatch'));
    expect(tab.doc.getValue(0, 0)).toBe('ab');
  });

  it('replaces in a text of the whole file the search has not come to yet', async () => {
    const book = RsfDocument.empty('b.rsf', 3000, 1, 'Rows');
    book.insertSheetAt(1, Worksheet.text('t1', 'Notes', 'ab or ab'));
    const view = {
      active: false,
      findSurface: { findSelection: { start: 0, end: 0 }, setMatches: vi.fn(), revealMatch: vi.fn() },
      flushCommit: vi.fn(),
    };
    const { bar, part, press, state, tab } = finding(book, 'ab', [view]);
    bar.element.querySelector<HTMLSelectElement>('.find-scope')!.value = 'workbook';
    await pass(130);
    state.setActiveSheet(tab, 't1');
    view.active = true;
    view.findSurface.findSelection = { start: 0, end: 2 };
    part<HTMLInputElement>('.replace-input').value = 'and';
    press('.find-replace');
    expect(book.sheets[1].getValue(0, 0)).toBe('and or ab');
    expect(view.findSurface.revealMatch).toHaveBeenLastCalledWith(7, 9);
  });
});
