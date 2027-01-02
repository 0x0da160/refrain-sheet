// SPDX-License-Identifier: MIT
/**
 * Settings' General category, how the app looks and speaks: its language,
 * theme and colours, and whether the toolbar shows (design system D-54,
 * D-116). The theme and the colours are shown on the app itself as they are
 * chosen; Settings puts them back when it is cancelled.
 */
import { LOCALES, t, type LocaleId } from '../../app/i18n';
import type { LocalSettings } from '../../app/settings';
import {
  applyTheme,
  COLORS,
  getColors,
  markColors,
  THEMES,
  themeLabelKey,
  type ColorsChoice,
  type ThemeChoice,
} from '../../app/theme';
import { el } from '../dom';
import { formCheck, formField } from './form-layout';

type GeneralSettings = Pick<LocalSettings, 'locale' | 'theme' | 'colors' | 'showToolbar'>;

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
  const colors = choiceSelect('settings-colors', COLORS, current.colors, (id) => t(`colors.${id}`));
  const toolbar = checkbox('settings-show-toolbar', current.showToolbar);
  theme.addEventListener('change', () => applyTheme(theme.value as ThemeChoice));
  colors.addEventListener('change', () => markColors(colors.value as ColorsChoice));

  return {
    items: [
      formField(t('dialog.settings.language'), language),
      formField(t('dialog.settings.theme'), theme),
      formField(t('dialog.settings.colors'), colors),
      formCheck(toolbar, t('dialog.settings.showToolbar')),
    ],
    read: () => ({
      locale: language.value as LocaleId,
      theme: theme.value as ThemeChoice,
      colors: colors.value as ColorsChoice,
      showToolbar: toolbar.checked,
    }),
  };
}

/** Put back the theme and the colours this browser has stored, after Settings showed others without saving them. */
export function endGeneralPreview(): void {
  applyTheme();
  markColors(getColors());
}
