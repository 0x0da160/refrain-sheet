// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { setMinimalEditionForTests } from '../../src/app/edition';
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

/** The names on the cards `selector` finds. */
const names = (welcome: WelcomeScreen, selector: string): Array<string | null> =>
  [...welcome.element.querySelectorAll(`${selector} .choice-name`)].map((node) => node.textContent);
const texts = (welcome: WelcomeScreen, selector: string): Array<string | null> =>
  [...welcome.element.querySelectorAll(selector)].map((node) => node.textContent);

beforeEach(() => {
  document.body.textContent = '';
});
afterEach(() => setMinimalEditionForTests(false));

describe('welcome screen (initial screen)', () => {
  it('is shown on first launch with localized entry points', () => {
    const { welcome } = setup();
    expect(welcome.element.hidden).toBe(false);
    expect(names(welcome, '.welcome-open.primary')).toEqual([t('welcome.open')]);
    expect(texts(welcome, '.welcome-new-kinds button')).toEqual(
      ['new', 'newCsv', 'newTsv', 'newJsonl', 'newMarkdown', 'newJson', 'newYaml', 'newText'].map((kind) =>
        t(`welcome.${kind}`),
      ),
    );
    expect(welcome.element.querySelector('.welcome-drop')!.textContent).toBe(t('welcome.drop'));
    // The offline/network-behavior description moved to Help ▸ About (#520).
    expect(welcome.element.querySelector('.welcome-note')).toBeNull();
  });

  it('the New Spreadsheet entry point creates a document and hides the screen', () => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-action')[0].click();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].doc.kind).toBe('rsf');
    expect(welcome.element.hidden).toBe(true);
  });

  it('the New CSV entry point creates a blank, editable CSV document and hides the screen (#396)', () => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-action')[1].click();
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

  it('starts with the jobs, each saying what it does', () => {
    const { commands, welcome } = setup();
    const jobs = [t('welcome.open'), t('menu.file.check'), t('menu.data.compareDiff')];
    // No Google Drive in this build.
    expect(names(welcome, '.welcome-jobs button')).toEqual(jobs);
    expect(texts(welcome, '.welcome-jobs .choice-note')).toEqual([
      t('welcome.open.note'),
      t('welcome.check.note'),
      t('welcome.compare.note'),
    ]);
    expect(texts(welcome, '.welcome-title')).toEqual([t('welcome.trySample'), t('welcome.newTitle')]);
    vi.spyOn(commands, 'driveAvailable').mockReturnValue(true);
    welcome.refresh(true);
    expect(names(welcome, '.welcome-jobs button')).toEqual([...jobs, t('welcome.openDrive')]);
  });

  it('opens a file and checks it before sending, from its own card', async () => {
    const { commands, welcome } = setup();
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-open')[1].click();
    expect(run).toHaveBeenCalledWith('file.openAndCheck');
  });

  it('has only what the edition without workbooks can do', () => {
    setMinimalEditionForTests(true);
    const { welcome } = setup();
    expect(names(welcome, '.welcome-jobs button')).toEqual([t('welcome.open')]);
    expect(texts(welcome, '.welcome-jobs .choice-note')).toEqual([t('welcome.open.noteMinimal')]);
    expect(names(welcome, '.welcome-sample')).toEqual([t('welcome.sampleRegulars')]);
    expect(texts(welcome, '.welcome-new-kinds button')).toEqual([t('welcome.newCsv'), t('welcome.newTsv')]);
  });

  it('has only the version and the Getting Started guide under the logotype', () => {
    const { ui, state, welcome } = setup();
    const header = welcome.element.querySelector('.welcome-header')!;
    expect(header.textContent).toBe(`${APP_VERSION_DISPLAY}${t('menu.help.gettingStarted')}`);
    const guide = header.querySelector<HTMLButtonElement>('button.welcome-guide')!;
    expect(guide.textContent).toBe(t('menu.help.gettingStarted'));
    expect(guide.querySelector('svg')).not.toBeNull();
    guide.click();
    expect(ui.showAbout).toHaveBeenCalledWith('gettingStarted');
    expect(state.tabs).toHaveLength(0);
  });

  it('offers samples while there are no recent files, and opens them', async () => {
    const { state, welcome } = setup();
    const group = welcome.element.querySelector<HTMLElement>('.welcome-samples')!;
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe(
      t('welcome.trySample'),
    );
    expect(names(welcome, '.welcome-sample')).toEqual(['Sales', 'Regulars', 'Meeting notes']);
    expect(texts(welcome, '.welcome-sample .choice-note')).toEqual(['Spreadsheet', 'CSV', 'Markdown']);
    const extensions = ['.rsf', '.csv', '.md'];
    for (const [i, button] of group.querySelectorAll<HTMLButtonElement>('button').entries()) {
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
    expect(names(welcome, '.welcome-recent-file')).toEqual([6, 5, 4, 3, 2].map((i) => `file${i}.csv`));
    // Instead of the samples, above New (design system D-67), and the screen no longer waits for them.
    expect(welcome.element.querySelector<HTMLElement>('.welcome-samples')!.hidden).toBe(true);
    const recent = welcome.element.querySelector('.welcome-recent-section')!;
    expect(recent.compareDocumentPosition(welcome.element.querySelector('.welcome-new')!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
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
    // No encoding/selection/dirty info remains.
    expect(statusBar.element.textContent).toBe('');
    const textarea = formulaBar.element.querySelector('textarea')!;
    expect(textarea.value).toBe('');
    expect(textarea.disabled).toBe(true);
  });
});
