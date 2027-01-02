// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A phone has no menu bar (design system D-56): the bottom action bar offers
 * Check, Type, Format, Insert and All Actions, and All Actions lists every
 * menu on one whole-screen page, with the action search at the top and each
 * submenu on a page of its own that slides in from the right. CSS decides
 * which of the two the screen shows, which jsdom does not evaluate, so these
 * tests cover what each one offers and does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands } from '../../../src/app/commands';
import { setMinimalEditionForTests } from '../../../src/app/edition';
import { t } from '../../../src/app/i18n';
import { MenuBar } from '../../../src/ui/menu-bar';
import { ActionBar } from '../../../src/ui/menu-bar/action-bar';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';
import { stubMenuChecks } from '../../support/stub-menu-checks';
import { shimDialogElement } from '../../support/dialog-shim';

function setup() {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const bar = new MenuBar(commands, stubMenuChecks());
  document.body.append(bar.element);
  return { state, commands, bar };
}

const dialog = (): HTMLDialogElement | null =>
  document.querySelector<HTMLDialogElement>('dialog.all-actions');
const title = (): string | null | undefined => dialog()?.querySelector('.all-actions-title')?.textContent;
const headings = (): Array<string | null> =>
  Array.from(document.querySelectorAll('.all-actions-heading')).map((h) => h.textContent);
const row = (selector: string): HTMLButtonElement =>
  dialog()!.querySelector<HTMLButtonElement>(`.all-actions-item${selector}`)!;
const escape = (): void => {
  dialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
};

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  shimDialogElement();
});

afterEach(() => {
  setMinimalEditionForTests(false);
  vi.unstubAllGlobals();
});

describe('All Actions', () => {
  it('lists every menu under its name on the first page, with the search at the top', () => {
    const { bar } = setup();
    bar.allActions.open();

    expect(dialog()?.open).toBe(true);
    expect(title()).toBe(t('allActions.title'));
    expect(headings()).toEqual(
      [
        'menu.file',
        'menu.edit',
        'menu.view',
        'menu.insert',
        'menu.format',
        'menu.data',
        'menu.sheet',
        'menu.help',
      ].map((key) => t(key)),
    );
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-search')!.hidden).toBe(false);
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-back')!.hidden).toBe(true);
    expect(row('[data-command="file.save"]')).not.toBeNull();
  });

  it('opens a submenu as its own page, and Back returns to the list', () => {
    const { bar } = setup();
    bar.allActions.open();

    row('[data-submenu="menu.file.export"]').click();
    expect(title()).toBe(t('menu.file.export'));
    expect(headings()).toEqual([]);
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-search')!.hidden).toBe(true);
    expect(dialog()!.querySelector('.all-actions-body')!.getAttribute('data-motion')).toBe('forward');

    dialog()!.querySelector<HTMLButtonElement>('.all-actions-back')!.click();
    expect(title()).toBe(t('allActions.title'));
    expect(dialog()!.querySelector('.all-actions-body')!.getAttribute('data-motion')).toBe('back');
  });

  it('goes back a page on Escape, and closes from the first page', () => {
    const { bar } = setup();
    bar.allActions.open();
    row('[data-submenu="menu.file.export"]').click();

    escape();
    expect(title()).toBe(t('allActions.title'));
    escape();
    expect(dialog()).toBeNull();
    expect(bar.allActions.isOpen).toBe(false);
  });

  it('opens on one menu, with Back to every menu', () => {
    const { bar } = setup();
    bar.allActions.open({ menu: 'menu.format' });

    expect(title()).toBe(t('menu.format'));
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-back')!.hidden).toBe(false);
    escape();
    expect(title()).toBe(t('allActions.title'));
  });

  it('finds an action by name and says where it is, or that nothing matched', () => {
    const { bar } = setup();
    bar.allActions.open({ search: true });
    const input = dialog()!.querySelector<HTMLInputElement>('.all-actions-search-input')!;
    expect(document.activeElement).toBe(input);

    input.value = 'save';
    input.dispatchEvent(new Event('input'));
    const first = dialog()!.querySelector('.all-actions-item');
    expect(first?.getAttribute('data-command')).toBe('file.save');
    expect(first?.querySelector('.all-actions-place')?.textContent).toBe(t('menu.file'));
    expect(headings()).toEqual([]);

    input.value = 'zzqx';
    input.dispatchEvent(new Event('input'));
    expect(dialog()!.querySelector('.all-actions-note')?.textContent).toBe(
      t('actionSearch.none', { query: 'zzqx' }),
    );
  });

  it('closes, runs the action, and lists it first among the recent ones next time', () => {
    const { bar, commands, state } = setup();
    state.addTab('a.csv', doc('a,b\n'), null);
    const run = vi.spyOn(commands, 'run');
    bar.allActions.open();

    row('[data-command="view.wrap"]').click();
    expect(dialog()).toBeNull();
    expect(run).toHaveBeenCalledWith('view.wrap');

    bar.allActions.open();
    expect(headings()[0]).toBe(t('actionSearch.recent'));
    const recent = dialog()!.querySelector('.all-actions-section .all-actions-item');
    expect(recent?.getAttribute('data-command')).toBe('view.wrap');
  });

  it('greys an action that cannot run now and says why in full', () => {
    const { bar, commands, state } = setup();
    // A CSV file cannot keep bold text.
    state.addTab('a.csv', doc('a,b\n'), null);
    bar.allActions.open();

    const bold = row('[data-command="format.bold"]');
    expect(bold.disabled).toBe(true);
    const reason = commands.disabledReason('format.bold');
    expect(reason).toBeTruthy();
    expect(bold.querySelector('.all-actions-reason')?.textContent).toBe(reason);
  });

  it('takes Search Actions at a phone width, where the menu bar is hidden', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('43.75em') }));
    const { bar } = setup();
    bar.openSearch();

    expect(dialog()?.open).toBe(true);
    expect(document.activeElement?.classList.contains('all-actions-search-input')).toBe(true);
  });
});

