// SPDX-License-Identifier: MIT
import { t, LOCALES, type LocaleId } from '../../app/i18n';
import { DENSITIES, densityLabelKey, type DensityChoice } from '../../app/density';
import { THEMES, themeLabelKey, type ThemeChoice } from '../../app/theme';
import {
  bytesToMiB,
  miBToBytes,
  clampMaxFileSize,
  MIN_MAX_FILE_SIZE,
  MAX_MAX_FILE_SIZE,
  type LocalSettings,
} from '../../app/settings';
import { listTimeZones } from '../../core/workbook/timezone';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { formCheck, formField } from './form-layout';
import { displaySettings } from './settings-display';
import { settingsPages } from './settings-pages';
import { dialogButton, helpDetails, openDialog, submitOnEnter } from './shared';

/**
 * App-level settings dialogs: the local settings (max file size), timezone,
 * and display-language prompts (Help's panels are in `help-panels.ts`, File
 * Version History's in `version-history-panel.ts`). Extracted from `Dialogs` as
 * a cohesive slice (see issue #182, following the `FileIoDialogs` split from
 * #133 and the `SheetOpsDialogs` split from #181) — `Dialogs` still
 * implements the same `UiPort` dialog surface, delegating to an instance of
 * this class.
 */
export class AppSettingsDialogs {
  /**
   * Edit local settings, in four categories with a search on top
   * (`settings-pages.ts`): General (the app's language, theme, density and
   * look, whether the toolbar and the pixel pets show), Display (zoom, wrap, font
   * and the grid look for this browser, the RSF file and its sheet:
   * `settings-display.ts`), Editing (tips, what Ctrl+Shift+V pastes,
   * growing rows while typing) and Files (fitting columns on open, the
   * maximum file size in MiB). Returns the chosen settings, or null when
   * cancelled. The size is clamped into the supported range before being
   * returned.
   */
  chooseSettings(current: LocalSettings): Promise<LocalSettings | null> {
    return openDialog<LocalSettings | null>(
      t('dialog.settings.title'),
      null,
      (body, buttons, close) => {
        const minMiB = bytesToMiB(MIN_MAX_FILE_SIZE);
        const maxMiB = bytesToMiB(MAX_MAX_FILE_SIZE);
        const input = el('input', {
          attrs: {
            id: 'settings-maxsize',
            type: 'number',
            min: String(minMiB),
            max: String(maxMiB),
            step: '1',
            'aria-describedby': 'settings-maxsize-help',
          },
        });
        input.value = String(bytesToMiB(current.maxFileSize));

        const pasteId = 'settings-shift-paste';
        const pasteSelect = el('select', { attrs: { id: pasteId } }) as HTMLSelectElement;
        for (const mode of ['values', 'formats'] as const) {
          const option = el('option', {
            text: t(`dialog.settings.shiftPaste.${mode}`),
            attrs: { value: mode },
          });
          (option as HTMLOptionElement).selected = mode === current.shiftPaste;
          pasteSelect.append(option);
        }

        const check = (id: string, checked: boolean): HTMLInputElement => {
          const box = el('input', { attrs: { type: 'checkbox', id } }) as HTMLInputElement;
          box.checked = checked;
          return box;
        };
        const hints = check('settings-edit-hints', current.editHints);
        const autoFit = check('settings-auto-fit', current.autoFitOnOpen);
        const growCheck = check('settings-auto-grow', current.autoGrowCells);

        const app = appSection(current);
        const display = displaySettings({
          browser: current.browserDisplay,
          file: current.fileDisplay,
          sheet: current.sheetDisplay ?? null,
        });
        const frame = settingsPages([
          { id: 'general', label: t('dialog.settings.cat.general'), content: app.items },
          { id: 'display', label: t('dialog.settings.cat.display'), content: display.content },
          {
            id: 'editing',
            label: t('dialog.settings.cat.editing'),
            content: [
              item(formCheck(hints, t('dialog.settings.editHints'))),
              item(
                labelledField(t('dialog.settings.shiftPaste'), pasteId, [
                  pasteSelect,
                  helpDetails(tFormatted('dialog.settings.shiftPasteNote')),
                ]),
              ),
              item(
                el('div', { className: 'settings-check-with-note' }, [
                  formCheck(growCheck, t('dialog.settings.autoGrowCells')),
                  helpDetails(tFormatted('dialog.settings.autoGrowNote')),
                ]),
              ),
            ],
          },
          {
            id: 'files',
            label: t('dialog.settings.cat.files'),
            content: [
              item(formCheck(autoFit, t('dialog.settings.autoFitOnOpen'))),
              item(maxSizeField(input, minMiB, maxMiB)),
            ],
          },
        ]);
        body.append(
          frame.element,
          el('p', { className: 'dialog-note settings-local', text: t('dialog.settings.local') }),
        );

        const submit = (): void => {
          const mib = Number(input.value);
          if (!Number.isFinite(mib) || mib <= 0) {
            close(null);
            return;
          }
          const levels = display.read();
          close({
            ...app.read(),
            maxFileSize: clampMaxFileSize(miBToBytes(mib)),
            shiftPaste: pasteSelect.value === 'formats' ? 'formats' : 'values',
            editHints: hints.checked,
            autoFitOnOpen: autoFit.checked,
            autoGrowCells: growCheck.checked,
            browserDisplay: levels.browser,
            fileDisplay: levels.file,
            sheetDisplay: levels.sheet,
          });
        };
        submitOnEnter(input, submit);

        buttons.append(
          dialogButton(t('dialog.settings.cancel'), false, false, () => close(null)),
          dialogButton(t('dialog.settings.save'), true, false, submit),
        );
      },
      'lg',
    );
  }

