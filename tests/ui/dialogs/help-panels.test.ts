// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Help, Keyboard Shortcuts, Formula Help, Terms and How It Works and File Version History open as
 * side panels beside the sheet (design system D-46): each only once at a time, Version History
 * answering through its Apply Settings and Restore buttons.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, LOCALES, setLocale, t } from '../../../src/app/i18n';
import { parseJsonWorkbook } from '../../../src/core/interchange/json-import';
import { RsfHistorySnapshot } from '../../../src/core/rsf/history';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';
import { panelFile } from '../../support/panel-file';

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  document.querySelectorAll('dialog, .side-panel').forEach((d) => d.remove());
});

const panels = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.side-panel'));
const titleOf = (panel: HTMLElement): string | null =>
  panel.querySelector('.side-panel-title-label')?.textContent ?? null;

describe('Help panels', () => {
  it('open beside the sheet rather than over it, each only once', async () => {
    const dialogs = new Dialogs();
    void dialogs.showAbout('shortcuts');
    void dialogs.showFormulaHelp();
    expect(document.querySelector('dialog')).toBeNull();
    expect(panels().map(titleOf)).toEqual([t('dialog.shortcuts.title'), t('dialog.formulaHelp.title')]);

    // Asking again expands the open one; no second copy appears.
    await dialogs.showAbout('shortcuts');
    expect(panels()).toHaveLength(2);
    expect(panels()[0].classList.contains('collapsed')).toBe(false);
  });

  it('filters formula help by the search box', () => {
    void new Dialogs().showFormulaHelp();
    const search = document.querySelector<HTMLInputElement>('.formula-help input[type="search"]')!;
    const shownFunctions = (): number =>
      Array.from(document.querySelectorAll<HTMLElement>('.help-fn')).filter((row) => !row.hidden).length;
    const all = shownFunctions();
    expect(all).toBeGreaterThan(10);
    search.value = 'xlookup';
    search.dispatchEvent(new Event('input'));
    expect(shownFunctions()).toBeGreaterThanOrEqual(1);
    expect(shownFunctions()).toBeLessThan(all);
    search.value = 'zzzz-nothing';
    search.dispatchEvent(new Event('input'));
    expect(shownFunctions()).toBe(0);
    expect(document.querySelector<HTMLElement>('.formula-help .empty-state')?.hidden).toBe(false);
  });
});

describe('Keyboard Shortcuts: search', () => {
  const shortcutsPanel = (): HTMLElement => {
    void new Dialogs().showAbout('shortcuts');
    return panels()[0];
  };
  const visibleRows = (panel: HTMLElement): string[] =>
    Array.from(panel.querySelectorAll<HTMLTableRowElement>('.shortcut-table tr'))
      .filter((row) => !row.hidden && !row.closest<HTMLElement>('[hidden]'))
      .map((row) => row.cells[1].textContent ?? '');
  const search = (panel: HTMLElement, text: string): void => {
    const field = panel.querySelector<HTMLInputElement>('input[type="search"]')!;
    field.value = text;
    field.dispatchEvent(new Event('input'));
  };

  it('keeps the rows whose description or keys hold what is typed, and their groups', () => {
    const panel = shortcutsPanel();
    const all = visibleRows(panel).length;
    search(panel, 'checklist');
    expect(visibleRows(panel)).toEqual([t('shortcut.markdownTask')]);
    search(panel, 'ctrl+shift+s');
    expect(visibleRows(panel)).toEqual([t('shortcut.saveOptions')]);
    search(panel, 'no such shortcut');
    expect(visibleRows(panel)).toEqual([]);
    const note = Array.from(panel.querySelectorAll<HTMLElement>('.empty-state')).find(
      (n) => n.textContent === t('dialog.shortcuts.noResults'),
    )!;
    expect(note.hidden).toBe(false);
    search(panel, '');
    expect(visibleRows(panel)).toHaveLength(all);
  });

  it('shows each row’s keys as key caps, and lists the Markdown keys', () => {
    const panel = shortcutsPanel();
    expect(panel.querySelector('.shortcut-table kbd')?.textContent).toBe('Ctrl+O');
    const redo = Array.from(panel.querySelectorAll<HTMLTableRowElement>('.shortcut-table tr')).find(
      (row) => row.cells[1].textContent === t('shortcut.redo'),
    )!;
    // One <kbd> per alternative, each holding one cap per key.
    expect(Array.from(redo.cells[0].querySelectorAll(':scope > kbd')).map((k) => k.textContent)).toEqual([
      'Ctrl+Y',
      'Ctrl+Shift+Z',
    ]);
    expect(Array.from(redo.cells[0].querySelectorAll('kbd.fmt-key')).map((k) => k.textContent)).toEqual([
      'Ctrl',
      'Y',
      'Ctrl',
      'Shift',
      'Z',
    ]);
    expect(redo.cells[0].textContent).toBe('Ctrl+Y / Ctrl+Shift+Z');
    expect(Array.from(panel.querySelectorAll('.form-section-title')).map((h) => h.textContent)).toContain(
      t('shortcut.group.markdown'),
    );
  });
});

