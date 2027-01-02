// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * View > Markdown > Edit Display Themes…: a side panel that chooses and
 * changes the display theme, showing every change at once. A built-in theme
 * is never changed: the first change makes a copy of it among the user's own
 * themes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale } from '../../../src/app/i18n';
import {
  addUserMarkdownTheme,
  findMarkdownTheme,
  getMarkdownThemeId,
  getUserMarkdownThemes,
  setMarkdownThemeId,
} from '../../../src/app/markdown-theme';
import { builtInMarkdownTheme } from '../../../src/core/markdown/theme';
import {
  openMarkdownThemeEditor,
  type MarkdownThemeEditorHost,
} from '../../../src/ui/dialogs/markdown-theme-editor';
import { shimDialogElement } from '../../support/dialog-shim';

const locale = getLocale();
beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  shimDialogElement();
});
afterEach(() => {
  setLocale(locale);
  document.querySelectorAll('dialog, .side-panel').forEach((d) => d.remove());
});

function open() {
  const listeners: Array<() => void> = [];
  const host = {
    listeners,
    run: vi.fn<MarkdownThemeEditorHost['run']>(async () => undefined),
    show: vi.fn(),
    subscribe: vi.fn((listener: () => void) => {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    }),
  };
  openMarkdownThemeEditor(host satisfies MarkdownThemeEditorHost);
  return { host, panel: document.querySelector<HTMLElement>('.md-theme-editor')! };
}

const themeSelect = (panel: HTMLElement): HTMLSelectElement => panel.querySelector('select')!;
const fontSelect = (panel: HTMLElement): HTMLSelectElement =>
  panel.querySelectorAll('select')[1] as HTMLSelectElement;
const nameInput = (panel: HTMLElement): HTMLInputElement => panel.querySelector('input[type="text"]')!;
const button = (text: string): HTMLButtonElement =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === text)!;

function change(element: HTMLInputElement | HTMLSelectElement, value: string, event = 'change'): void {
  element.value = value;
  element.dispatchEvent(new Event(event, { bubbles: true }));
}

