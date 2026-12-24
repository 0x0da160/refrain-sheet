// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Links of cells on screen: the bar beside the selected cell, what the
 * pointer is told over one, and the popover that asks where a link leads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/app/i18n';
import type { LinkDialogInput, LinkDialogResult } from '../../../src/app/ports/ui-port';
import { parsePrintArea } from '../../../src/core/workbook/print-area';
import { type LinkGoal, type SheetLink, tidyLinks } from '../../../src/core/workbook/sheet/links';
import { Grid } from '../../../src/ui/grid';
import { chooseLink } from '../../../src/ui/link-popover';
import { openRsfSheet } from '../../support/command-sheet';

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

const WEB = 'https://example.com/a';
const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  new DOMRect(left, top, width, height);

/** A drawn sheet of 6 × 4 cells with links, whose cells are 100 × 20 and start at 100, 100. */
function open(links: Record<string, LinkGoal | string>, view = { width: 900, height: 500 }) {
  const values = Array.from({ length: 6 }, (_, r) =>
    Array.from({ length: 4 }, (__, c) => `${String.fromCharCode(97 + c)}${r + 1}`),
  );
  const sheet = openRsfSheet(values);
  const { state, commands, tab, doc } = sheet;
  doc.setLinksOn(
    undefined,
    tidyLinks(
      Object.entries(links).map(([cells, goal]): SheetLink => ({
        ...parsePrintArea(cells)!,
        ...(typeof goal === 'string' ? { target: goal } : goal),
      })),
      6,
      4,
    ),
  );
  tab.readOnly = false;
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: view.height, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: view.width, configurable: true });
  document.body.append(grid.element);
  const bar = grid.element.querySelector<HTMLElement>('.cell-link-bar')!;
  Object.defineProperty(bar, 'offsetWidth', { value: 150 });
  Object.defineProperty(bar, 'offsetHeight', { value: 30 });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const { row, col } = this.dataset;
    if (row !== undefined && col !== undefined) {
      return rect(100 + Number(col) * 100, 100 + Number(row) * 20, 100, 20);
    }
    return rect(0, 0, view.width, view.height);
  });
  state.subscribe((event) => (event === 'selection' ? grid.refreshSelection() : grid.refresh()));
  grid.refresh();
  const cell = (text: string): HTMLElement => {
    const { top, left } = parsePrintArea(text)!;
    return grid.element.querySelector<HTMLElement>(`.vcell[data-row="${top}"][data-col="${left}"]`)!;
  };
  const select = (text: string): void => {
    const { top, left, bottom, right } = parsePrintArea(text)!;
    state.setSelection(tab, { row: top, col: left }, { row: bottom, col: right });
  };
  const mouse = (target: EventTarget, type: string): void => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  };
  return {
    ...sheet,
    ...{ grid, bar, cell, select, mouse },
    run: vi.spyOn(commands, 'run').mockResolvedValue(undefined),
    place: () => [parseFloat(bar.style.left), parseFloat(bar.style.top)],
    buttons: () =>
      [...bar.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent),
  };
}