describe('Getting Started panel', () => {
  const guide = (): HTMLElement => {
    void new Dialogs().showAbout('gettingStarted');
    return panels()[0];
  };

  const button = (panel: HTMLElement, label: string): HTMLButtonElement =>
    Array.from(panel.querySelectorAll('button')).find((b) => b.textContent === label)!;

  it('opens beside the sheet with what a person comes to do, each with a button that begins it', () => {
    const panel = guide();
    expect(document.querySelector('dialog')).toBeNull();
    expect(titleOf(panel)).toBe(t('dialog.gettingStarted.title'));
    const goals = Array.from(panel.querySelectorAll('.getting-started-goal'));
    expect(goals.map((goal) => goal.querySelector('h3')?.textContent)).toEqual(
      ['csv', 'calc', 'compare', 'clean', 'write'].map((id) => t(`dialog.gettingStarted.${id}.title`)),
    );
    expect(goals.every((goal) => goal.querySelectorAll('p').length === 1)).toBe(true);
    expect(goals.every((goal) => goal.querySelector('button.button') !== null)).toBe(true);
  });

  it('runs the command of a button and stays beside the sheet for what comes next', () => {
    const dialogs = new Dialogs();
    dialogs.run = vi.fn();
    void dialogs.showAbout('gettingStarted');
    button(panels()[0], t('menu.data.compareDiff')).click();
    expect(dialogs.run).toHaveBeenCalledExactlyOnceWith('data.compareDiff');
    expect(panels()).toHaveLength(1);
  });

  it('on a phone, where it covers the sheet, closes before the command opens something', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query }));
    try {
      const dialogs = new Dialogs();
      const open = vi.fn(() => panels().length);
      dialogs.run = open;
      void dialogs.showAbout('gettingStarted');
      button(panels()[0], t('welcome.open')).click();
      expect(open).toHaveBeenCalledExactlyOnceWith('file.open');
      expect(open).toHaveReturnedWith(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('answers what people get stuck on, folded, by what they see', () => {
    const titles = (panel: HTMLElement): Array<string | null> =>
      Array.from(panel.querySelectorAll('summary'), (summary) => summary.textContent);
    const trouble = (ids: string[]): string[] => ids.map((id) => t(`dialog.gettingStarted.${id}.title`));
    const panel = guide();
    // This browser downloads a file it saves, so the file that was opened stays as it was.
    expect(titles(panel)).toEqual(trouble(['protected', 'garbled', 'download', 'unsort', 'find']));
    expect(Array.from(panel.querySelectorAll('details')).some((details) => details.open)).toBe(false);
    panel.remove();

    vi.stubGlobal('showOpenFilePicker', () => Promise.resolve([]));
    try {
      expect(titles(guide())).toEqual(trouble(['protected', 'garbled', 'unsort', 'find']));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('names the keys for this platform and leaves no placeholder unfilled', () => {
    const text = guide().textContent ?? '';
    expect(text).toContain('Ctrl+Z');
    expect(text).toContain('Alt+/');
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it('on a phone, names the buttons of the bottom bar instead of keys a phone does not have', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('43.75em'), media: query }));
    try {
      const panel = guide();
      const text = panel.textContent ?? '';
      expect(text).toContain(t('actionBar.undo'));
      expect(text).toContain(t('actionBar.all'));
      expect(text).not.toMatch(/Ctrl\+|Alt\+|\{\w+\}/);
      expect(panel.querySelector('.fmt-keys')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens only once at a time', async () => {
    const dialogs = new Dialogs();
    void dialogs.showAbout('gettingStarted');
    await dialogs.showAbout('gettingStarted');
    expect(panels()).toHaveLength(1);
  });
});

describe('Formula Help: formula cells in the sheet', () => {
  it('explains the green text and the corner marks second, before the functions', () => {
    void new Dialogs().showFormulaHelp();
    const headings = Array.from(document.querySelectorAll('.formula-help .help-section')).map(
      (section) => section.querySelector('h3, legend, .form-section-title')?.textContent ?? '',
    );
    const marks = headings.indexOf(t('dialog.formulaHelp.section.marks'));
    expect(marks).toBe(1);
    expect(marks).toBeLessThan(headings.indexOf(t('dialog.formulaHelp.section.functions')));
    const shown = Array.from(document.querySelectorAll('.formula-help p'), (p) => p.textContent);
    expect(shown).toEqual(expect.arrayContaining(t('dialog.formulaHelp.marksBody').split('\n')));
  });

  it('shows each line of a topic as its own paragraph, the point first', () => {
    void new Dialogs().showFormulaHelp();
    const lines = t('dialog.formulaHelp.referencesBody').split('\n');
    expect(lines.length).toBeGreaterThan(1);
    const section = Array.from(document.querySelectorAll<HTMLElement>('.formula-help .help-section')).find(
      (sec) => sec.textContent?.includes(lines[0]),
    )!;
    expect(Array.from(section.querySelectorAll('p:not(.help-examples)'), (p) => p.textContent)).toEqual(
      lines,
    );
  });
});

describe('Terms and How It Works panel', () => {
  const TOPICS = ['files', 'encoding', 'saved', 'settings', 'protect', 'versions'];

  it('opens beside the sheet with its topics in order, each line its own paragraph', () => {
    void new Dialogs().showAbout('terms');
    expect(document.querySelector('dialog')).toBeNull();
    const panel = panels()[0];
    expect(titleOf(panel)).toBe(t('dialog.terms.title'));
    const paragraphs = Array.from(panel.querySelectorAll('p'), (p) => p.textContent ?? '');
    const expected = TOPICS.flatMap((topic) => t(`dialog.terms.${topic}.body`).split('\n'));
    expect(paragraphs).toEqual(expected);
    expect(paragraphs.every((text) => !text.includes('\n'))).toBe(true);
    for (const topic of TOPICS) {
      expect(panel.textContent).toContain(t(`dialog.terms.${topic}.title`));
    }
  });

  it('opens only once at a time', async () => {
    const dialogs = new Dialogs();
    void dialogs.showAbout('terms');
    await dialogs.showAbout('terms');
    expect(panels()).toHaveLength(1);
  });
});

describe('JSON That Opens as a Table panel', () => {
  beforeAll(shimDialogElement);

  const read = (json: string) => parseJsonWorkbook(new TextEncoder().encode(json));
  const openPanel = (): HTMLElement => {
    void new Dialogs().showAbout('jsonTable');
    return panels()[0];
  };

  it.each(LOCALES)('shows a sample the import reads, and the very table it makes (%s)', (lang) => {
    setLocale(lang);
    const panel = openPanel();
    expect(titleOf(panel)).toBe(t('dialog.jsonTable.title'));
    const sample = panel.querySelector('.fmt-code-block')!.textContent!;
    const result = read(sample);
    if (!result.ok) throw new Error(result.error);
    const cells = Array.from(panel.querySelectorAll('.data-table tbody tr'), (row) =>
      Array.from(row.querySelectorAll('td'), (cell) => cell.textContent),
    );
    expect(cells).toEqual(result.rows);
    expect(cells.flat()).toContain('');
    const columns = Array.from(panel.querySelectorAll('.data-table thead th'), (th) => th.textContent);
    expect(columns).toEqual(['A', 'B', 'C']);
  });

  it.each(LOCALES)('lists as refused only JSON the import does refuse (%s)', (lang) => {
    setLocale(lang);
    const samples = Array.from(openPanel().querySelectorAll('.help-refused .fmt-code-block'), (block) =>
      read(block.textContent!),
    );
    expect(samples.map((result) => (result.ok ? 'read' : result.error))).toEqual([
      'not-an-array',
      'not-flat-object',
      'not-flat-object',
      'invalid-json',
    ]);
  });

  it('opens from the message about a file the import refused, and not when that is only closed', async () => {
    const dialogs = new Dialogs();
    const footer = (): HTMLButtonElement[] => [
      ...document.querySelectorAll<HTMLButtonElement>('dialog .dialog-buttons button'),
    ];
    const closed = dialogs.showMessage('title', 'message', 'jsonTable');
    expect(footer().map((b) => b.textContent)).toEqual([t('dialog.viewHelp'), t('dialog.ok')]);
    footer()[1].click();
    await closed;
    expect(panels()).toHaveLength(0);

    const helped = dialogs.showMessage('title', 'message', 'jsonTable');
    footer()[0].click();
    await helped;
    expect(document.querySelector('dialog')).toBeNull();
    expect(panels().map(titleOf)).toEqual([t('dialog.jsonTable.title')]);
  });
});

describe('File Version History panel', () => {
  const snapshot = new RsfHistorySnapshot(Date.UTC(2026, 0, 1), {});
  /** The buttons called `key` in the open panel, newest version first. */
  const buttons = (key: string): HTMLButtonElement[] =>
    [...panels()[0].querySelectorAll('button')].filter((b) => b.textContent === t(key));
  const restoreButtons = (): HTMLButtonElement[] => buttons('dialog.versionHistory.restore');

  it('answers with the settings on Apply Settings and closes', async () => {
    const result = new Dialogs().chooseVersionHistory(false, undefined, [snapshot], panelFile());
    const panel = panels()[0];
    const checkbox = panel.querySelector<HTMLInputElement>('.form-check input[type="checkbox"]')!;
    checkbox.checked = true;
    panel.querySelector<HTMLInputElement>('input[value="unlimited"]')!.checked = true;
    const save = Array.from(panel.querySelectorAll<HTMLButtonElement>('.dialog-buttons button')).find(
      (b) => b.textContent === t('dialog.versionHistory.ok'),
    )!;
    save.click();
    await expect(result).resolves.toEqual({ kind: 'save', enabled: true, maxOverride: null });
    expect(panels()).toHaveLength(0);
  });

  it('answers a version’s Restore with its index, and × with nothing', async () => {
    const dialogs = new Dialogs();
    const history = [snapshot, new RsfHistorySnapshot(2, {})];
    const restored = dialogs.chooseVersionHistory(true, undefined, history, panelFile());
    // Newest first: the first Restore is the second (index 1) version.
    restoreButtons()[0].click();
    await expect(restored).resolves.toEqual({ kind: 'restore', index: 1 });

    const closed = dialogs.chooseVersionHistory(true, undefined, [], panelFile());
    panels()[0].querySelector<HTMLButtonElement>('.side-panel-close-btn')!.click();
    await expect(closed).resolves.toBeNull();
  });

  it('follows the protection of the file: its versions can be previewed, but not restored', () => {
    const file = panelFile({ isProtected: true });
    const history = [snapshot, new RsfHistorySnapshot(2, {})];
    void new Dialogs().chooseVersionHistory(true, undefined, history, file);
    const reason = [...panels()[0].querySelectorAll<HTMLElement>('.callout')].find(
      (box) => box.textContent === t('dialog.versionHistory.protected'),
    )!;
    const unprotect = buttons('menu.file.unprotectBook')[0];
    for (const isOn of [true, false, true]) {
      file.change({ isProtected: isOn });
      expect(restoreButtons().map((b) => b.disabled)).toEqual([isOn, isOn]);
      expect(buttons('dialog.versionHistory.preview').map((b) => b.disabled)).toEqual([false, false]);
      expect(reason.hidden).toBe(!isOn);
      expect(unprotect.closest('[hidden]') === null).toBe(isOn);
    }
  });

  it('turns the protection off where it says why, and hands the keyboard to the versions', async () => {
    const file = panelFile({ isProtected: true });
    const restored = new Dialogs().chooseVersionHistory(true, undefined, [snapshot], file);
    const unprotect = buttons('menu.file.unprotectBook')[0];
    unprotect.focus();
    unprotect.click();
    expect(file.isProtected()).toBe(false);
    expect(document.activeElement).toBe(panels()[0].querySelector('.entry-list'));
    restoreButtons()[0].click();
    await expect(restored).resolves.toEqual({ kind: 'restore', index: 0 });
  });

  it('says nothing about the protection when there is no version to restore', () => {
    void new Dialogs().chooseVersionHistory(true, undefined, [], panelFile({ isProtected: true }));
    expect(panels()[0].textContent).toContain(t('dialog.versionHistory.countNone'));
    expect(panels()[0].textContent).not.toContain(t('dialog.versionHistory.protected'));
    expect(buttons('menu.file.unprotectBook')).toEqual([]);
  });

  it('only previews while another file is shown, and says whose history it is', async () => {
    const file = panelFile({}, '売上.rsf');
    const answer = new Dialogs().chooseVersionHistory(true, undefined, [snapshot], file);
    const whose = t('dialog.versionHistory.otherFile', { name: '売上.rsf' });
    const saysWhose = (): boolean =>
      [...panels()[0].querySelectorAll('.callout')].some(
        (box) => box.textContent === whose && !box.closest('[hidden]'),
      );
    const canUse = (key: string): boolean => !buttons(key)[0].disabled;
    for (const isShown of [true, false, true]) {
      file.change({ isShown });
      expect(saysWhose()).toBe(!isShown);
      expect(canUse('dialog.versionHistory.restore')).toBe(isShown);
      expect(canUse('dialog.versionHistory.ok')).toBe(isShown);
      expect(canUse('dialog.versionHistory.preview')).toBe(true);
    }
    buttons('dialog.versionHistory.ok')[0].click();
    await expect(answer).resolves.toMatchObject({ kind: 'save' });
  });

  it('gives way to the history of the file that is shown now', async () => {
    const dialogs = new Dialogs();
    const file = panelFile();
    const first = dialogs.chooseVersionHistory(true, undefined, [snapshot], file);
    file.change({ isShown: false });
    const second = dialogs.chooseVersionHistory(true, undefined, [], panelFile());
    await expect(first).resolves.toBeNull();
    expect(panels()).toHaveLength(1);
    expect(panels()[0].textContent).toContain(t('dialog.versionHistory.countNone'));

    // Asked for again, the open one is the answer.
    await expect(dialogs.chooseVersionHistory(true, undefined, [], panelFile())).resolves.toBeNull();
    expect(panels()).toHaveLength(1);
    buttons('dialog.versionHistory.ok')[0].click();
    await expect(second).resolves.toMatchObject({ kind: 'save' });
  });

  it('closes with its file, and leaves the keyboard where it is', async () => {
    const grid = document.createElement('button');
    const tabBar = document.createElement('button');
    document.body.append(grid, tabBar);
    grid.focus();
    const file = panelFile();
    const answer = new Dialogs().chooseVersionHistory(true, undefined, [snapshot], file);
    tabBar.focus();
    file.change({ isGone: true });
    await expect(answer).resolves.toBeNull();
    expect(panels()).toHaveLength(0);
    expect(document.activeElement).toBe(tabBar);
    grid.remove();
    tabBar.remove();
  });
});
