// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Groups of rows and columns on screen: the lines along them, the buttons that
 * fold and open them, and the room both take beside the headers.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { t } from '../../../src/app/i18n';
import { regroup } from '../../../src/app/state/line-groups';
import { Grid, ROW_HEIGHT } from '../../../src/ui/grid';
import { openRsfSheet } from '../../support/command-sheet';

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

/** `2-4`: rows, or columns, counted from 1, that are a group. */
type Lines = string;

/** Twelve rows and eight columns whose cells hold their own names, with these groups. */
function open(groups: { rows?: Lines[]; cols?: Lines[] }) {
  const values = Array.from({ length: 12 }, (_, r) =>
    Array.from({ length: 8 }, (__, c) => `${String.fromCharCode(97 + c)}${r + 1}`),
  );
  const sheet = openRsfSheet(values);
  const { state, commands, tab } = sheet;
  tab.readOnly = false;
  for (const [axis, lines] of [
    ['row', groups.rows ?? []],
    ['col', groups.cols ?? []],
  ] as const) {
    for (const text of lines) {
      const [from, to] = text.split('-').map((n) => Number(n) - 1);
      regroup(state, tab, axis, { from, to }, 1);
    }
  }
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 1100, configurable: true });
  document.body.append(grid.element);
  state.subscribe(() => grid.refresh());
  grid.refresh();
  const all = (selector: string): HTMLElement[] => [...grid.element.querySelectorAll<HTMLElement>(selector)];
  const buttons = (): HTMLElement[] => all('.group-button');
  return {
    ...sheet,
    grid,
    all,
    labels: () => buttons().map((button) => button.getAttribute('aria-label')),
    /** The header each button is in, whether its groups are open, and its lane. */
    places: () =>
      buttons().map((button) => {
        const head = button.parentElement!;
        const line = head.dataset.rowhead ?? head.dataset.colhead;
        const lane = button.style.getPropertyValue('--lane');
        return `${line}@${lane}${button.getAttribute('aria-expanded') === 'true' ? '' : '*'}`;
      }),
    press: async (label: string): Promise<void> => {
      buttons()
        .find((button) => button.getAttribute('aria-label') === label)!
        .click();
      await new Promise((done) => setTimeout(done));
    },
    room: (name: string) => grid.element.style.getPropertyValue(name),
    shownRows: () =>
      all('.vgrid-rows [data-row][data-col="0"]')
        .map((cell) => cell.textContent)
        .join(' '),
  };
}

describe('groups in the grid', () => {
  it('take no room where there are none', () => {
    const { all, room, places } = open({});
    expect([all('.group-line').length, places()]).toEqual([0, []]);
    expect([room('--group-rows'), room('--group-cols')]).toEqual(['0px', '0px']);
    expect(all('.vgrid-header')[0].style.height).toBe(`${ROW_HEIGHT}px`);
  });

  it('have a lane of their own per level, with their button on the row or column after them', () => {
    const { all, room, places, labels } = open({ rows: ['2-6', '3-4'], cols: ['2-3'] });
    expect(places()).toEqual(['3@0', '4@1', '6@0']);
    expect(labels()).toEqual([
      t('grid.foldCols', { lines: 'B–C' }),
      t('grid.foldRows', { lines: '3–4' }),
      t('grid.foldRows', { lines: '2–6' }),
    ]);
    expect([room('--group-rows'), room('--group-cols')]).toEqual(['32px', '16px']);
    expect(all('.vgrid-header')[0].style.height).toBe(`${ROW_HEIGHT + 16}px`);
    const lines = (row: number): string[] =>
      all(`[data-rowhead="${row}"] .group-line`).map((mark) =>
        [mark.style.getPropertyValue('--lane'), ...[...mark.classList].slice(1)].join(' '),
      );
    expect([1, 2, 3, 5, 6].map(lines)).toEqual([
      ['0 starts'],
      ['0', '1 starts'],
      ['0', '1 ends'],
      ['0 ends'],
      [],
    ]);
  });

  it('fold and open by their button, with the keyboard back in the grid', async () => {
    const { press, places, shownRows, all, grid, tab } = open({ rows: ['2-6', '3-4'] });
    await press(t('grid.foldRows', { lines: '3–4' }));
    expect(shownRows()).toBe('a2 a5 a6 a7 a8 a9 a10 a11 a12');
    expect(places()).toEqual(['4@1*', '6@0']);
    // The button of the group shows its rows again, so the usual one for hidden rows is not there.
    expect(all('.gap-before').map((head) => head.dataset.rowhead)).toEqual(['4']);
    expect(all('.head-hidden')).toEqual([]);
    await press(t('grid.foldRows', { lines: '2–6' }));
    expect([shownRows(), places()]).toEqual(['a7 a8 a9 a10 a11 a12', ['6@0*']]);
    expect(grid.element.contains(document.activeElement)).toBe(true);
    await press(t('grid.openRows', { lines: '2–6' }));
    expect([shownRows(), places()]).toEqual(['a2 a5 a6 a7 a8 a9 a10 a11 a12', ['4@1*', '6@0']]);
    expect(tab.history.entries.slice(-3).map(({ label }) => label)).toEqual([
      'history.foldGroups',
      'history.foldGroups',
      'history.openGroups',
    ]);
  });

  it('do not select a row or start a drag with their button', async () => {
    const { all, state, tab } = open({ rows: ['2-3'] });
    state.setSelection(tab, { row: 7, col: 1 });
    const button = all('.group-button')[0];
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    button.click();
    expect(tab.selection).toMatchObject({ row: 7, col: 1 });
  });

  it('keep the button of rows hidden by hand beside them', () => {
    const { doc, all, grid, labels } = open({ rows: ['2-3'] });
    doc.setHiddenLinesOn(undefined, 'row', [
      { from: 1, to: 2 },
      { from: 3, to: 3 },
    ]);
    grid.refresh();
    // Row 4 is in no group: the mark says that rows are missing, and shows them.
    expect(all('.head-hidden').map((mark) => mark.parentElement!.dataset.rowhead)).toEqual(['4']);
    expect(labels()).toEqual([t('grid.openRows', { lines: '2–3' })]);
  });

  it('are not beside rows that a sort shows in another order', () => {
    const { doc, grid, places, room } = open({ rows: ['2-3'], cols: ['2-3'] });
    doc.activeSheet.sort = {
      ...{ top: 0, left: 0, bottom: 11, right: 7, headerRow: true },
      keys: [{ col: 0, ascending: false }],
    };
    grid.refresh();
    expect(places()).toEqual(['3@0']);
    expect(room('--group-rows')).toBe('0px');
  });
});
