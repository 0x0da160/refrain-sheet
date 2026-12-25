// SPDX-License-Identifier: MIT
/**
 * The File > Print… side panel: a preview of the pages (`../print/preview.ts`),
 * what to print (the sheet, the selection, a print area typed as a range, or
 * the whole file) and how its pages are made (`../print/fields.ts`). The
 * preview follows every change, a moment after it, and the fields follow the
 * active sheet.
 * Print leaves the panel open, so a second print (another range, another
 * paper) needs no reopening; only its header × closes it.
 */
import { Printer } from 'lucide';
import { t } from '../../app/i18n';
import type { PrintScope, PrintSettings } from '../../core/print-layout';
import { parsePrintArea } from '../../core/workbook/print-area';
import { el } from '../dom';
import { pageFields } from '../print/fields';
import { formField, formSection } from './form-layout';
import { atStart, dialogButton } from './shared';
import { openSidePanel } from './side-panel';

/** What the panel starts from on the active sheet. */
export interface PrintPanelInput {
  settings: PrintSettings;
  /** Whether the document has several sheets to print ("Entire file"). */
  canPrintFile: boolean;
  /** Whether the active sheet takes a print area (a CSV table or a grid sheet). */
  canPrintArea: boolean;
  /** The print area to start from (`"A1:F40"`): the sheet's own, else the selection. */
  area: string;
  /** Whether printing a typed area also sets it (false on a protected file or locked sheet). */
  keepsArea: boolean;
  /** Whether the settings can be kept with the sheet, and whether they are its own already. */
  sheet: 'none' | 'canKeep' | 'keeps' | 'locked';
}

export interface PrintPanelHost {
  current: () => PrintPanelInput;
  /** Call `listener` when another sheet is active or its settings are others; returns how to stop. */
  follow?: (listener: () => void) => () => void;
  /** Draw the pages `settings` would print into `host` (`areaText`: the typed print area). */
  preview?: (settings: PrintSettings, areaText: string, host: HTMLElement) => void;
  print: (settings: PrintSettings, areaText: string) => void;
  /** Keep the settings with the sheet without printing. */
  keep?: (settings: PrintSettings) => void;
}

/** How long the preview waits after a change (ms), so typing a number redraws it once. */
const PREVIEW_DELAY = 200;

export function openPrintPanel(host: PrintPanelHost): Promise<null> {
  let unfollow = (): void => undefined;
  return openSidePanel<PrintSettings | null>(
    { title: t('dialog.print.title'), icon: Printer, fallback: null, key: 'print' },
    (body, buttons) => {
      const preview = el('div', { className: 'print-preview' });
      const fields = el('div', { className: 'form-layout' });
      const error = el('p', { className: 'dialog-error', attrs: { role: 'status', 'aria-live': 'polite' } });
      if (host.preview) {
        body.append(
          formSection(t('dialog.print.preview'), [
            preview,
            el('p', { className: 'dialog-note', text: t('dialog.print.previewNote') }),
          ]),
        );
      }
      body.append(fields, el('p', { className: 'dialog-note', text: t('dialog.print.pdfHint') }), error);

      let form = fillForm(host.current(), fields);
      const act = (action: ((settings: PrintSettings, area: string) => void) | undefined) => (): void => {
        const settings = form.read();
        if (!('problem' in settings)) {
          action?.(settings, form.area());
        }
      };
      const keep = atStart(dialogButton(t('dialog.print.keep'), false, false, act(host.keep)));
      const print = dialogButton(t('dialog.print.print'), true, false, act(host.print));
      let timer: number | undefined;
      const refresh = (): void => {
        const settings = form.read();
        const problem = 'problem' in settings ? settings.problem : '';
        error.textContent = problem;
        print.disabled = problem !== '';
        keep.disabled = problem !== '' || form.sheet === 'locked';
        keep.hidden = form.sheet === 'none' || !host.keep;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          const now = preview.isConnected ? form.read() : null;
          if (now && !('problem' in now)) {
            host.preview?.(now, form.area(), preview);
          }
        }, PREVIEW_DELAY);
      };
      fields.addEventListener('input', refresh);
      fields.addEventListener('change', refresh);
      unfollow =
        host.follow?.(() => {
          form = fillForm(host.current(), fields);
          refresh();
        }) ?? unfollow;
      refresh();
      buttons.append(keep, print);
    },
  ).then(() => {
    unfollow();
    return null;
  });
}

/** The fields of the panel, and what they say. */
interface PrintForm {
  sheet: PrintPanelInput['sheet'];
  read: () => PrintSettings | { problem: string };
  area: () => string;
}

/** Put the fields for `input` into `host`. */
function fillForm(input: PrintPanelInput, host: HTMLElement): PrintForm {
  const { scope, areaInput, areaField } = scopeFields(input);
  const page = pageFields(input.settings.page);
  const keeping = input.sheet === 'none' ? [] : [t(`dialog.print.sheet.${input.sheet}`)];
  const show = (): void => {
    areaField.hidden = scope.value !== 'area';
  };
  scope.addEventListener('change', show);
  show();
  host.replaceChildren(
    formSection(null, [formField(t('dialog.print.scope'), scope), areaField]),
    ...page.sections,
    ...keeping.map((text) => el('p', { className: 'dialog-note', text })),
  );
  return {
    sheet: input.sheet,
    area: () => areaInput.value,
    read: () => {
      if (scope.value === 'area' && parsePrintArea(areaInput.value) === null) {
        return { problem: t('dialog.print.areaInvalid') };
      }
      const setup = page.read();
      return 'problem' in setup ? setup : { scope: scope.value as PrintScope, page: setup };
    },
  };
}

/** "What to print", and the range "Print area" prints (shown only for that choice). */
function scopeFields(input: PrintPanelInput): {
  scope: HTMLSelectElement;
  areaInput: HTMLInputElement;
  areaField: HTMLElement;
} {
  const scopes: PrintScope[] = [
    'sheet',
    'selection',
    ...(input.canPrintArea ? (['area'] as const) : []),
    ...(input.canPrintFile ? (['file'] as const) : []),
  ];
  const scope = el(
    'select',
    {},
    scopes.map((value) => el('option', { text: t(`dialog.print.scope.${value}`), attrs: { value } })),
  );
  scope.value = scopes.includes(input.settings.scope) ? input.settings.scope : 'sheet';
  const areaInput = el('input', {
    attrs: { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'A1:F40' },
  });
  areaInput.value = input.area;
  const hint = t(input.keepsArea ? 'dialog.print.areaHint' : 'dialog.print.areaHintOnce');
  return { scope, areaInput, areaField: formField(t('dialog.print.area'), areaInput, hint) };
}
