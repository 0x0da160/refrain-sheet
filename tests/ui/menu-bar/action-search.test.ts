// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The action search beside the menu bar (design system D-54): it finds a
 * command by its name in either language or by another word for it, shows
 * where it is in the menus and its shortcut, greys one that cannot be used
 * now with the reason, lists the five most recent actions while the field is
 * empty, and Alt+/ (`app.findAction`) puts the keyboard in it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { COMMAND_IDS } from '../../../src/app/commands/catalog';
import { CATALOGS, getLocale, setLocale, t } from '../../../src/app/i18n';
import { getRecentActions, rememberAction } from '../../../src/app/recent-actions';
import { AppState } from '../../../src/app/state';
import { MenuBar } from '../../../src/ui/menu-bar';
import {
  actionEntries,
  entryPlace,
  groupByMenu,
  searchActions,
  type ActionEntry,
} from '../../../src/ui/menu-bar/action-index';
import { defaultMenus } from '../../../src/ui/menu-bar/menus';
import { foldForSearch, matchedParts } from '../../../src/ui/search-text';
import { doc as csvDoc } from '../../support/helpers';
import { stubMenuChecks } from '../../support/stub-menu-checks';

/** A UI port whose every call does nothing, except those given. */
function quietUi(known: Partial<UiPort> = {}): UiPort {
  return new Proxy(known, {
    get: (target, key: string) => target[key as keyof UiPort] ?? vi.fn(async () => null),
  }) as UiPort;
}

const entries = (): ActionEntry[] => actionEntries(defaultMenus(stubMenuChecks()));
/** With a sheet of cells in front: the commands for the lines of a text cannot run. */
const onCells = (command: string): boolean => !command.startsWith('lines.');
const onText = (command: string): boolean => !command.startsWith('sheet.');
const ids = (query: string, enabled = onCells): string[] =>
  searchActions(entries(), query, enabled).map((e) => e.command);

describe('what the action search finds', () => {
  const before = getLocale();
  beforeEach(() => setLocale('en'));
  afterEach(() => setLocale(before));

  it('folds case, width, the ellipsis, and katakana to hiragana', () => {
    expect(foldForSearch('Ｓｏｒｔ…')).toBe('sort');
    expect(foldForSearch('ソート')).toBe(foldForSearch('そーと'));
    expect(foldForSearch('Copy As (Markdown)')).toBe('copy as markdown');
  });

  it('holds every menu command once, and the right-click-only ones with their place', () => {
    const all = entries().map((e) => e.command);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual(
      expect.arrayContaining(['sheet.sort', 'app.settings', 'object.bringToFront', 'tab.moveLeft']),
    );
    const front = entries().find((e) => e.command === 'object.bringToFront')!;
    expect(entryPlace(front)).toBe(t('actionSearch.place.object'));
  });

  it('gathers the matches under their menus, the best match first', () => {
    const found = searchActions(entries(), 'sort', onCells);
    const groups = groupByMenu(found);
    expect(groups[0].menuKey).toBe('menu.data');
    expect(groups[0].entries[0]).toBe(found[0]);
    expect(groups.flatMap((g) => g.entries)).toHaveLength(found.length);
    expect(new Set(groups.map((g) => g.menuKey)).size).toBe(groups.length);
  });

  it('marks the letters that match, whatever their width, case or kana', () => {
    const marked = (label: string, query: string): string =>
      matchedParts(label, query)
        .map((part) => (part.matched ? `[${part.text}]` : part.text))
        .join('');
    expect(marked('Number Format…', 'form')).toBe('Number [Form]at…');
    expect(marked('Copy As Markdown', 'mark copy')).toBe('[Copy] As [Mark]down');
    expect(marked('ＣＳＶとして書き出す', 'csv')).toBe('[ＣＳＶ]として書き出す');
    expect(marked('フィルター…', 'ふぃる')).toBe('[フィル]ター…');
    // Found by another name: nothing in this one matched.
    expect(marked('Sort…', '並べ替え')).toBe('Sort…');
  });

  it('puts a name that starts with the query first', () => {
    expect(ids('sort')[0]).toBe('sheet.sort');
    expect(ids('number format')[0]).toBe('format.numberFormat');
  });

  it('puts a command that can run now before an equally good one that cannot', () => {
    expect(ids('sort')[0]).toBe('sheet.sort');
    expect(ids('sort', onText)[0]).toBe('lines.sortAscending');
    setLocale('ja');
    expect(ids('行を削除')[0]).toBe('sheet.deleteRows');
    expect(ids('行を削除', onText)[0]).toBe('lines.delete');
    // A better match still comes first, greyed or not.
    expect(ids('行を複製')[0]).toBe('lines.duplicate');
  });

  it('finds a command by its name in the other language', () => {
    expect(ids('並べ替え')).toContain('sheet.sort');
    setLocale('ja');
    expect(ids('number format')[0]).toBe('format.numberFormat');
  });

  it('finds a command by another word for it, in either script', () => {
    expect(ids('dark mode')).toEqual(['app.settings']);
    expect(ids('ソート')).toContain('sheet.sort');
    expect(ids('そーと')).toContain('sheet.sort');
    expect(ids('freeze panes')).toEqual(
      expect.arrayContaining(['view.stickyFirstRow', 'view.stickyFirstColumn', 'view.freezeAtSelection']),
    );
  });

  it('finds a Japanese name whatever particle joins its words, or none', () => {
    setLocale('ja');
    for (const query of ['シートを複製', 'シートの複製', 'シート複製']) {
      expect(ids(query)).toEqual(['worksheet.duplicate']);
    }
    expect(ids('行に移動')[0]).toBe('search.goToLine');
    // The ノ of ノート is not one: without it, every シート would match.
    expect(ids('ノート')).not.toContain('worksheet.duplicate');
  });

  it('finds a command by the name it had before', () => {
    setLocale('ja');
    expect(ids('縞模様の行')).toEqual(['view.bandedRows']);
    expect(ids('前後の空白を除く')).toEqual(['data.trimSpaces']);
    expect(ids('文法を確かめる', onText)).toEqual(['source.checkSyntax']);
  });

  it('finds the commands of a submenu by its name, and needs every word to match', () => {
    expect(ids('export')).toEqual(expect.arrayContaining(['sheet.exportCsv', 'sheet.exportXlsx']));
    expect(ids('number zzz')).toEqual([]);
  });

  it('shows where a command is in the menus', () => {
    const numberFormat = entries().find((e) => e.command === 'format.numberFormat')!;
    expect(entryPlace(numberFormat)).toBe(`${t('menu.format')} > ${t('menu.format.numbers')}`);
  });

  it('has aliases only for commands that exist', () => {
    for (const locale of ['en', 'ja'] as const) {
      const aliased = Object.keys(CATALOGS[locale])
        .filter((key) => key.startsWith('actionSearch.alias.'))
        .map((key) => key.slice('actionSearch.alias.'.length));
      expect(aliased.filter((id) => !(COMMAND_IDS as string[]).includes(id))).toEqual([]);
    }
  });
});