  /**
   * The workbook Timezone… dialog: a searchable-by-typing native `<select>`
   * listing every IANA zone the runtime knows (see `listTimeZones`), with
   * `current` preselected. Resolves with the chosen zone, or null when
   * cancelled — the caller treats "unchanged" and "cancelled" the same way.
   */
  chooseTimezone(current: string): Promise<string | null> {
    return openDialog<string | null>(
      t('dialog.timezone.title'),
      null,
      (body, buttons, close) => {
        const selectId = 'timezone-select';
        const select = el('select', {
          attrs: { id: selectId, 'data-autofocus': 'true' },
        }) as HTMLSelectElement;
        for (const zone of listTimeZones()) {
          const option = el('option', { text: zone, attrs: { value: zone } }) as HTMLOptionElement;
          if (zone === current) {
            option.selected = true;
          }
          select.append(option);
        }
        body.append(
          formField(t('dialog.timezone.label'), select, t('dialog.timezone.note')),
          helpDetails(tFormatted('dialog.timezone.help')),
        );
        buttons.append(
          dialogButton(t('dialog.timezone.cancel'), false, false, () => close(null)),
          dialogButton(t('dialog.timezone.ok'), true, false, () => close(select.value)),
        );
      },
      'sm',
    );
  }

  /**
   * The workbook Display language… dialog: a two-option `<select>` (English /
   * Japanese, the app's only two catalogs), with `current` preselected.
   * Resolves with the chosen language, or null when cancelled — the caller
   * treats "unchanged" and "cancelled" the same way.
   */
  chooseDisplayLanguage(current: LocaleId): Promise<LocaleId | null> {
    return openDialog<LocaleId | null>(
      t('dialog.displayLanguage.title'),
      null,
      (body, buttons, close) => {
        const selectId = 'display-language-select';
        const select = el('select', {
          attrs: { id: selectId, 'data-autofocus': 'true' },
        }) as HTMLSelectElement;
        const options: LocaleId[] = ['en', 'ja'];
        for (const language of options) {
          const option = el('option', { text: t(`language.${language}`), attrs: { value: language } });
          (option as HTMLOptionElement).selected = language === current;
          select.append(option);
        }
        body.append(
          formField(t('dialog.displayLanguage.label'), select, t('dialog.displayLanguage.note')),
          helpDetails(tFormatted('dialog.displayLanguage.help')),
        );
        buttons.append(
          dialogButton(t('dialog.displayLanguage.cancel'), false, false, () => close(null)),
          dialogButton(t('dialog.displayLanguage.ok'), true, false, () => close(select.value as LocaleId)),
        );
      },
      'sm',
    );
  }
}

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

