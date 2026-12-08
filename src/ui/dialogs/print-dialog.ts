// SPDX-License-Identifier: MIT
/**
 * The File > Print… side panel: a preview of the pages (`../print-preview.ts`),
 * what to print (the sheet, the selection, a print area typed as a range, or
 * the whole file) and how the page is set up. The preview follows every
 * change, a moment after it.
 * Print hands the result to `onPrint` and leaves the panel open, so a
 * second print (another range, another paper) needs no reopening; only its
 * header × closes it.
 */
import { t } from '../../app/i18n';
import {
  MAX_PRINT_SCALE,
  MAX_ROWS_PER_PAGE,
  MIN_PRINT_SCALE,
  PAPER_SIZES,
  type PrintScope,
  type PrintSettings,
} from '../../core/print-layout';
import { el } from '../dom';
import { Printer } from 'lucide';
import { parsePrintArea } from '../../core/workbook/print-area';
import { dialogButton } from './shared';
import { openSidePanel } from './side-panel';
import { formCheck, formField, formSection, formGrid } from './form-layout';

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
  /** Draw the pages `settings` would print into `host` (`areaText`: the typed print area). */
  preview?: (settings: PrintSettings, areaText: string, host: HTMLElement) => void;
}

/** How long the preview waits after a change (ms), so typing a number redraws it once. */
const PREVIEW_DELAY = 200;

export function openPrintPanel(
  input: PrintPanelInput,
  onPrint: (settings: PrintSettings, area: string) => void,
): Promise<null> {
  const areaInput = el('input', {
    attrs: { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'A1:F40' },
  }) as HTMLInputElement;
  return openSidePanel<PrintSettings | null>(
    {
      title: t('dialog.print.title'),
      icon: Printer,
      fallback: null,
      onApply: (settings) => onPrint(settings, areaInput.value),
    },
    (body, buttons, apply) => {
      const { scope, areaField } = scopeFields(input, areaInput);
      const page = pageSetup(input.settings);
      const preview = el('div', { className: 'print-preview' });
      if (input.preview) {
        body.append(
          formSection(t('dialog.print.preview'), [
            preview,
            el('p', { className: 'dialog-note', text: t('dialog.print.previewNote') }),
          ]),
        );
      }
      body.append(
        formSection(null, [formField(t('dialog.print.scope'), scope), areaField]),
        ...page.sections,
        el('p', { className: 'dialog-note', text: t('dialog.print.pdfHint') }),
      );
      const error = el('p', { className: 'dialog-error', attrs: { role: 'status', 'aria-live': 'polite' } });
      body.append(error);

      const read = (): PrintSettings | null =>
        scope.value !== 'area' || parsePrintArea(areaInput.value) !== null
          ? page.read(scope.value as PrintScope)
          : null;
      const printBtn = dialogButton(t('dialog.print.print'), true, false, () => {
        const settings = read();
        if (settings) {
          apply(settings);
        }
      });
      let timer: number | undefined;
      const redraw = (): void => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          const settings = preview.isConnected ? read() : null;
          if (settings) {
            input.preview?.(settings, areaInput.value, preview);
          }
        }, PREVIEW_DELAY);
      };
      const refresh = (): void => {
        redraw();
        page.percent.disabled = page.fit.checked;
        areaField.hidden = scope.value !== 'area';
        const ok = read() !== null;
        printBtn.disabled = !ok;
        const areaBad = scope.value === 'area' && parsePrintArea(areaInput.value) === null;
        error.textContent = ok
          ? ''
          : areaBad
            ? t('dialog.print.areaInvalid')
            : t('dialog.print.invalid', { min: MIN_PRINT_SCALE, max: MAX_PRINT_SCALE });
      };
      const controls = [scope, areaInput, ...page.controls];
      for (const control of controls) {
        control.addEventListener('input', refresh);
        control.addEventListener('change', refresh);
      }
      refresh();
      buttons.append(printBtn);
    },
  ).then(() => null);
}

/**
 * The page and what shows on it: their controls, the two sections that hold
 * them, and the settings they make (null while the scale or the rows per
 * page is out of range).
 */
