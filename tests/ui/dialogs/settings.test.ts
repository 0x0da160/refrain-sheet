// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * File > Settings… in categories with a search (General, Display, Editing,
 * Files), and the display settings at three levels, this browser, this file
 * and this sheet, each picker saying which value is used now and where it
 * comes from.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatShortDateTime, setLocale, t } from '../../../src/app/i18n';
import {
  listRecentFiles,
  MemoryRecentFilesStore,
  recordRecentFile,
  setRecentFilesStore,
} from '../../../src/app/recent-files';
import type { LocalSettings } from '../../../src/app/settings';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

function settings(overrides: Partial<LocalSettings> = {}): LocalSettings {
  return {
    locale: 'en',
    theme: 'system',
    colors: 'paper',
    keepRecentFiles: true,
    editHints: true,
    autoFitOnOpen: true,
    maxFileSize: 64 * 1024 * 1024,
    shiftPaste: 'values',
    showToolbar: true,
    autoGrowCells: true,
    askBeforeDroppingVersions: true,
    browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
    fileDisplay: null,
    ...overrides,
  };
}

const unspecified = { zoom: undefined, wrap: undefined, font: undefined, look: {} };

function dialog(): HTMLDialogElement {
  return document.querySelector('dialog')!;
}

function tabs(): HTMLElement[] {
  return [...dialog().querySelectorAll<HTMLElement>('[role="tab"]')];
}

/** The settings left in view: shown pages, items not filtered out. */
function shownItems(): HTMLElement[] {
  return [...dialog().querySelectorAll<HTMLElement>('.settings-page:not([hidden]) .settings-item')].filter(
    (item) => !item.classList.contains('settings-filtered-out') && !item.closest('[hidden]'),
  );
}

function typeSearch(text: string): void {
  const search = dialog().querySelector<HTMLInputElement>('#settings-search')!;
  search.value = text;
  search.dispatchEvent(new Event('input'));
}

