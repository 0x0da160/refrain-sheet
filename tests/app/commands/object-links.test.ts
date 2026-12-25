// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Links of shapes and pictures while a person works: the link commands are for
 * the picked objects, and what is done to rows, columns and worksheets does
 * not lead these links astray.
 */
import { describe, expect, it, vi } from 'vitest';
import type { LinkDialogInput, LinkDialogResult } from '../../../src/app/ports/link-port';
import type { LinkGoal } from '../../../src/core/workbook/sheet/links';
import { type SheetObject, validateObject } from '../../../src/core/workbook/sheet/objects';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

const WEB = 'https://example.com/';
const PLACE = '#Sheet1!B2';

function open(targets: Record<string, string>) {
  const notify = vi.fn();
  let answer: LinkDialogResult | null = null;
  const chooseLink = vi.fn(async (_input: LinkDialogInput) => answer);
  const values = Array.from({ length: 6 }, () => ['1', '2', '3', '4']);
  const sheet = openRsfSheet(values, editingUi({ notify, chooseLink }));
  const { state, commands, tab, doc } = sheet;
  const objects = Object.entries(targets).map(([id, target]): SheetObject => ({
    ...{ id, name: id, kind: 'rect', row: 3, col: 1, dx: 0, dy: 0, width: 30, height: 20 },
    ...(target === '' ? {} : { link: { target } }),
  }));
  doc.setObjectsOn(undefined, objects);
  doc.markSaved();
  const goToCell = vi.fn((row: number, col: number) => state.setSelection(tab, { row, col }));
  commands.gridActions = { goToCell } as unknown as typeof commands.gridActions;
  state.setSelection(tab, { row: 0, col: 0 });
  return {
    ...sheet,
    notify,
    chooseLink,
    goToCell,
    pick: (...ids: string[]) => state.objectSelection.select(tab, ids),
    answer: (goal: LinkGoal | null) => (answer = goal ? { action: 'set', goal } : { action: 'remove' }),
    links: (index = 0) =>
      doc.sheets[index].objects.map(({ id, link }) => [id, link?.target ?? '', link?.tip].join(' ').trim()),
  };
}