describe('the action search field', () => {
  const before = getLocale();

  beforeEach(() => {
    setLocale('en');
    localStorage.clear();
    document.body.textContent = '';
  });
  afterEach(() => setLocale(before));

  function setup(withTab = true) {
    const state = new AppState();
    const notify = vi.fn();
    const commands = new Commands(state, quietUi({ notify }), document);
    if (withTab) {
      const tab = state.addTab('t.csv', csvDoc('a,b\n1,2\n'), null);
      state.setSelection(tab, { row: 0, col: 0 }, null);
    }
    const bar = new MenuBar(commands, stubMenuChecks());
    commands.panelActions = {
      openComments: vi.fn(),
      openChecks: vi.fn(),
      openColumns: vi.fn(),
      openValidationCheck: vi.fn(),
      openCharacterCheck: vi.fn(),
      openValueChanges: vi.fn(),
      openImportCheck: vi.fn(),
      openPrint: vi.fn(),
      customizeToolbar: vi.fn(),
      customizeStatusBar: vi.fn(),
      openObjects: vi.fn(),
      openActionSearch: () => bar.openSearch(),
    };
    const elsewhere = document.createElement('button');
    document.body.append(bar.element, elsewhere);
    const input = bar.element.querySelector<HTMLInputElement>('.action-search-input')!;
    const list = document.querySelector<HTMLElement>('#action-search-list')!;
    const type = (text: string): void => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
    };
    const key = (k: string): void => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    };
    const options = (): HTMLElement[] => Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
    return { state, commands, bar, input, list, type, key, options, elsewhere };
  }

  it('is a labelled combobox after the menu names, outside the menubar', () => {
    const { bar, input } = setup();
    expect(bar.element.lastElementChild).toBe(bar.search.element);
    expect(bar.element.querySelector('[role="menubar"]')?.contains(input)).toBe(false);
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-label')).toBe(t('actionSearch.label', { key: 'Alt+/' }));
    expect(input.getAttribute('aria-keyshortcuts')).toBe('Alt+/');
  });

  it('Alt+/ puts the keyboard in it with the list open, and Escape gives it back', async () => {
    const { commands, input, list, key, elsewhere } = setup();
    elsewhere.focus();
    await commands.run('app.findAction');
    expect(document.activeElement).toBe(input);
    expect(list.hidden).toBe(false);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    // Nothing used yet: a hint instead of recent actions.
    expect(list.textContent).toBe(t('actionSearch.hint'));
    key('Escape');
    expect(list.hidden).toBe(true);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('lists matches with their place and shortcut, and moves the highlight with the arrow keys', async () => {
    const { commands, input, type, key, options } = setup();
    await commands.run('app.findAction');
    type('undo');
    const first = options()[0];
    expect(first.dataset.command).toBe('edit.undo');
    // The menu that holds it is the heading above, so its place is not said again.
    expect(first.querySelector('.action-search-place')).toBeNull();
    const group = first.closest('[role="group"]')!;
    expect(group.firstElementChild?.textContent).toBe(t('menu.edit'));
    expect(group.getAttribute('aria-labelledby')).toBe(group.firstElementChild?.id);
    expect(first.querySelector('.search-match')?.textContent).toBe('Undo');
    expect(first.querySelector('.shortcut')?.textContent).toBe('Ctrl+Z');
    expect(input.getAttribute('aria-activedescendant')).toBe(first.id);
    type('copy');
    key('ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[1].id);
    key('ArrowUp');
    key('ArrowUp');
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[options().length - 1].id);
  });

  it('greys a command that cannot be used now and says why; Enter does not run it', async () => {
    // Text formatting needs an RSF workbook; on a CSV tab it is greyed with the reason.
    const { commands, type, key, options } = setup();
    const run = vi.spyOn(commands, 'run');
    await commands.run('app.findAction');
    type('bold');
    const bold = options()[0];
    expect(bold.dataset.command).toBe('format.bold');
    expect(bold.getAttribute('aria-disabled')).toBe('true');
    const reason = commands.disabledReason('format.bold')!;
    expect(reason).toBeTruthy();
    // In full, in the option's own text (a phone shows no tooltip).
    expect(bold.querySelector('.action-search-reason')?.textContent).toBe(reason);
    key('Enter');
    expect(run).not.toHaveBeenCalledWith('format.bold');
  });

  it('forgets where the keyboard came from once it leaves the field another way', async () => {
    const { commands, input, key, elsewhere } = setup();
    elsewhere.focus();
    await commands.run('app.findAction');
    // Tab or a click elsewhere, then a click back into the field.
    input.blur();
    input.focus();
    key('Escape');
    expect(document.activeElement).not.toBe(elsewhere);
    expect(document.activeElement).not.toBe(input);
  });

  it('runs the highlighted command with Enter, gives the keyboard back, and remembers it', async () => {
    const { commands, input, list, type, key, elsewhere } = setup();
    const run = vi.spyOn(commands, 'run');
    elsewhere.focus();
    await commands.run('app.findAction');
    type('select all');
    key('Enter');
    expect(run).toHaveBeenCalledWith('edit.selectAll');
    expect(list.hidden).toBe(true);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(elsewhere);
    expect(getRecentActions()).toEqual(['edit.selectAll']);
  });

  it('lists the five most recent actions while the field is empty, newest first', async () => {
    const { commands, list, options } = setup();
    for (const id of ['edit.undo', 'edit.redo', 'edit.copy', 'edit.cut', 'edit.paste', 'edit.selectAll']) {
      rememberAction(id);
    }
    rememberAction('edit.copy');
    // Opening the search from Help is not an action to find again.
    rememberAction('app.findAction');
    await commands.run('app.findAction');
    expect(list.querySelector('.action-search-heading')?.textContent).toBe(t('actionSearch.recent'));
    expect(options().map((o) => o.dataset.command)).toEqual([
      'edit.copy',
      'edit.selectAll',
      'edit.paste',
      'edit.cut',
      'edit.redo',
    ]);
  });

  it('says so when nothing matches', async () => {
    const { commands, list, type, options } = setup();
    await commands.run('app.findAction');
    type('zzzz');
    expect(options()).toEqual([]);
    expect(list.textContent).toBe(t('actionSearch.none', { query: 'zzzz' }));
  });

  it('keeps its text and the keyboard while the menu bar redraws', async () => {
    const { commands, bar, input, type } = setup();
    await commands.run('app.findAction');
    type('sor');
    bar.render();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('sor');
    expect(bar.element.querySelectorAll('.action-search')).toHaveLength(1);
  });

  it('remembers a command run from the menus too', () => {
    const { bar } = setup();
    Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button'))
      .find((b) => b.textContent === t('menu.edit'))!
      .click();
    Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-item'))
      .find((b) => b.dataset.command === 'edit.copy')!
      .click();
    expect(getRecentActions()).toEqual(['edit.copy']);
  });

  it('speaks the current language', async () => {
    const { commands, input, type, options } = setup();
    setLocale('ja');
    expect(input.placeholder).toBe(CATALOGS.ja['actionSearch.placeholder']);
    await commands.run('app.findAction');
    type('並べ替え');
    expect(options()[0].querySelector('.label')?.textContent).toBe(CATALOGS.ja['menu.sheet.sort']);
  });
});
