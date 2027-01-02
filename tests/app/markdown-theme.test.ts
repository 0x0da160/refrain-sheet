// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { markdownThemeFileName } from '../../src/app/commands/markdown-themes';
import {
  addUserMarkdownTheme,
  deleteUserMarkdownTheme,
  findMarkdownTheme,
  getMarkdownLineSpacing,
  getMarkdownTableView,
  getMarkdownTextWidth,
  getMarkdownTheme,
  getMarkdownThemeId,
  getUserMarkdownThemes,
  listMarkdownThemes,
  MAX_USER_MARKDOWN_THEMES,
  setMarkdownLineSpacing,
  setMarkdownTableView,
  setMarkdownTextWidth,
  setMarkdownThemeId,
  updateUserMarkdownTheme,
} from '../../src/app/markdown-theme';
import { setLocale } from '../../src/app/i18n';
import {
  builtInMarkdownTheme,
  MARKDOWN_THEME_FILE_TYPE,
  MARKDOWN_THEME_RANGES,
  parseMarkdownThemeFile,
  serializeMarkdownTheme,
} from '../../src/core/markdown/theme';
import { stubUi } from '../support/stub-ui';

const CHOSEN = 'refrain-csv-html.markdownTheme';
const OWN = 'refrain-csv-html.markdownThemes';
const WIDTH = 'refrain-csv-html.markdownTextWidth';
const SPACING = 'refrain-csv-html.markdownLineSpacing';

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.textContent = '';
});

describe('the chosen Markdown theme', () => {
  it('is the standard theme until one is chosen, and the standard one is stored as no choice', () => {
    expect(getMarkdownThemeId()).toBe('standard');
    setMarkdownThemeId('docs');
    expect(localStorage.getItem(CHOSEN)).toBe('docs');
    setMarkdownThemeId('standard');
    expect(localStorage.getItem(CHOSEN)).toBeNull();
  });

  it('keeps the text width and how tables are shown apart from the theme, their usual ones as no choice', () => {
    expect([getMarkdownTextWidth(), getMarkdownTableView()]).toEqual(['standard', 'fit']);
    setMarkdownTextWidth('wide');
    setMarkdownTableView('scroll');
    setMarkdownThemeId('docs');
    expect([getMarkdownTextWidth(), getMarkdownTableView()]).toEqual(['wide', 'scroll']);
    setMarkdownTextWidth(52.5);
    expect(getMarkdownTextWidth()).toBe(52.5);
    setMarkdownThemeId('standard');
    setMarkdownTextWidth('standard');
    setMarkdownTableView('fit');
    expect(localStorage.length).toBe(0);
  });

  it('reads a stored width it cannot use as the standard one, and one out of range as the nearest', () => {
    localStorage.setItem(WIDTH, 'huge');
    expect(getMarkdownTextWidth()).toBe('standard');
    localStorage.setItem(WIDTH, '9999');
    expect(getMarkdownTextWidth()).toBe(MARKDOWN_THEME_RANGES.measure.max);
  });

  it('keeps the line spacing apart from the theme, and the standard one as no choice', () => {
    expect(getMarkdownLineSpacing()).toBe('standard');
    setMarkdownLineSpacing('wide');
    setMarkdownThemeId('docs');
    expect(getMarkdownLineSpacing()).toBe('wide');
    setMarkdownLineSpacing('standard');
    expect(localStorage.getItem(SPACING)).toBeNull();
    localStorage.setItem(SPACING, 'huge');
    expect(getMarkdownLineSpacing()).toBe('standard');
  });

  it('moves a theme of an earlier release to the theme that took its place', () => {
    for (const [old, now] of [
      ['reading', 'standard'],
      ['paper', 'book'],
      ['dark', 'standard'],
      ['contrast', 'contrast'],
      ['nonsense', 'standard'],
    ]) {
      localStorage.setItem(CHOSEN, old);
      expect(getMarkdownThemeId(), old).toBe(now);
    }
  });

  it('names the built-in themes in the interface language', () => {
    expect(listMarkdownThemes().map((theme) => theme.name)).toEqual([
      'Standard',
      'Compact',
      'Documentation',
      'Book',
      'High Contrast',
    ]);
    setLocale('ja');
    expect(getMarkdownTheme().name).toBe('標準');
  });
});