describe('the bottom action bar', () => {
  function barWith(state: AppState) {
    const commands = new Commands(state, stubUi(), document);
    const host = {
      startTyping: vi.fn(),
      canStartTyping: () => state.activeTab !== null,
      hasDocument: () => state.activeTab !== null,
      allActions: new MenuBar(commands, stubMenuChecks()).allActions,
    };
    host.allActions.bar = new ActionBar(commands, host);
    const actionBar = new ActionBar(commands, host);
    document.body.append(actionBar.element);
    const button = (id: string) =>
      actionBar.element.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)!;
    return { actionBar, host, button };
  }

  it('offers Check, Type, Format, Insert and All Actions, in that order', () => {
    const { actionBar } = barWith(new AppState());
    const labels = Array.from(actionBar.element.querySelectorAll('.action-bar-label')).map(
      (l) => l.textContent,
    );
    expect(labels).toEqual(['check', 'type', 'format', 'insert', 'all'].map((id) => t(`actionBar.${id}`)));
    expect(actionBar.element.getAttribute('aria-label')).toBe(t('actionBar.label'));
  });

  it('opens All Actions on the Format or Insert menu, or on every menu', () => {
    const state = new AppState();
    state.addTab('a.csv', doc('a,b\n'), null);
    const { button } = barWith(state);
    button('format').click();
    expect(title()).toBe(t('menu.format'));
    button('insert').click();
    expect(title()).toBe(t('menu.insert'));
    button('all').click();
    expect(title()).toBe(t('allActions.title'));
  });

  it('stays under the list, where the icon it was opened from closes it again', () => {
    const state = new AppState();
    state.addTab('a.csv', doc('a,b\n'), null);
    const { host, button } = barWith(state);
    const under = (id: string) =>
      dialog()!.querySelector<HTMLButtonElement>(`.action-bar [data-action="${id}"]`)!;
    const open = () => ['format', 'insert', 'all'].filter((id) => under(id).ariaExpanded === 'true');

    button('format').click();
    expect(dialog()!.lastElementChild!.classList).toContain('action-bar');
    expect(open()).toEqual(['format']);
    under('insert').click();
    expect(title()).toBe(t('menu.insert'));
    expect(open()).toEqual(['insert']);
    under('insert').click();
    expect(dialog()).toBeNull();

    // Type is for the sheet: the list makes way first.
    button('all').click();
    under('type').click();
    expect(dialog()).toBeNull();
    expect(host.startTyping).toHaveBeenCalledOnce();
  });

  it('leaves only All Actions to press on the home screen, where no file is open', () => {
    const state = new AppState();
    const { actionBar, button } = barWith(state);
    const enabled = () => ['check', 'type', 'format', 'insert', 'all'].filter((id) => !button(id).disabled);
    expect(enabled()).toEqual(['all']);
    button('format').click();
    button('insert').click();
    expect(dialog()).toBeNull();

    state.addTab('a.csv', doc('a,b\n'), null);
    actionBar.render();
    expect(enabled()).toEqual(['check', 'type', 'format', 'insert', 'all']);
  });

  it('keeps Undo where the edition has no Check', () => {
    setMinimalEditionForTests(true);
    const state = new AppState();
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    const { actionBar, button } = barWith(state);
    expect(button('check')).toBeNull();
    expect(button('undo').disabled).toBe(true);

    state.editCell(tab, 0, 0, 'x');
    actionBar.render();
    button('undo').click();
    expect(tab.doc.getValue(0, 0)).toBe('a');
  });

  it('starts typing only when a sheet is open', () => {
    const state = new AppState();
    const { actionBar, host, button } = barWith(state);
    expect(button('type').disabled).toBe(true);

    state.addTab('a.csv', doc('a,b\n'), null);
    actionBar.render();
    expect(button('type').disabled).toBe(false);
    button('type').click();
    expect(host.startTyping).toHaveBeenCalledOnce();
  });
});