describe('the bar beside a cell with a link', () => {
  it('shows the address as it is, and follows it as a link of the page', () => {
    const { bar, select, buttons } = open({
      B2: { target: WEB, tip: 'My bank' },
      C2: 'mailto:a@example.com',
    });
    expect(bar.hidden).toBe(true);
    select('B2');
    const link = bar.querySelector('a')!;
    expect(bar.hidden).toBe(false);
    expect([link.textContent, link.href, link.target, link.rel]).toEqual([
      WEB,
      WEB,
      '_blank',
      'noopener noreferrer',
    ]);
    expect(buttons()).toEqual([t('linkBar.edit'), t('linkBar.remove')]);
    select('C2');
    expect([bar.querySelector('a')!.textContent, bar.querySelector('a')!.href]).toEqual([
      'a@example.com',
      'mailto:a@example.com',
    ]);
    select('A1');
    expect(bar.hidden).toBe(true);
  });

  it('has text to read, never markup or something to press, for what is not followed', () => {
    const targets = [
      'javascript:alert(1)',
      ' JaVaScript:alert(1)',
      'file:///C:/a.exe',
      '<img src=x onerror=alert(1)>',
    ];
    for (const target of targets) {
      const { bar, select } = open({ A1: target });
      select('A1');
      expect(bar.hidden).toBe(false);
      expect(bar.querySelector('a, img')).toBeNull();
      expect(bar.querySelector('.cell-link-goal')!.tagName).toBe('SPAN');
      expect(bar.querySelector('.cell-link-goal')!.textContent).toBe(target);
    }
  });

  it('goes to a place in the file, and runs the commands of the menus', () => {
    const { bar, select, run } = open({ A1: "#'Sheet 1'!B2" });
    select('A1');
    const [goal, edit, remove] = bar.querySelectorAll('button');
    expect(goal.textContent).toBe("'Sheet 1'!B2");
    for (const button of [goal, edit, remove]) button.click();
    expect(run.mock.calls.map(([id]) => id)).toEqual(['insert.openLink', 'insert.link', 'insert.removeLink']);
  });

  it('only shows where the link leads on a protected file', () => {
    const { bar, select, tab, state, buttons } = open({ A1: WEB });
    state.setReadOnly(tab, true);
    select('A1');
    expect([bar.querySelector('a')!.href, buttons()]).toEqual([WEB, []]);
    state.setReadOnly(tab, false);
    expect(buttons()).toHaveLength(2);
  });

  it('is there for one cell, merged ones included, and not for more', () => {
    const { bar, select, doc, grid, tab, state } = open({ 'B2:C3': WEB });
    select('B2:C2');
    expect(bar.hidden).toBe(true);
    doc.setMergesOn(undefined, [parsePrintArea('B2:C3')!]);
    grid.refresh();
    select('C3');
    expect(bar.hidden).toBe(false);
    state.setSelection(tab, { row: 1, col: 0 }, { row: 1, col: 3 }, 'row');
    expect(bar.hidden).toBe(true);
  });

  it('waits until the pointer has selected, and a press on it selects nothing', () => {
    const { bar, cell, mouse, tab } = open({ B2: WEB });
    mouse(cell('B2'), 'mousedown');
    expect(tab.selection).toEqual({ row: 1, col: 1 });
    expect(bar.hidden).toBe(true);
    mouse(document, 'mouseup');
    expect(bar.hidden).toBe(false);
    const link = bar.querySelector('a')!;
    mouse(link, 'mousedown');
    mouse(document, 'mouseup');
    expect(bar.querySelector('a')).toBe(link);
    expect(tab.selection).toEqual({ row: 1, col: 1 });
  });

  it('leaves the cells next to its own free', () => {
    const { select, place } = open({ A1: WEB, D6: WEB });
    // Right and under: B2 starts at 200, 120.
    select('A1');
    expect(place()).toEqual([204, 124]);
    const narrow = open({ D2: WEB, D6: WEB }, { width: 520, height: 240 });
    // No room on the right: left and under the cell, then over it.
    narrow.select('D2');
    expect(narrow.place()).toEqual([400 - 4 - 150, 144]);
    narrow.select('D6');
    expect(narrow.place()).toEqual([246, 200 - 4 - 30]);
    const phone = open({ A1: WEB, A6: WEB }, { width: 240, height: 240 });
    // No room at any corner: the row under the cell, or over it, stays free.
    phone.select('A1');
    expect(phone.place()).toEqual([240 - 4 - 150, 124 + 20]);
    phone.select('A6');
    expect(phone.place()).toEqual([86, 200 - 4 - 30 - 20]);
  });

  it('says where a link leads in the tooltip, whatever its note says', () => {
    const { cell } = open({ B2: { target: WEB, tip: 'https://bank.example' }, C3: '#A1' });
    expect(cell('B2').dataset.tooltip).toBe(`https://bank.example\n${t('grid.linkTitle', { target: WEB })}`);
    expect(cell('C3').dataset.tooltip).toBe(t('grid.linkTitle', { target: 'A1' }));
    expect(cell('A1').dataset.tooltip ?? '').toBe('');
  });
});

describe('the bar beside a cell whose formula leads somewhere', () => {
  it('shows and follows the address the formula has now, which is changed in the formula', () => {
    const { bar, select, buttons, state, tab, cell, run } = open({ C3: WEB });
    state.editCell(tab, 1, 1, `=HYPERLINK("${WEB}?q="&A1, "My bank")`);
    select('B2');
    const link = bar.querySelector('a')!;
    expect([bar.hidden, link.textContent, link.getAttribute('href'), link.rel]).toEqual([
      false,
      `${WEB}?q=a1`,
      `${WEB}?q=a1`,
      'noopener noreferrer',
    ]);
    expect(buttons()).toEqual([]);
    expect(cell('B2').dataset.tooltip).toContain(t('grid.linkTitle', { target: `${WEB}?q=a1` }));
    state.editCell(tab, 0, 0, 'b');
    expect(bar.querySelector('a')!.textContent).toBe(`${WEB}?q=b`);
    select('C3');
    expect(buttons()).toEqual([t('linkBar.edit'), t('linkBar.remove')]);
    state.editCell(tab, 1, 1, '=HYPERLINK("#A5", "Down")');
    select('B2');
    bar.querySelector('button')!.click();
    expect(run).toHaveBeenCalledWith('insert.openLink');
    state.editCell(tab, 1, 1, '=HYPERLINK("javascript:alert(1)", "Press")');
    expect(bar.querySelector('a, button')).toBeNull();
    expect(bar.textContent).toBe('javascript:alert(1)');
    state.editCell(tab, 1, 1, '="none"');
    expect(bar.hidden).toBe(true);
  });
});