describe("the user's own themes", () => {
  it('are added, changed, renamed and deleted in this browser', () => {
    const theme = addUserMarkdownTheme('Mine', builtInMarkdownTheme('book'));
    expect(theme?.id).toMatch(/^user-[a-z0-9]+$/);
    const id = theme!.id;
    setMarkdownThemeId(id);
    expect(getMarkdownTheme()).toMatchObject({ id, name: 'Mine', builtIn: false, font: 'mincho' });

    updateUserMarkdownTheme(id, { ...builtInMarkdownTheme('book'), size: 140 }, 'Large mine');
    expect(findMarkdownTheme(id)).toMatchObject({ name: 'Large mine', size: 140 });

    deleteUserMarkdownTheme(id);
    expect(findMarkdownTheme(id)).toBeNull();
    expect(getMarkdownThemeId()).toBe('standard');
    expect(localStorage.getItem(OWN)).toBeNull();
  });

  it('never share a name: a copy or an import takes the next number', () => {
    addUserMarkdownTheme('Standard', builtInMarkdownTheme('standard'));
    addUserMarkdownTheme('Standard', builtInMarkdownTheme('standard'));
    addUserMarkdownTheme('  ', builtInMarkdownTheme('standard'));
    expect(getUserMarkdownThemes().map((theme) => theme.name)).toEqual([
      'Standard (2)',
      'Standard (3)',
      'Untitled theme',
    ]);
  });

  it(`stop at ${MAX_USER_MARKDOWN_THEMES}`, () => {
    for (let i = 0; i < MAX_USER_MARKDOWN_THEMES; i++) {
      expect(addUserMarkdownTheme(`T${i}`, builtInMarkdownTheme('compact'))).not.toBeNull();
    }
    expect(addUserMarkdownTheme('One more', builtInMarkdownTheme('compact'))).toBeNull();
  });

  it('survive damaged storage: bad entries are left out, bad settings fall back', () => {
    localStorage.setItem(
      OWN,
      JSON.stringify([
        { id: 'user-a1', name: 'Good', font: 'mono', size: 9999 },
        { id: 'not-a-user-id', name: 'Bad id' },
        { id: 'user-a1', name: 'Same id again' },
        'nonsense',
      ]),
    );
    const themes = getUserMarkdownThemes();
    expect(themes.map((theme) => theme.name)).toEqual(['Good']);
    expect(themes[0].font).toBe('mono');
    expect(themes[0].size).toBe(175);
    localStorage.setItem(OWN, '{not json');
    expect(getUserMarkdownThemes()).toEqual([]);
    localStorage.setItem(CHOSEN, 'user-gone');
    expect(getMarkdownThemeId()).toBe('standard');
  });
});

describe('theme files', () => {
  function setup(): { commands: Commands; ui: ReturnType<typeof stubUi> } {
    const state = new AppState();
    const ui = stubUi();
    return { commands: new Commands(state, ui, document), ui };
  }

  /** Answer the next file chooser with `files` (the fallback `<input type=file>`). */
  function pickNext(files: File[]): void {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementationOnce(function (this: HTMLInputElement) {
      Object.defineProperty(this, 'files', { value: files });
      this.dispatchEvent(new Event('change'));
    });
  }

  function interceptDownload(): { name: () => string; text: () => Promise<string> } {
    let blob: Blob | null = null;
    let name = '';
    URL.createObjectURL = vi.fn((b: Blob) => {
      blob = b;
      return 'blob:theme';
    }) as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    return { name: () => name, text: () => (blob as unknown as Blob).text() };
  }

  it('name a file after its theme, without characters a file system refuses', () => {
    expect(markdownThemeFileName({ name: 'My: theme/2' })).toBe('My_ theme_2.mdtheme.json');
    expect(markdownThemeFileName({ name: '...' })).toBe('markdown-theme.mdtheme.json');
  });

  it('export the chosen theme as a theme file', async () => {
    const { commands, ui } = setup();
    const own = addUserMarkdownTheme('Night reading', {
      ...builtInMarkdownTheme('book'),
      appearance: 'dark',
    });
    setMarkdownThemeId(own!.id);
    const download = interceptDownload();
    await commands.run('markdown.exportTheme');
    expect(download.name()).toBe('Night reading.mdtheme.json');
    const read = parseMarkdownThemeFile(await download.text());
    expect(read).toEqual({
      theme: { name: 'Night reading', ...builtInMarkdownTheme('book'), appearance: 'dark' },
    });
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('Night reading.mdtheme.json'), 'info');
  });

  it('import theme files as themes of the user’s own, choosing the last, and skip the rest with a warning', async () => {
    const { commands, ui } = setup();
    const theme = serializeMarkdownTheme({ name: 'Shared', ...builtInMarkdownTheme('docs'), size: 130 });
    pickNext([
      new File([theme], 'shared.mdtheme.json'),
      new File(['{"name":"x"}'], 'other.json'),
      new File([JSON.stringify({ type: MARKDOWN_THEME_FILE_TYPE })], 'unnamed.mdtheme.json'),
    ]);
    await commands.run('markdown.importTheme');
    expect(getUserMarkdownThemes().map((own) => own.name)).toEqual(['Shared', 'unnamed']);
    expect(getMarkdownTheme().name).toBe('unnamed');
    expect(findMarkdownTheme(getUserMarkdownThemes()[0].id)?.size).toBe(130);
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('other.json'), 'warn');
    expect(ui.notify).toHaveBeenCalledWith('Imported 2 themes and chose the last one.', 'info');
  });

  it('import nothing when the chooser is closed', async () => {
    const { commands, ui } = setup();
    pickNext([]);
    await commands.run('markdown.importTheme');
    expect(getUserMarkdownThemes()).toEqual([]);
    expect(ui.notify).not.toHaveBeenCalled();
  });
});
