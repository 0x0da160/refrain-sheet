// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A submenu parent whose every entry is unavailable is greyed
 * (`aria-disabled`) in the menu bar, in the phone's All Actions list and in
 * the right-click menus, yet it still opens, so the greyed entries inside
 * and why each cannot be used can be read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { t } from '../../src/app/i18n';
import { ContextMenu, closeAllContextMenus } from '../../src/ui/context-menu';
import { MenuBar } from '../../src/ui/menu-bar';
import { allUnavailable } from '../../src/ui/menu-availability';
import { doc } from '../support/helpers';
import { shimDialogElement } from '../support/dialog-shim';
import { stubMenuChecks } from '../support/stub-menu-checks';
import { stubUi } from '../support/stub-ui';

interface Entry {
  name: string;
  off?: boolean;
  heading?: boolean;
  submenu?: Array<Entry | 'separator'>;
}

const unavailable = (entry: Entry): boolean | null => (entry.heading ? null : entry.off === true);

function setup() {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const bar = new MenuBar(commands, stubMenuChecks());
  document.body.append(bar.element);
  return { state, bar };
}

/** Opens File and returns its Export submenu parent. */
function exportParent(bar: MenuBar): HTMLButtonElement {
  const file = Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button')).find(
    (button) => button.textContent === t('menu.file'),
  )!;
  file.click();
  return bar.element.querySelector<HTMLButtonElement>('.menu-item[data-submenu="menu.file.export"]')!;
}

beforeEach(() => {
  closeAllContextMenus();
  document.body.textContent = '';
  localStorage.clear();
  shimDialogElement();
});

describe('allUnavailable', () => {
  it('is true only when every command, at any depth, is unavailable', () => {
    const off = (name: string): Entry => ({ name, off: true });
    expect(allUnavailable<Entry>([off('a'), 'separator', off('b')], unavailable)).toBe(true);
    expect(allUnavailable<Entry>([off('a'), { name: 'b' }], unavailable)).toBe(false);
    expect(allUnavailable<Entry>([off('a'), { name: 'more', submenu: [off('c')] }], unavailable)).toBe(true);
    expect(allUnavailable<Entry>([off('a'), { name: 'more', submenu: [{ name: 'c' }] }], unavailable)).toBe(
      false,
    );
  });

  it('does not count a group heading either way, and needs at least one command', () => {
    expect(
      allUnavailable<Entry>(
        [
          { name: 'Group', heading: true },
          { name: 'a', off: true },
        ],
        unavailable,
      ),
    ).toBe(true);
    expect(allUnavailable<Entry>([{ name: 'Group', heading: true }], unavailable)).toBe(false);
    expect(allUnavailable<Entry>([], unavailable)).toBe(false);
  });
});

describe('a submenu with nothing usable in it', () => {
  it('greys its parent in the menu bar, which still takes the keyboard and opens', () => {
    // With no document open, nothing under File > Export can run.
    const { bar } = setup();
    const parent = exportParent(bar);
    expect(parent.getAttribute('aria-disabled')).toBe('true');
    expect(parent.disabled).toBe(false);

    parent.focus();
    parent.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const submenu = document.querySelector<HTMLElement>('.menu-list.submenu')!;
    expect(submenu.querySelector('[data-command="sheet.exportCsv"]')).not.toBeNull();
    expect(
      Array.from(submenu.querySelectorAll<HTMLButtonElement>('.menu-item')).every((item) => item.disabled),
    ).toBe(true);
  });

  it('leaves the parent as it is once something inside can be used', () => {
    const { bar, state } = setup();
    state.addTab('a.csv', doc('a,b\n1,2\n'), null);
    expect(exportParent(bar).hasAttribute('aria-disabled')).toBe(false);
  });

  it('greys its row in All Actions, which still opens its page', () => {
    const { bar } = setup();
    bar.allActions.open();
    const row = document.querySelector<HTMLButtonElement>(
      'dialog.all-actions .all-actions-item[data-submenu="menu.file.export"]',
    )!;
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.disabled).toBe(false);

    row.click();
    expect(document.querySelector('dialog.all-actions .all-actions-title')?.textContent).toBe(
      t('menu.file.export'),
    );
  });

  it('greys its parent in a right-click menu, which still opens it', () => {
    ContextMenu.open(
      [
        { label: 'Nothing usable', submenu: [{ label: 'Off', disabled: true, onSelect: vi.fn() }] },
        {
          label: 'Something usable',
          submenu: [
            { label: 'Off', disabled: true, onSelect: vi.fn() },
            { label: 'On', onSelect: vi.fn() },
          ],
        },
      ],
      10,
      10,
    );
    const [greyed, plain] = document.querySelectorAll<HTMLButtonElement>('.context-menu .menu-item');
    expect(greyed.getAttribute('aria-disabled')).toBe('true');
    expect(greyed.disabled).toBe(false);
    expect(plain.hasAttribute('aria-disabled')).toBe(false);

    greyed.click();
    expect(document.querySelector('.context-menu.submenu')?.textContent).toContain('Off');
  });
});