describe('Markdown theme editor', () => {
  it('lists the built-in themes and the user’s own, and shows the one chosen', () => {
    const own = addUserMarkdownTheme('Mine', builtInMarkdownTheme('docs'))!;
    setMarkdownThemeId(own.id);
    const { panel } = open();
    const groups = Array.from(themeSelect(panel).querySelectorAll('optgroup')).map((group) => [
      group.label,
      Array.from(group.querySelectorAll('option')).map((option) => option.textContent),
    ]);
    expect(groups).toEqual([
      ['Built-in themes', ['Standard', 'Compact', 'Documentation', 'Book', 'High Contrast']],
      ['Your themes', ['Mine']],
    ]);
    expect(themeSelect(panel).value).toBe(own.id);
    expect(nameInput(panel).value).toBe('Mine');
    expect(nameInput(panel).disabled).toBe(false);
  });

  it('shows a theme as soon as it is chosen', () => {
    const { host, panel } = open();
    change(themeSelect(panel), 'book');
    expect(getMarkdownThemeId()).toBe('book');
    expect(host.show).toHaveBeenLastCalledWith('book', expect.objectContaining({ font: 'mincho' }));
    expect(fontSelect(panel).value).toBe('mincho');
    expect(nameInput(panel).disabled).toBe(true);
    expect(button('Delete Theme…').disabled).toBe(true);
  });

  it('copies a built-in theme on its first change, and changes the copy after that', () => {
    const { host, panel } = open();
    change(fontSelect(panel), 'mincho');
    const [copy] = getUserMarkdownThemes();
    expect(copy).toMatchObject({ name: 'Standard copy', font: 'mincho' });
    expect(getMarkdownThemeId()).toBe(copy.id);
    expect(builtInMarkdownTheme('standard').font).toBe('gothic');
    expect(host.show).toHaveBeenLastCalledWith(copy.id, expect.objectContaining({ font: 'mincho' }));
    expect(panel.querySelector('.md-theme-status')?.textContent).toBe(
      'Made "Standard copy" from "Standard".',
    );

    const size = panel.querySelector<HTMLInputElement>('input[type="range"]')!;
    change(size, '130', 'input');
    expect(getUserMarkdownThemes()).toHaveLength(1);
    expect(findMarkdownTheme(copy.id)?.size).toBe(130);
    expect(panel.querySelector('output')?.textContent).toBe('130%');
  });

  it('fills the view when asked, and gives the line length back when not', () => {
    const { panel } = open();
    const boxes = panel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const full = boxes[boxes.length - 1];
    full.checked = true;
    full.dispatchEvent(new Event('change'));
    const id = getMarkdownThemeId();
    expect(findMarkdownTheme(id)?.measure).toBe(0);
    full.checked = false;
    full.dispatchEvent(new Event('change'));
    expect(findMarkdownTheme(id)?.measure).toBe(120);
  });

  it('renames, duplicates and deletes the user’s own themes', async () => {
    const own = addUserMarkdownTheme('Mine', builtInMarkdownTheme('compact'))!;
    setMarkdownThemeId(own.id);
    const { panel } = open();
    change(nameInput(panel), 'Meeting notes');
    expect(findMarkdownTheme(own.id)?.name).toBe('Meeting notes');
    expect(themeSelect(panel).selectedOptions[0].textContent).toBe('Meeting notes');

    button('Duplicate Theme').click();
    expect(getUserMarkdownThemes().map((theme) => theme.name)).toEqual([
      'Meeting notes',
      'Meeting notes copy',
    ]);
    expect(nameInput(panel).value).toBe('Meeting notes copy');

    button('Delete Theme…').click();
    const keep = Array.from(document.querySelectorAll<HTMLButtonElement>('dialog button')).find(
      (b) => b.textContent === 'Delete Theme',
    )!;
    keep.click();
    await vi.waitFor(() => expect(getUserMarkdownThemes()).toHaveLength(1));
    expect(getMarkdownThemeId()).toBe('standard');
    expect(themeSelect(panel).value).toBe('standard');
  });

  it('warns about colours that are hard to read, naming them', () => {
    const { panel } = open();
    const light = panel.querySelector<HTMLInputElement>(
      'input[type="radio"][value="light"]:not([name*="appearance"])',
    )!;
    light.checked = true;
    light.dispatchEvent(new Event('change'));
    const text = panel.querySelectorAll<HTMLButtonElement>('.md-theme-swatches .color-field')[1];
    text.value = '#CCCCCC';
    text.dispatchEvent(new Event('change', { bubbles: true }));
    const warnings = Array.from(panel.querySelectorAll('.md-theme-contrast li')).map((li) => li.textContent);
    expect(warnings[0]).toMatch(/^Text on Page: contrast 1\.\d:1, under the 4\.5:1 that reads easily\.$/);
    expect(getUserMarkdownThemes()[0].colors.light.text).toBe('#CCCCCC');
  });

  it('exports and imports through their commands, then shows the theme imported', async () => {
    const { host, panel } = open();
    button('Export Theme…').click();
    expect(host.run).toHaveBeenCalledWith('markdown.exportTheme');
    const imported = addUserMarkdownTheme('Imported', builtInMarkdownTheme('book'))!;
    host.run.mockImplementationOnce(async () => setMarkdownThemeId(imported.id));
    button('Import Themes…').click();
    await vi.waitFor(() => expect(themeSelect(panel).value).toBe(imported.id));
    expect(nameInput(panel).value).toBe('Imported');
  });

  it('follows a theme chosen from the menu while it is open', () => {
    const { host, panel } = open();
    setMarkdownThemeId('contrast');
    host.listeners.forEach((listener) => listener());
    expect(themeSelect(panel).value).toBe('contrast');
    expect(fontSelect(panel).value).toBe('ud-gothic');
  });
});