describe('the popover that asks where a link leads', () => {
  const input = (more: Partial<LinkDialogInput> = {}): LinkDialogInput => ({
    cellLabel: 'B2',
    link: null,
    suggested: '',
    sheets: [
      { name: 'Sheet1', rows: 10, cols: 5 },
      { name: '明細 1', rows: 3, cols: 3 },
    ],
    sheet: 'Sheet1',
    ...more,
  });
  const ask = (more: Partial<LinkDialogInput> = {}) => {
    const answer = chooseLink(input(more));
    const root = document.querySelector<HTMLElement>('.link-popover')!;
    const [address, cells, tip] = root.querySelectorAll<HTMLInputElement>('input[type="text"]');
    const sheet = root.querySelector('select')!;
    const kinds = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    const type = (field: HTMLInputElement, text: string): void => {
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const press = (label: string): void =>
      [...root.querySelectorAll('button')].find((b) => b.textContent === t(label))!.click();
    return {
      ...{ answer, root, address, cells, tip, sheet, type, press },
      choose: (kind: 'address' | 'place') => kinds.find(({ value }) => value === kind)!.click(),
      apply: () => press('dialog.link.apply'),
      shown: () =>
        [...root.querySelectorAll<HTMLElement>('.form-field:not([hidden]) > label')].map(
          (l) => l.textContent,
        ),
      problem: () =>
        [...root.querySelectorAll<HTMLElement>('[role="alert"]:not([hidden])')]
          .map((p) => p.textContent)
          .join(),
    };
  };
  const set = (goal: LinkGoal): LinkDialogResult => ({ action: 'set', goal });

  it('completes the address a person types, and takes none that is not followed', async () => {
    const form = ask();
    expect(form.shown()).toEqual([t('dialog.link.address'), t('dialog.link.tip')]);
    for (const text of ['', 'javascript:alert(1)', 'hello', 'file:///a']) {
      form.type(form.address, text);
      expect(form.problem()).toBe('');
      form.apply();
      expect(form.problem(), text).toBe(t('dialog.link.addressError'));
      expect(form.address.getAttribute('aria-invalid')).toBe('true');
    }
    form.type(form.address, ' example.com/x ');
    form.type(form.tip, ' Note ');
    form.address.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(await form.answer).toEqual(set({ target: 'https://example.com/x', tip: 'Note' }));
    expect(document.querySelector('.link-popover')).toBeNull();
  });

  it('leads to cells of any sheet, within its size', async () => {
    const form = ask();
    form.choose('place');
    expect(form.shown()).toEqual([t('dialog.link.sheet'), t('dialog.link.cells'), t('dialog.link.tip')]);
    expect(form.sheet.value).toBe('Sheet1');
    form.type(form.cells, 'Sheet1!B2');
    form.apply();
    expect(form.problem()).toBe(t('goToCell.error.invalid'));
    form.sheet.value = '明細 1';
    form.sheet.dispatchEvent(new Event('change', { bubbles: true }));
    expect(form.problem()).toBe('');
    form.type(form.cells, 'B9');
    form.apply();
    expect(form.problem()).toBe(t('goToCell.error.outOfBounds', { rows: 3, cols: 'C' }));
    form.type(form.cells, ' c3:b2 ');
    form.apply();
    expect(await form.answer).toEqual(set({ target: "#'明細 1'!B2:C3" }));
  });

  it('starts from the link the cell has, and can take it off', async () => {
    const place = ask({ link: { target: "#'明細 1'!B2:C3", tip: 'Go' } });
    expect([place.sheet.value, place.cells.value, place.tip.value, place.address.value]).toEqual([
      '明細 1',
      'B2:C3',
      'Go',
      '',
    ]);
    place.press('dialog.link.remove');
    expect(await place.answer).toEqual({ action: 'remove' });

    const own = ask({ link: { target: '#C4' } });
    expect([own.sheet.value, own.cells.value]).toEqual(['Sheet1', 'C4']);
    own.apply();
    expect(await own.answer).toEqual(set({ target: '#Sheet1!C4' }));

    // One a file has that is not followed stays when only the note changes.
    const other = ask({ link: { target: 'file:///C:/a.xlsx' } });
    other.type(other.tip, 'Shared folder');
    other.apply();
    expect(await other.answer).toEqual(set({ target: 'file:///C:/a.xlsx', tip: 'Shared folder' }));
  });

  it('changes nothing when it is closed', async () => {
    const form = ask({ suggested: 'https://example.com/' });
    expect(form.address.value).toBe('https://example.com/');
    expect(form.root.textContent).not.toContain(t('dialog.link.remove'));
    form.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(await form.answer).toBeNull();
  });
});