function save(): void {
  dialog()
    .querySelector<HTMLInputElement>('#settings-maxsize')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

beforeEach(() => {
  setLocale('en');
  shimDialogElement();
});

afterEach(() => {
  document.querySelectorAll('dialog').forEach((d) => d.remove());
});

describe('Settings in categories', () => {
  it('lists General, Display, Editing and Files as tabs, General first and shown alone', () => {
    void new Dialogs().chooseSettings(settings());
    expect(tabs().map((tab) => tab.textContent)).toEqual([
      t('dialog.settings.cat.general'),
      t('dialog.settings.cat.display'),
      t('dialog.settings.cat.editing'),
      t('dialog.settings.cat.files'),
    ]);
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
    const pages = [...dialog().querySelectorAll<HTMLElement>('[role="tabpanel"]')];
    expect(pages.map((page) => page.hidden)).toEqual([false, true, true, true]);
    expect(dialog().querySelector('#settings-language')!.closest('[role="tabpanel"]')).toBe(pages[0]);
    expect(dialog().querySelector('#settings-maxsize')!.closest('[role="tabpanel"]')).toBe(pages[3]);
  });

  it('lists the recent files, and takes one off after asking (D-121)', async () => {
    setRecentFilesStore(new MemoryRecentFilesStore());
    await recordRecentFile(null, 'old.csv', 1);
    await recordRecentFile(null, 'new.rsf', 2);
    void new Dialogs().chooseSettings(settings());
    const list = () =>
      [...dialog().querySelectorAll('.recent-files-setting .file-list-item')].map((row) => row.textContent);
    await vi.waitFor(() => expect(list()).toHaveLength(2));
    expect(list()[0]).toContain('new.rsf');
    expect(list()[0]).toContain(t('recentFiles.usedAt', { when: formatShortDateTime(2) }));

    const answer = async (confirm: boolean): Promise<void> => {
      dialog().querySelector<HTMLButtonElement>('[aria-label*="new.rsf"]')!.click();
      const question = [...document.querySelectorAll('dialog')].pop()!;
      expect(question.textContent).toContain(t('dialog.forgetRecent.title', { name: 'new.rsf' }));
      const wanted = t(confirm ? 'dialog.forgetRecent.ok' : 'dialog.recentFiles.cancel');
      [...question.querySelectorAll('button')].find((button) => button.textContent === wanted)!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await answer(false);
    expect(list()).toHaveLength(2);
    await answer(true);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    expect((await listRecentFiles()).map(({ name }) => name)).toEqual(['old.csv']);
  });

  it('moves between categories by click and by arrow keys', () => {
    void new Dialogs().chooseSettings(settings());
    tabs()[2].click();
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
    expect(shownItems().some((item) => item.querySelector('#settings-shift-paste'))).toBe(true);
    tabs()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(tabs()[3].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[3]);
    tabs()[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
  });

  it('finds a setting in any category by its words, and says when none matches', () => {
    void new Dialogs().chooseSettings(settings());
    typeSearch('ctrl');
    const shown = shownItems();
    expect(shown).toHaveLength(1);
    expect(shown[0].querySelector('#settings-shift-paste')).not.toBeNull();
    // A choice's text and the category's name are searched too.
    typeSearch('dark');
    expect(shownItems().map((item) => item.querySelector('select')?.id)).toEqual([
      'settings-theme',
      'settings-browser-bandLevel',
    ]);
    typeSearch('files size');
    expect(shownItems()).toHaveLength(1);
    typeSearch('nothing like this');
    expect(shownItems()).toHaveLength(0);
    expect(dialog().querySelector('.settings-no-results')!.textContent).toBe(
      t('dialog.settings.noResults', { query: 'nothing like this' }),
    );
    // Esc clears the search first, and the category shows again.
    dialog()
      .querySelector('#settings-search')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(dialog().querySelector<HTMLInputElement>('#settings-search')!.value).toBe('');
    expect(dialog().open).toBe(true);
    expect(shownItems().some((item) => item.querySelector('#settings-language'))).toBe(true);
  });

  it('turns the question before a save that deletes old versions on again, in Files', async () => {
    const result = new Dialogs().chooseSettings(settings({ askBeforeDroppingVersions: false }));
    const box = dialog().querySelector<HTMLInputElement>('#settings-ask-versions')!;
    expect(box.checked).toBe(false);
    expect(box.closest('[role="tabpanel"]')!.id).toBe('settings-page-files');
    typeSearch('version history');
    expect(shownItems()).toEqual([box.closest('.settings-item')]);
    box.click();
    save();
    expect((await result)?.askBeforeDroppingVersions).toBe(true);
  });
});

describe('Settings, Display: this browser, this file, this sheet', () => {
  it('opens on the sheet level and says when a more specific level overrides a picker', async () => {
    const result = new Dialogs().chooseSettings(
      settings({
        browserDisplay: { ...unspecified, zoom: 125 },
        fileDisplay: { ...unspecified, look: { gridlines: false } },
        sheetDisplay: { ...unspecified, zoom: 150 },
      }),
    );
    tabs()[1].click();
    const radios = [...dialog().querySelectorAll<HTMLInputElement>('input[name="settings-level"]')];
    expect(radios.map((radio) => [radio.value, radio.checked])).toEqual([
      ['browser', false],
      ['file', false],
      ['sheet', true],
    ]);
    expect(dialog().querySelector<HTMLElement>('#settings-sheet-zoom')!.closest('[hidden]')).toBeNull();
    expect(dialog().querySelector<HTMLElement>('#settings-browser-zoom')!.closest('[hidden]')).not.toBeNull();
    const usedNow = (id: string): string =>
      dialog().querySelector<HTMLSelectElement>(`#${id}`)!.nextElementSibling!.textContent ?? '';
    expect(usedNow('settings-browser-zoom')).toBe(
      t('dialog.settings.usedNow', { value: '150%', level: t('dialog.settings.from.sheet') }),
    );
    expect(usedNow('settings-browser-gridlines')).toBe(
      t('dialog.settings.usedNow', {
        value: t('dialog.settings.hide'),
        level: t('dialog.settings.from.file'),
      }),
    );
    // Nothing more specific overrides the sheet's own picker: no line under it.
    expect(usedNow('settings-sheet-gridlines')).toBe('');
    // "Not specified" at the sheet names the file's value; it follows a change there.
    const sheetGrid = dialog().querySelector<HTMLSelectElement>('#settings-sheet-gridlines')!;
    expect(sheetGrid.options[0].textContent).toBe(
      t('dialog.settings.unsetFile', { value: t('dialog.settings.hide') }),
    );
    const sheetZoom = dialog().querySelector<HTMLSelectElement>('#settings-sheet-zoom')!;
    sheetZoom.value = '';
    sheetZoom.dispatchEvent(new Event('change'));
    expect(usedNow('settings-browser-zoom')).toBe('');
    radios[0].checked = true;
    radios[0].dispatchEvent(new Event('change'));
    expect(dialog().querySelector<HTMLElement>('#settings-browser-zoom')!.closest('[hidden]')).toBeNull();
    save();
    expect(await result).toMatchObject({
      browserDisplay: { zoom: 125 },
      fileDisplay: { look: { gridlines: false } },
      sheetDisplay: { zoom: undefined },
    });
  });

  it.each(['xlsx', 'text'] as const)('says what an %s file does not store', (lostIn) => {
    const levels = { fileDisplay: unspecified, sheetDisplay: unspecified };
    const text = (level: string): string =>
      dialog().querySelector(`#settings-${level}-zoom`)!.closest('.settings-level-block')!.textContent!;
    const lost = t(`dialog.settings.levelLost.${lostIn}`).replaceAll('**', '');
    void new Dialogs().chooseSettings(settings(levels), lostIn);
    expect(text('browser')).not.toContain(lost);
    expect(text('file')).toContain(lost);
    expect(text('sheet')).toContain(lost);
    expect(text('file')).not.toContain(t('dialog.settings.fileLevelNote'));
    dialog().remove();
    void new Dialogs().chooseSettings(settings(levels), null);
    expect(text('file')).toContain(t('dialog.settings.fileLevelNote'));
    expect(dialog().querySelector('.callout')).toBeNull();
  });

  it('offers only this browser without an RSF file, and says where the others are', async () => {
    const result = new Dialogs().chooseSettings(settings());
    const radios = [...dialog().querySelectorAll<HTMLInputElement>('input[name="settings-level"]')];
    expect(radios.map((radio) => radio.value)).toEqual(['browser']);
    expect(dialog().textContent).toContain(t('dialog.settings.levelsNeedRsf'));
    save();
    expect(await result).toMatchObject({ fileDisplay: null, sheetDisplay: null });
  });
});
