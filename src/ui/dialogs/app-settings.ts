// SPDX-License-Identifier: MIT
import { t, type LocaleId } from '../../app/i18n';
import type { FormatWithoutSettings } from '../../app/ports/ui-port';
import {
  bytesToMiB,
  miBToBytes,
  clampMaxFileSize,
  MIN_MAX_FILE_SIZE,
  MAX_MAX_FILE_SIZE,
  type LocalSettings,
} from '../../app/settings';
import { listTimeZones } from '../../core/workbook/timezone';
import { callout } from '../callout';
import { describeChoices } from '../searchable-select';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { formCheck, formField } from './form-layout';
import { displaySettings } from './settings-display';
import { endGeneralPreview, generalSettings } from './settings-general';
import { settingsPages } from './settings-pages';
import { recentFilesSetting } from './recent-list';
import { dialogButton, helpDetails, openDialog, submitOnEnter } from './shared';
import { timeZoneDetails } from './timezone-choices';

function check(id: string, checked: boolean): HTMLInputElement {
  const box = el('input', { attrs: { type: 'checkbox', id } }) as HTMLInputElement;
  box.checked = checked;
  return box;
}

/**
 * App-level settings dialogs: the local settings (max file size), timezone, and
 * display-language prompts (Help's panels are in `help-panels.ts`, File Version
 * History's in `version-history-panel.ts`).
 */
export class AppSettingsDialogs {
  /**
   * Edit local settings, in four categories with a search on top
   * (`settings-pages.ts`): General (the app's language, theme and colours,
   * whether the toolbar shows: `settings-general.ts`), Display (zoom, wrap,
   * font and the grid look for this browser, the RSF file and its sheet:
   * `settings-display.ts`), Editing (tips, what Ctrl+Shift+V pastes,
   * growing rows while typing) and Files (fitting columns on open, the
   * recent files, the maximum file size in MiB, asking before a save drops recorded versions).
   * Returns the chosen settings, or null when cancelled. The size is clamped
   * into the supported range before being returned. `lostIn`: see `UiPort`.
   */
  async chooseSettings(
    current: LocalSettings,
    lostIn: FormatWithoutSettings | null,
  ): Promise<LocalSettings | null> {
    const chosen = await openDialog<LocalSettings | null>(
      t('dialog.settings.title'),
      null,
      (body, buttons, close) => {
        const minMiB = bytesToMiB(MIN_MAX_FILE_SIZE);
        const maxMiB = bytesToMiB(MAX_MAX_FILE_SIZE);
        const input = el('input', {
          className: 'field-short',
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

        const hints = check('settings-edit-hints', current.editHints);
        const autoFit = check('settings-auto-fit', current.autoFitOnOpen);
        const recent = check('settings-recent-files', current.keepRecentFiles);
        const growCheck = check('settings-auto-grow', current.autoGrowCells);
        const askVersions = check('settings-ask-versions', current.askBeforeDroppingVersions);

        const general = generalSettings(current);
        const display = displaySettings(
          { browser: current.browserDisplay, file: current.fileDisplay, sheet: current.sheetDisplay ?? null },
          lostIn,
        );
        const frame = settingsPages([
          { id: 'general', label: t('dialog.settings.cat.general'), content: general.items.map(item) },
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
                el('div', { className: 'form-stack' }, [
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
              item(
                el('div', { className: 'form-stack' }, [
                  formCheck(recent, t('dialog.settings.recentFiles')),
                  helpDetails(t('dialog.settings.recentFilesNote')),
                  recentFilesSetting(),
                ]),
              ),
              item(maxSizeField(input, minMiB, maxMiB)),
              item(formCheck(askVersions, t('dialog.settings.askBeforeDroppingVersions'))),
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
            ...general.read(),
            maxFileSize: clampMaxFileSize(miBToBytes(mib)),
            askBeforeDroppingVersions: askVersions.checked,
            shiftPaste: pasteSelect.value === 'formats' ? 'formats' : 'values',
            editHints: hints.checked,
            autoFitOnOpen: autoFit.checked,
            keepRecentFiles: recent.checked,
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
    if (chosen === null) {
      endGeneralPreview();
    }
    return chosen;
  }

  /**
   * The workbook Timezone… dialog: every IANA zone the runtime knows (see
   * `listTimeZones`) in a list with a search field (`searchable-select.ts`),
   * `current` preselected. Resolves with the chosen zone, or null when
   * cancelled — the caller treats "unchanged" and "cancelled" the same way.
   */
  chooseTimezone(current: string, lostIn: FormatWithoutSettings | null): Promise<string | null> {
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
        describeChoices(select, timeZoneDetails);
        body.append(
          formField(t('dialog.timezone.label'), select, t('dialog.timezone.note')),
          keptOrLost('dialog.timezone.help', lostIn),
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
  chooseDisplayLanguage(current: LocaleId, lostIn: FormatWithoutSettings | null): Promise<LocaleId | null> {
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
          keptOrLost('dialog.displayLanguage.help', lostIn),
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

/** Below a setting of the file: `help`, folded, on how the file keeps it, or in plain view that closing the file loses it. */
function keptOrLost(help: string, lostIn: FormatWithoutSettings | null): HTMLElement {
  return lostIn === null
    ? helpDetails(tFormatted(help))
    : callout('warning', tFormatted(`dialog.fileSetting.lost.${lostIn}`));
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
    el('div', { className: 'form-inline' }, [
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
