// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The app's language is chosen in File > Settings, with the theme and the
 * colors (design system D-54): it is set once, not switched while working,
 * so it does not take a place in the menus. Each language is named in its
 * own language, so someone who cannot read the current one still finds
 * theirs. Runtime switching, persistence and the English fallback are
 * covered by i18n.test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { LocalSettings } from '../../../src/app/settings';
import { AppState } from '../../../src/app/state';
import { Dialogs } from '../../../src/ui/dialogs';
import { defaultMenus, type MenuItemDef } from '../../../src/ui/menu-bar/menus';
import { stubMenuChecks } from '../../support/stub-menu-checks';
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

/** A UI port with only the two calls File > Settings makes. */
function settingsUi(chooseSettings: UiPort['chooseSettings'], notify: UiPort['notify']): UiPort {
  const known: Partial<UiPort> = { chooseSettings, notify };
  return new Proxy(known, {
    get: (target, key: string) => target[key as keyof UiPort] ?? vi.fn(async () => null),
  }) as UiPort;
}

/** Every label key in the menus, however deeply nested. */
function labelKeys(list: ReadonlyArray<MenuItemDef | 'separator'>): string[] {
  return list.flatMap((i) => {
    if (i === 'separator') return [];
    const key = typeof i.labelKey === 'function' ? i.labelKey() : i.labelKey;
    return [key, ...(i.submenu ? labelKeys(i.submenu) : [])];
  });
}

describe('choosing the language in File > Settings', () => {
  const before = getLocale();

  beforeEach(() => {
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => {
    setLocale(before);
    document.querySelectorAll('dialog').forEach((d) => d.remove());
  });

  it('offers no language in the menus', () => {
    const menus = defaultMenus(stubMenuChecks());
    expect(menus.some((m) => m.labelKey === 'menu.language')).toBe(false);
    expect(menus.flatMap((m) => labelKeys(m.items)).filter((k) => k.startsWith('menu.language'))).toEqual([]);
    const file = menus.find((m) => m.labelKey === 'menu.file')!;
    expect(file.items.some((i) => i !== 'separator' && i.command === 'app.settings')).toBe(true);
  });

  it('names each language in its own language, the current one chosen and focused first', async () => {
    const result = new Dialogs().chooseSettings(settings());
    const dialog = document.querySelector('dialog')!;
    const select = dialog.querySelector<HTMLSelectElement>('#settings-language')!;
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['en', 'English'],
      ['ja', '日本語'],
    ]);
    expect(select.value).toBe('en');
    expect(dialog.querySelector('[data-autofocus]')).toBe(select);

    select.value = 'ja';
    dialog
      .querySelector<HTMLInputElement>('#settings-maxsize')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect((await result)?.locale).toBe('ja');
  });

  it('switches the app to the chosen language and confirms in it', async () => {
    const notify = vi.fn();
    const choose: UiPort['chooseSettings'] = async (current) => ({ ...current, locale: 'ja' });
    const commands = new Commands(new AppState(), settingsUi(choose, notify), document);

    await commands.run('app.settings');

    expect(getLocale()).toBe('ja');
    expect(notify).toHaveBeenCalledWith(t('notify.settingsSaved', { size: 64 }), 'info');
  });
});
