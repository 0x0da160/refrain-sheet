// SPDX-License-Identifier: MIT
/**
 * Settings' General category, how the app looks and speaks: its language,
 * theme, whether the toolbar shows, and whether the look from before the
 * current one is kept (design system D-54, D-69). The theme and the look are
 * shown on the app itself as they are chosen; Settings puts them back when it
 * is cancelled.
 */
import { applyAppearance } from '../../app/appearance';
import { LOCALES, t, type LocaleId } from '../../app/i18n';
import type { LocalSettings } from '../../app/settings';
import { applyTheme, THEMES, themeLabelKey, type ThemeChoice } from '../../app/theme';
import { el } from '../dom';
import { formCheck, formField } from './form-layout';

type GeneralSettings = Pick<LocalSettings, 'locale' | 'theme' | 'previousLook' | 'showToolbar'>;

/** The names each language is shown by: its own, so it can be found in any language. */
const LANGUAGE_NAMES: Record<LocaleId, string> = { en: 'English', ja: '日本語' };

/** A `<select>` of `values`, each shown as `label(value)`, with `current` chosen. */
function choiceSelect<T extends string>(
  id: string,
  values: readonly T[],
  current: T,
  label: (value: T) => string,
): HTMLSelectElement {
  const select = el('select', { attrs: { id } }) as HTMLSelectElement;
  for (const value of values) {
    const option = el('option', { text: label(value), attrs: { value } }) as HTMLOptionElement;
    option.selected = value === current;
    select.append(option);
  }
  return select;
}

/** A checkbox with its `checked` state. */
function checkbox(id: string, checked: boolean): HTMLInputElement {
  const box = el('input', { attrs: { type: 'checkbox', id } }) as HTMLInputElement;
  box.checked = checked;
  return box;
}

export function generalSettings(current: LocalSettings): {
  items: HTMLElement[];
  read: () => GeneralSettings;
} {
  const language = choiceSelect('settings-language', LOCALES, current.locale, (id) => LANGUAGE_NAMES[id]);
  // First to have the keyboard, so a language chosen by mistake is quick to undo.
  language.dataset.autofocus = 'true';
  const theme = choiceSelect('settings-theme', THEMES, current.theme, (id) => t(themeLabelKey(id)));
  const toolbar = checkbox('settings-show-toolbar', current.showToolbar);
  const previousLook = checkbox('settings-previous-look', current.previousLook);
  previousLook.setAttribute('aria-describedby', 'settings-previous-look-note');

  const preview = (): void => {
    applyTheme(theme.value as ThemeChoice);
    applyAppearance(previousLook.checked);
  };
  for (const control of [theme, previousLook]) {
    control.addEventListener('change', preview);
  }

  return {
    items: [
      formField(t('dialog.settings.language'), language),
      formField(t('dialog.settings.theme'), theme),
      formCheck(toolbar, t('dialog.settings.showToolbar')),
      el('div', { className: 'settings-check-with-note' }, [
        formCheck(previousLook, t('dialog.settings.previousLook')),
        el('p', {
          className: 'dialog-note',
          text: t('dialog.settings.previousLookNote'),
          attrs: { id: 'settings-previous-look-note' },
        }),
      ]),
    ],
    read: () => ({
      locale: language.value as LocaleId,
      theme: theme.value as ThemeChoice,
      previousLook: previousLook.checked,
      showToolbar: toolbar.checked,
    }),
  };
}

/** Put back the look this browser has stored, after Settings showed another without saving it. */
export function endGeneralPreview(): void {
  applyTheme();
  applyAppearance();
}
