// SPDX-License-Identifier: MIT
/**
 * Settings' General category, how the app looks and speaks: its language,
 * theme and colours, whether the toolbar shows, and whether the look from
 * before the current one is kept (design system D-54, D-69, D-71). The
 * theme, the colours and the look are shown on the app itself as they are
 * chosen; Settings puts them back when it is cancelled.
 */
import { applyAppearance, PALETTES, paletteLabelKey, type PaletteId } from '../../app/appearance';
import { LOCALES, t, type LocaleId } from '../../app/i18n';
import type { LocalSettings } from '../../app/settings';
import { applyTheme, THEMES, themeLabelKey, type ThemeChoice } from '../../app/theme';
import { el } from '../dom';
import { formCheck, formField } from './form-layout';

type GeneralSettings = Pick<LocalSettings, 'locale' | 'theme' | 'palette' | 'previousLook' | 'showToolbar'>;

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

/**
 * The colour palettes as radio buttons, each beside a small picture of the
 * app in its colours. The picture takes them from the design system's tokens
 * through the same attributes as the document root.
 */
function palettePicker(current: PaletteId): {
  element: HTMLElement;
  read: () => PaletteId;
  setTheme: (theme: string) => void;
  setEnabled: (enabled: boolean) => void;
} {
  const pictures: HTMLElement[] = [];
  const inputs = PALETTES.map((id) => {
    const input = el('input', {
      attrs: { type: 'radio', name: 'settings-palette', value: id, id: `settings-palette-${id}` },
    }) as HTMLInputElement;
    input.checked = id === current;
    return input;
  });
  const choices = PALETTES.map((id, i) => {
    const picture = el(
      'span',
      {
        className: 'palette-picture',
        attrs: { 'aria-hidden': 'true', 'data-look': 'paper', 'data-palette': id },
      },
      [el('span', { className: 'palette-picture-sheet' })],
    );
    pictures.push(picture);
    return el('label', { className: 'palette-choice' }, [
      inputs[i]!,
      picture,
      el('span', { className: 'palette-choice-name', text: t(paletteLabelKey(id)) }),
    ]);
  });
  const group = el('fieldset', { className: 'palette-field' }, [
    el('legend', { className: 'form-field-label', text: t('dialog.settings.palette') }),
    el('div', { className: 'palette-choices' }, choices),
  ]) as HTMLFieldSetElement;
  return {
    element: group,
    read: () => PALETTES.find((_, i) => inputs[i]!.checked) ?? PALETTES[0],
    setTheme: (theme) => pictures.forEach((picture) => picture.setAttribute('data-theme', theme)),
    setEnabled: (enabled) => (group.disabled = !enabled),
  };
}

export function generalSettings(current: LocalSettings): {
  items: HTMLElement[];
  read: () => GeneralSettings;
} {
  const language = choiceSelect('settings-language', LOCALES, current.locale, (id) => LANGUAGE_NAMES[id]);
  // First to have the keyboard, so a language chosen by mistake is quick to undo.
  language.dataset.autofocus = 'true';
  const theme = choiceSelect('settings-theme', THEMES, current.theme, (id) => t(themeLabelKey(id)));
  const palette = palettePicker(current.palette);
  const toolbar = checkbox('settings-show-toolbar', current.showToolbar);
  const previousLook = checkbox('settings-previous-look', current.previousLook);
  previousLook.setAttribute('aria-describedby', 'settings-previous-look-note');

  /** Show the pictures in the theme the app is in, and offer them only with the look that has them. */
  const syncPalettes = (): void => {
    palette.setTheme(document.documentElement.getAttribute('data-theme') ?? 'light');
    palette.setEnabled(!previousLook.checked);
  };
  const preview = (): void => {
    applyTheme(theme.value as ThemeChoice);
    applyAppearance(previousLook.checked, palette.read());
    syncPalettes();
  };
  for (const control of [theme, palette.element, previousLook]) {
    control.addEventListener('change', preview);
  }
  syncPalettes();

  return {
    items: [
      formField(t('dialog.settings.language'), language),
      formField(t('dialog.settings.theme'), theme),
      palette.element,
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
      palette: palette.read(),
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
