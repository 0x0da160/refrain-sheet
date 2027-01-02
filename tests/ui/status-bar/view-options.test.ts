// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** How the table looks, changed from the status bar while it is in view (design system D-113). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandId } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { RowSpacing } from '../../../src/app/table-view';
import type { StatusBarCommands } from '../../../src/ui/status-bar/items';
import { viewOptionsButton } from '../../../src/ui/status-bar/view-options';
import { stubMenuChecks } from '../../support/stub-menu-checks';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
});
afterEach(() => setLocale(locale));

/** The commands a CSV file has, and those a worksheet has. */
const CSV: readonly CommandId[] = [
  'view.headingRow',
  'view.alignNumbers',
  'view.alignDates',
  'view.alignHeadings',
  'view.sheetFont.system',
  'view.stickyFirstRow',
  'view.stickyFirstColumn',
  'view.wrap',
  'view.bandedRows',
  'view.gridlines',
  'view.rowSpacing.narrow',
  'view.rowSpacing.regular',
  'view.rowSpacing.wide',
];
const WORKSHEET: readonly CommandId[] = [
  'view.stickyFirstRow',
  'view.stickyFirstColumn',
  'view.wrap',
  'view.bandedRows',
  'view.gridlines',
  'view.typeColors',
];

/** Opens the options over a window where `can` are the commands that can run, and keeps what they change. */
function opened(can: readonly CommandId[]) {
  const on = new Set(['headingRow', 'gridlines']);
  let spacing: RowSpacing = 'regular';
  const ran: CommandId[] = [];
  const commands: StatusBarCommands = {
    isEnabled: (id: CommandId) => can.includes(id),
    run: vi.fn((id: CommandId) => {
      ran.push(id);
      const [, name, value] = id.split('.');
      if (name === 'rowSpacing') spacing = value as RowSpacing;
      else if (!on.delete(name)) on.add(name);
      return Promise.resolve();
    }),
  } as unknown as StatusBarCommands;
  const checks = stubMenuChecks({
    headingRow: () => on.has('headingRow'),
    wrap: () => on.has('wrap'),
    rowSpacing: () => spacing,
  });
  const button = viewOptionsButton(commands, checks);
  document.body.append(button);
  button.click();
  const popover = document.querySelector<HTMLElement>('.view-options')!;
  const box = (name: string) => popover.querySelector<HTMLInputElement>(`#view-options-${name}`);
  return { ran, popover, button, box };
}

const shownNames = (popover: HTMLElement): string[] =>
  [...popover.querySelectorAll<HTMLElement>('.form-choices > *')]
    .filter((line) => !line.hidden)
    .map((line) => line.textContent ?? '');

describe('the table view options', () => {
  it('opens beside a button that says what it opens', () => {
    const { button, popover } = opened(CSV);
    expect(button.getAttribute('aria-label')).toBe(t('viewOptions.title'));
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(popover.getAttribute('aria-label')).toBe(t('viewOptions.title'));
  });

  it('lists what a file without formats can use, by the names of the View menu', () => {
    const { popover } = opened(CSV);
    expect(shownNames(popover)).toEqual(
      [
        'headingRow',
        'stickyFirstColumn',
        'wrap',
        'bandedRows',
        'gridlines',
        'alignNumbers',
        'alignDates',
        'alignHeadings',
      ].map((name) => t(`menu.view.${name}`)),
    );
    expect(popover.querySelectorAll('input[type="radio"]')).toHaveLength(3);
  });

  it('lists what a worksheet can use', () => {
    const { popover } = opened(WORKSHEET);
    expect(shownNames(popover)).toEqual(
      ['stickyFirstRow', 'stickyFirstColumn', 'wrap', 'bandedRows', 'gridlines', 'typeColors'].map((name) =>
        t(`menu.view.${name}`),
      ),
    );
    expect(popover.querySelector('input[type="radio"]')).toBeNull();
  });

  it('shows how each stands, runs its command at once and stays open', async () => {
    const { popover, box, ran } = opened(CSV);
    expect([box('gridlines')?.checked, box('wrap')?.checked]).toEqual([true, false]);
    box('wrap')!.click();
    await vi.waitFor(() => expect(ran).toEqual(['view.wrap']));
    expect(box('wrap')?.checked).toBe(true);
    expect(popover.isConnected).toBe(true);
  });

  it('offers to pin the first row only while no heading row stays in view by itself', async () => {
    const { popover, box } = opened(CSV);
    const name = t('menu.view.stickyFirstRow');
    expect(shownNames(popover)).not.toContain(name);
    box('headingRow')!.click();
    await vi.waitFor(() => expect(shownNames(popover)).toContain(name));
  });

  it('sets the row spacing by a press on one of three segments', () => {
    const { popover, ran } = opened(CSV);
    const wide = popover.querySelector<HTMLInputElement>('#view-spacing-wide')!;
    expect(popover.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.id).toBe(
      'view-spacing-regular',
    );
    wide.click();
    expect(ran).toEqual(['view.rowSpacing.wide']);
  });

  it('has the fonts of the View menu in their groups, the one in use chosen', () => {
    const { popover, ran } = opened(CSV);
    const select = popover.querySelector<HTMLSelectElement>('#view-options-font')!;
    expect(select.querySelectorAll('optgroup')).toHaveLength(2);
    expect(select.selectedOptions).toHaveLength(1);
    const other = [...select.options].find((option) => !option.selected)!;
    select.value = other.value;
    select.dispatchEvent(new Event('change'));
    expect(ran).toEqual([other.value]);
  });
});