function pageSetup(s: PrintSettings): {
  sections: HTMLElement[];
  controls: HTMLElement[];
  fit: HTMLInputElement;
  percent: HTMLInputElement;
  read: (scope: PrintScope) => PrintSettings | null;
} {
  const paper = choice(
    PAPER_SIZES.map((size) => [size, t(`dialog.print.paper.${size}`)]),
    s.paper,
  );
  const orientation = choice(
    [
      ['portrait', t('dialog.print.portrait')],
      ['landscape', t('dialog.print.landscape')],
    ],
    s.orientation,
  );
  const check = (checked: boolean): HTMLInputElement => {
    const box = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
    box.checked = checked;
    return box;
  };
  const fit = check(s.scale === 'fit');
  const percent = el('input', {
    attrs: { type: 'number', min: String(MIN_PRINT_SCALE), max: String(MAX_PRINT_SCALE), step: '5' },
  }) as HTMLInputElement;
  percent.value = String(s.scale === 'fit' ? 100 : s.scale);
  const gridlines = check(s.gridlines);
  const headings = check(s.headings);
  const repeat = check(s.repeatFirstRow);
  const rowsPerPage = el('input', {
    attrs: { type: 'number', min: '0', max: String(MAX_ROWS_PER_PAGE), step: '1' },
  }) as HTMLInputElement;
  rowsPerPage.value = String(s.rowsPerPage);
  const sections = [
    formSection(t('dialog.print.page'), [
      formGrid([
        formField(t('dialog.print.paper'), paper),
        formField(t('dialog.print.orientation'), orientation),
      ]),
      formCheck(fit, t('dialog.print.fitWidth')),
      formField(t('dialog.print.scale'), percent),
      formField(t('dialog.print.rowsPerPage'), rowsPerPage, t('dialog.print.rowsPerPageHint')),
    ]),
    formSection(t('dialog.print.show'), [
      formCheck(gridlines, t('dialog.print.gridlines')),
      formCheck(headings, t('dialog.print.headings')),
      formCheck(repeat, t('dialog.print.repeatFirstRow')),
    ]),
  ];
  const read = (scope: PrintScope): PrintSettings | null => {
    const pct = Number(percent.value);
    const rows = rowsPerPage.value.trim() === '' ? 0 : Number(rowsPerPage.value);
    const pctOk = Number.isInteger(pct) && pct >= MIN_PRINT_SCALE && pct <= MAX_PRINT_SCALE;
    const rowsOk = Number.isInteger(rows) && rows >= 0 && rows <= MAX_ROWS_PER_PAGE;
    if ((!fit.checked && !pctOk) || !rowsOk) {
      return null;
    }
    return {
      scope,
      paper: paper.value as PrintSettings['paper'],
      orientation: orientation.value as PrintSettings['orientation'],
      scale: fit.checked ? 'fit' : pct,
      gridlines: gridlines.checked,
      headings: headings.checked,
      repeatFirstRow: repeat.checked,
      rowsPerPage: rows,
    };
  };
  const controls = [paper, orientation, fit, percent, rowsPerPage, gridlines, headings, repeat];
  return { sections, controls, fit, percent, read };
}

function choice<T extends string>(options: Array<[T, string]>, value: T): HTMLSelectElement {
  const select = el('select') as HTMLSelectElement;
  for (const [key, label] of options) {
    select.append(el('option', { text: label, attrs: { value: key } }));
  }
  select.value = value;
  return select;
}

/** "What to print", and the range "Print area" prints (shown only for that choice). */
function scopeFields(
  input: PrintPanelInput,
  areaInput: HTMLInputElement,
): { scope: HTMLSelectElement; areaField: HTMLElement } {
  const scopes: Array<[PrintScope, string]> = [
    ['sheet', t('dialog.print.scope.sheet')],
    ['selection', t('dialog.print.scope.selection')],
  ];
  if (input.canPrintArea) {
    scopes.push(['area', t('dialog.print.scope.area')]);
  }
  if (input.canPrintFile) {
    scopes.push(['file', t('dialog.print.scope.file')]);
  }
  const wanted = input.settings.scope;
  const scope = choice(scopes, scopes.some(([key]) => key === wanted) ? wanted : 'sheet');
  areaInput.value = input.area;
  const hint = t(input.keepsArea ? 'dialog.print.areaHint' : 'dialog.print.areaHintOnce');
  return { scope, areaField: formField(t('dialog.print.area'), areaInput, hint) };
}