/** The names each language is shown by: its own, so it can be found in any language. */
const LANGUAGE_NAMES: Record<LocaleId, string> = { en: 'English', ja: '日本語' };

/**
 * Settings' General category, how the app looks and speaks: its language,
 * theme and density, which were in the View menu until the menus were
 * reorganized (design system D-54), whether it uses the new look, and
 * whether the toolbar and the pets show.
 */
function appSection(current: LocalSettings): {
  items: HTMLElement[];
  read: () => Pick<LocalSettings, 'locale' | 'theme' | 'density' | 'paperLook' | 'showToolbar' | 'showPets'>;
} {
  const language = choiceSelect('settings-language', LOCALES, current.locale, (id) => LANGUAGE_NAMES[id]);
  // First to have the keyboard, so a language chosen by mistake is quick to undo.
  language.dataset.autofocus = 'true';
  const theme = choiceSelect('settings-theme', THEMES, current.theme, (id) => t(themeLabelKey(id)));
  const density = choiceSelect('settings-density', DENSITIES, current.density, (id) =>
    t(densityLabelKey(id)),
  );
  const look = el('input', { attrs: { type: 'checkbox', id: 'settings-paper-look' } }) as HTMLInputElement;
  look.checked = current.paperLook;
  look.setAttribute('aria-describedby', 'settings-paper-look-note');
  const toolbar = el('input', {
    attrs: { type: 'checkbox', id: 'settings-show-toolbar' },
  }) as HTMLInputElement;
  toolbar.checked = current.showToolbar;
  const pets = el('input', { attrs: { type: 'checkbox', id: 'settings-show-pets' } }) as HTMLInputElement;
  pets.checked = current.showPets;
  const items = [
    labelledField(t('dialog.settings.language'), language.id, [language]),
    labelledField(t('dialog.settings.theme'), theme.id, [theme]),
    labelledField(t('dialog.settings.density'), density.id, [density]),
    el('div', { className: 'settings-check-with-note' }, [
      formCheck(look, t('dialog.settings.paperLook')),
      el('p', {
        className: 'dialog-note',
        text: t('dialog.settings.paperLookNote'),
        attrs: { id: 'settings-paper-look-note' },
      }),
    ]),
    formCheck(toolbar, t('dialog.settings.showToolbar')),
    formCheck(pets, t('dialog.settings.showPets')),
  ].map(item);
  return {
    items,
    read: () => ({
      locale: language.value as LocaleId,
      theme: theme.value as ThemeChoice,
      density: density.value as DensityChoice,
      paperLook: look.checked,
      showToolbar: toolbar.checked,
      showPets: pets.checked,
    }),
  };
}

/** Mark `node` as one setting, which the search shows or leaves out (`settings-pages.ts`). */
function item<T extends HTMLElement>(node: T): T {
  node.classList.add('settings-item');
  return node;
}

/** A field whose control comes with more beside or below it than {@link formField} places. */
function labelledField(label: string, controlId: string, children: Node[]): HTMLElement {
  return el('div', { className: 'form-field' }, [
    el('label', { className: 'form-field-label', text: label, attrs: { for: controlId } }),
    ...children,
  ]);
}

/** Settings' maximum file size: the number with its unit beside it, the allowed range below. */
function maxSizeField(input: HTMLElement, minMiB: number, maxMiB: number): HTMLElement {
  return labelledField(t('dialog.settings.maxFileSize'), input.id, [
    el('div', { className: 'form-inline settings-size-row' }, [
      input,
      el('span', { className: 'form-unit', text: t('dialog.settings.mib') }),
    ]),
    el('p', {
      className: 'dialog-note form-field-hint',
      text: t('dialog.settings.range', { min: minMiB, max: maxMiB }),
      attrs: { id: 'settings-maxsize-help' },
    }),
    helpDetails(tFormatted('dialog.settings.note')),
  ]);
}