describe('the link commands while an object is picked', () => {
  it('set, change and remove its link, each as one step', async () => {
    const { commands, state, tab, pick, answer, links, chooseLink, doc } = open({ a: '', b: WEB });
    pick('a');
    expect(commands.isEnabled('insert.openLink')).toBe(false);
    expect(commands.isEnabled('insert.removeLink')).toBe(false);
    answer({ target: PLACE, tip: 'Up' });
    await commands.run('insert.link');
    expect(chooseLink.mock.lastCall![0]).toMatchObject({ owner: 'a', link: null, sheet: 'Sheet1' });
    expect(links()).toEqual([`a ${PLACE} Up`, `b ${WEB}`]);
    expect(doc.activeSheet.links).toEqual([]);

    await commands.run('insert.link');
    expect(chooseLink.mock.lastCall![0].link).toEqual({ target: PLACE, tip: 'Up' });
    answer(null);
    await commands.run('insert.link');
    expect(links()).toEqual(['a', `b ${WEB}`]);
    expect('link' in doc.objects[0]).toBe(false);
    state.undo(tab);
    expect(links()[0]).toBe(`a ${PLACE} Up`);
    state.undo(tab);
    expect(links()[0]).toBe('a');
  });

  it('take the links of several off, and set none for them', async () => {
    const { commands, pick, links } = open({ a: PLACE, b: WEB, c: WEB });
    pick('a', 'b');
    expect(commands.isEnabled('insert.link')).toBe(false);
    expect(commands.isEnabled('insert.openLink')).toBe(false);
    await commands.run('insert.removeLink');
    expect(links()).toEqual(['a', 'b', `c ${WEB}`]);
  });

  it('leave an object whose editing is locked as it is', async () => {
    const { commands, pick, answer, links, doc, notify } = open({ a: WEB });
    doc.setObjectsOn(undefined, [{ ...doc.objects[0], lockEdit: true }]);
    pick('a');
    answer({ target: PLACE });
    await commands.run('insert.link');
    await commands.run('insert.removeLink');
    expect(links()).toEqual([`a ${WEB}`]);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('follow it to a place in the file, and open no other kind of address', async () => {
    const { commands, state, pick, goToCell, notify, tab } = open({ a: PLACE, b: 'file:///etc/hosts' });
    pick('a');
    await commands.run('insert.openLink');
    expect(goToCell).toHaveBeenCalledWith(1, 1);
    expect(tab.selection).toEqual({ row: 1, col: 1 });
    expect(state.objectSelection.selected(tab)).toEqual([]);
    pick('b');
    await commands.run('insert.openLink');
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe('the place an object leads to', () => {
  it('goes along with its cells, and comes back with undo', () => {
    const { state, tab, links, doc } = open({ a: PLACE, b: '#Sheet1!A4:B5', c: WEB });
    const start = links();
    const steps: Array<[() => unknown, string[]]> = [
      [() => state.insertRows(tab, 0, 2), ['#Sheet1!B4', '#Sheet1!A6:B7']],
      [() => state.insertCols(tab, 1, 1), ['#Sheet1!C4', '#Sheet1!A6:C7']],
      [() => state.moveAxis(tab, 'row', 3, 1, 0), ['#Sheet1!C1', '#Sheet1!A6:C7']],
      [() => state.deleteRows(tab, 1, 3), ['#Sheet1!C1', '#Sheet1!A3:C4']],
      // The cells are gone: the link still says where it led.
      [() => state.deleteCols(tab, 2, 1), ['#Sheet1!C1', '#Sheet1!A3:B4']],
      [() => state.renameSheet(tab, doc.activeSheetId, 'My data'), ["#'My data'!C1", "#'My data'!A3:B4"]],
    ];
    const seen = [start];
    for (const [step, [a, b]] of steps) {
      step();
      expect(links()).toEqual([`a ${a}`, `b ${b}`, `c ${WEB}`]);
      seen.push(links());
    }
    for (const before of seen.slice(0, -1).reverse()) {
      state.undo(tab);
      expect(links()).toEqual(before);
    }
    steps.forEach((_, i) => {
      state.redo(tab);
      expect(links()).toEqual(seen[i + 1]);
    });
  });

  it('goes along on the other worksheets too, whose objects stay where they are', () => {
    const { state, tab, links, doc } = open({ a: PLACE, b: '#A1' });
    const first = doc.activeSheetId;
    state.addSheet(tab, 'Other');
    doc.setObjectsOn(doc.sheets[1].id, doc.sheets[0].objects);
    state.setActiveSheet(tab, first);
    state.insertRows(tab, 0, 1);
    expect(links(1)).toEqual(['a #Sheet1!B3', 'b #A1']);
    expect(doc.sheets[1].objects.map(({ row }) => row)).toEqual([3, 3]);
    expect(links(0)).toEqual(['a #Sheet1!B3', 'b #A2']);
    state.undo(tab);
    expect(links(1)).toEqual([`a ${PLACE}`, 'b #A1']);
  });
});

describe('a link of an object from an untrusted file', () => {
  it('is refused when it is empty or longer than the app has them', () => {
    const { doc } = open({ a: WEB });
    const isValid = (link: unknown): boolean =>
      validateObject({ ...doc.objects[0], link: link as LinkGoal }, 6, 4) !== null;
    expect(isValid({ target: WEB, tip: 'x' })).toBe(true);
    expect(isValid({ target: 'javascript:alert(1)' })).toBe(true); // kept to be read, never opened
    expect(isValid({ target: '' })).toBe(false);
    expect(isValid({ target: 5 })).toBe(false);
    expect(isValid({ target: 'a'.repeat(8193) })).toBe(false);
    expect(isValid({ target: WEB, tip: '' })).toBe(false);
    expect(isValid({ target: WEB, tip: 'x'.repeat(2001) })).toBe(false);
  });
});
