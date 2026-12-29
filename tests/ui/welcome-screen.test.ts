// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { t } from '../../src/app/i18n';
import { APP_VERSION_DISPLAY } from '../../src/app/version';
import { FormulaBar } from '../../src/ui/formula-bar';
import { StatusBar } from '../../src/ui/status-bar';
import { WelcomeScreen } from '../../src/ui/welcome-screen';
import { doc } from '../support/helpers';
import { stubUi } from '../support/stub-ui';

/** Mirror the app shell's wiring: the welcome screen shows exactly when no tab is open. */
function setup(overrides: Partial<UiPort> = {}) {
  const ui = stubUi(overrides);
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const welcome = new WelcomeScreen(commands);
  document.body.append(welcome.element);
  const refresh = () => welcome.refresh(state.tabs.length === 0);
  state.subscribe(refresh);
  refresh();
  return { ui, state, commands, welcome };
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('welcome screen (initial screen)', () => {
  it('is shown on first launch with localized entry points', () => {
    const { welcome } = setup();
    expect(welcome.element.hidden).toBe(false);
    const buttons = welcome.element.querySelectorAll<HTMLButtonElement>(
      '.welcome-open.primary, .welcome-action',
    );
    expect(buttons).toHaveLength(5);
    expect(buttons[0].textContent).toBe(t('welcome.open'));
    expect(buttons[1].textContent).toBe(t('welcome.new'));
    expect(buttons[2].textContent).toBe(t('welcome.newCsv'));
    expect(buttons[3].textContent).toBe(t('welcome.newTsv'));
    expect(buttons[4].textContent).toBe(t('welcome.newJsonl'));
    expect(welcome.element.querySelector('.welcome-drop')!.textContent).toBe(t('welcome.dropCompare'));
    // The offline/network-behavior description moved to Help ▸ About (#520).
    expect(welcome.element.querySelector('.welcome-note')).toBeNull();
  });

  it('the New Spreadsheet entry point creates a document and hides the screen', () => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-open.primary, .welcome-action')[1].click();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].doc.kind).toBe('rsf');
    expect(welcome.element.hidden).toBe(true);
  });

  it('the New CSV entry point creates a blank, editable CSV document and hides the screen (#396)', () => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-open.primary, .welcome-action')[2].click();
    expect(state.tabs).toHaveLength(1);
    const tab = state.tabs[0];
    expect(tab.doc.kind).toBe('csv');
    expect(tab.name.endsWith('.csv')).toBe(true);
    // A single blank row/column, not zero rows — otherwise the grid has no
    // selectable cell to start typing into (see Grid.refresh's empty state).
    expect(tab.doc.rowCount).toBe(1);
    expect(welcome.element.hidden).toBe(true);
  });

  it.each([
    ['markdown', '.md', 0],
    ['json', '.json', 1],
    ['yaml', '.yaml', 2],
    ['text', '.txt', 3],
  ] as const)('the New %s entry point opens an empty %s editor', (kind, ext, index) => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-text-action')[index].click();
    expect(state.tabs).toHaveLength(1);
    const tab = state.tabs[0];
    expect(tab.name.endsWith(ext)).toBe(true);
    expect(tab.textFile?.kind).toBe(kind);
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.doc.isDirty).toBe(false);
    expect(welcome.element.hidden).toBe(true);
  });

  it('groups the entry points under Open, New and Try a sample', () => {
    const { welcome } = setup();
    const titles = [...welcome.element.querySelectorAll('.welcome-group-title')].map((h) => h.textContent);
    expect(titles).toEqual([t('welcome.openTitle'), t('welcome.newTitle'), t('welcome.trySample')]);
    const open = welcome.element.querySelector('.welcome-open-group')!;
    // No Google Drive in this build; comparing and the JSON-table import are
    // there.
    expect(
      [...open.querySelectorAll('.welcome-group-items button')].map(
        (b) => b.getAttribute('aria-label') ?? b.textContent,
      ),
    ).toEqual([
      t('welcome.open'),
      t('menu.data.compareDiff'),
      t('welcome.importJsonTable'),
      t('menu.help.jsonTable'),
    ]);
    const kinds = welcome.element.querySelectorAll('.welcome-new-group button');
    expect(kinds).toHaveLength(8);
  });

  it('says under the logotype that a CSV file is not broken and files stay on the device', () => {
    const { commands, welcome } = setup();
    const subtitle = () => welcome.element.querySelector('.welcome-header p')!.textContent;
    expect(subtitle()).toBe(t('app.subtitle'));
    // Where Google Drive is offered, the line names it as the only way out, as Getting Started does.
    vi.spyOn(commands, 'driveAvailable').mockReturnValue(true);
    welcome.refresh(true);
    expect(subtitle()).toBe(t('app.subtitleHosted'));
    expect(welcome.element.querySelector('.welcome-open-group')!.textContent).toContain(
      t('welcome.openDrive'),
    );
  });

  it('explains Import JSON as Table behind the "?" beside it', () => {
    const { ui, state, welcome } = setup();
    welcome.element.querySelector<HTMLButtonElement>('.welcome-open-row .welcome-help')!.click();
    expect(ui.showAbout).toHaveBeenCalledWith('jsonTable');
    expect(state.tabs).toHaveLength(0);
  });

  it('ends the line under the logotype with the Getting Started guide, a book named by its tooltip', () => {
    const { ui, state, welcome } = setup();
    const line = welcome.element.querySelector('.welcome-header p')!;
    const guide = line.querySelector<HTMLButtonElement>('button.welcome-guide')!;
    // Beside the last word only: a longer end would not fit a phone.
    expect([...line.lastElementChild!.childNodes]).toEqual([expect.any(Text), guide]);
    expect(guide.previousSibling!.textContent).toBe('device.');
    expect(guide.getAttribute('aria-label')).toBe(t('menu.help.gettingStarted'));
    expect(guide.dataset.tooltip).toBe(t('menu.help.gettingStarted'));
    guide.click();
    expect(ui.showAbout).toHaveBeenCalledWith('gettingStarted');
    expect(state.tabs).toHaveLength(0);
  });

  it('offers a sample of each kind New makes under Try a sample, and opens it', async () => {
    const { state, welcome } = setup();
    const group = welcome.element.querySelector<HTMLElement>('.welcome-samples-group')!;
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe(
      t('welcome.trySample'),
    );
    const buttons = [...group.querySelectorAll<HTMLButtonElement>('button.welcome-sample')];
    const textOf = (button: HTMLElement, part: string): string | null =>
      button.querySelector(part)!.textContent;
    expect(buttons.map((b) => [textOf(b, '.choice-name'), textOf(b, '.choice-note')])).toEqual([
      ['Sales', 'Spreadsheet'],
      ['Regulars', 'CSV'],
      ['Stock list', 'TSV'],
      ['Daily log', 'JSONL'],
      ['Meeting notes', 'Markdown'],
      ['Bookshelf', 'JSON'],
      ['Recipe', 'YAML'],
      ['Notice', 'Plain Text'],
    ]);
    const extensions = ['.rsf', '.csv', '.tsv', '.jsonl', '.md', '.json', '.yaml', '.txt'];
    for (const [i, button] of buttons.entries()) {
      button.click();
      await vi.waitFor(() => expect(state.tabs).toHaveLength(i + 1));
      expect(state.activeTab!.name).toMatch(new RegExp(`^Sample .*\\${extensions[i]}$`));
    }
    expect(welcome.element.hidden).toBe(true);
  });

  it('lists the newest recent files and opens one when clicked', async () => {
    const { commands, welcome } = setup();
    vi.spyOn(commands, 'isEnabled').mockImplementation((id) => id === 'file.openRecent');
    vi.spyOn(commands, 'recentFiles').mockResolvedValue(
      Array.from({ length: 7 }, (_, i) => ({
        id: `f${i}`,
        name: `file${i}.csv`,
        openedAt: i * 1000,
        where: 'device' as const,
      })),
    );
    const open = vi.spyOn(commands, 'openRecentFile').mockResolvedValue(undefined);
    welcome.refresh(true);
    await vi.waitFor(() =>
      expect(welcome.element.querySelector('.welcome-recent-section')!.hasAttribute('hidden')).toBe(false),
    );
    const names = [...welcome.element.querySelectorAll('.welcome-recent-file .choice-name')].map(
      (n) => n.textContent,
    );
    expect(names).toEqual(['file6.csv', 'file5.csv', 'file4.csv', 'file3.csv', 'file2.csv']);
    // Above the Open and New groups (design system D-67), and the screen no longer waits for them.
    const groups = welcome.element.querySelector('.welcome-groups')!;
    const recent = welcome.element.querySelector('.welcome-recent-section')!;
    expect(recent.compareDocumentPosition(groups)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await vi.waitFor(() => expect(welcome.element.classList.contains('welcome-waiting')).toBe(false));
    welcome.element.querySelector<HTMLButtonElement>('.welcome-recent-file')!.click();
    expect(open).toHaveBeenCalledWith('f6');
  });

  it('returns after the last clean tab is closed', async () => {
    const { state, commands, welcome } = setup();
    const tab = state.addTab('a.csv', doc('x,y\n'), null);
    expect(welcome.element.hidden).toBe(true);
    await commands.closeTab(tab);
    expect(state.tabs).toHaveLength(0);
    expect(welcome.element.hidden).toBe(false);
  });

  it('does not return while other tabs remain open', async () => {
    const { state, commands, welcome } = setup();
    const first = state.addTab('a.csv', doc('x\n'), null);
    state.addTab('b.csv', doc('y\n'), null);
    await commands.closeTab(first);
    expect(state.tabs).toHaveLength(1);
    expect(welcome.element.hidden).toBe(true);
  });

  it('closing the final dirty tab after Save completes the save first, then returns', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    const confirmUnsaved = vi.fn(async () => 'save' as const);
    const { state, commands, welcome } = setup({ confirmUnsaved });
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    state.editCell(tab, 0, 0, 'edited');
    expect(tab.doc.isDirty).toBe(true);
    await commands.closeTab(tab);
    expect(confirmUnsaved).toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalled(); // the save actually ran
    expect(state.tabs).toHaveLength(0);
    expect(welcome.element.hidden).toBe(false);
  });

  it('closing the final dirty tab after Discard returns without saving', async () => {
    const confirmUnsaved = vi.fn(async () => 'discard' as const);
    const { state, commands, welcome } = setup({ confirmUnsaved });
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    state.editCell(tab, 0, 0, 'edited');
    await commands.closeTab(tab);
    expect(state.tabs).toHaveLength(0);
    expect(welcome.element.hidden).toBe(false);
  });

  it('cancelling the close keeps the tab open and the welcome screen hidden', async () => {
    const confirmUnsaved = vi.fn(async () => 'cancel' as const);
    const { state, commands, welcome } = setup({ confirmUnsaved });
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    state.editCell(tab, 0, 0, 'edited');
    await commands.closeTab(tab);
    expect(state.tabs).toHaveLength(1);
    expect(tab.doc.getValue(0, 0)).toBe('edited');
    expect(welcome.element.hidden).toBe(true);
  });

  it('document-specific UI state is cleared when the last tab closes', async () => {
    const { state, commands } = setup();
    const statusBar = new StatusBar(
      state,
      () => undefined,
      () => undefined,
    );
    const formulaBar = new FormulaBar(state, commands, () => undefined);
    state.subscribe(() => {
      statusBar.render();
      formulaBar.refresh(true);
    });
    const tab = state.addTab('a.csv', doc('hello,world\n'), null);
    statusBar.render();
    formulaBar.refresh(true);
    // Document-specific info is present while the tab is open.
    expect(statusBar.element.textContent).toContain(t('status.delimiter.comma'));
    await commands.closeTab(tab);
    // No encoding/selection/dirty info remains; only the app version — both
    // the full ("Version v1.2.3") and short ("v1.2.3") variants are always
    // in the DOM, CSS picks one per breakpoint (#478).
    expect(statusBar.element.querySelector('.status-version-full')!.textContent).toBe(
      t('dialog.about.version', { version: APP_VERSION_DISPLAY }),
    );
    expect(statusBar.element.querySelector('.status-version-short')!.textContent).toBe(APP_VERSION_DISPLAY);
    const textarea = formulaBar.element.querySelector('textarea')!;
    expect(textarea.value).toBe('');
    expect(textarea.disabled).toBe(true);
  });
});
