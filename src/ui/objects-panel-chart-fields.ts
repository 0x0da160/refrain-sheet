// SPDX-License-Identifier: MIT
/** What the chart settings in the objects panel are made of (`objects-panel-chart.ts`). */
import { t } from '../app/i18n';
import type { DisplayLanguageId } from '../core/workbook/display-language';
import {
  type ChartData,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  MAX_CHART_SERIES,
} from '../core/workbook/sheet-charts';
import { formCheck, formFieldWithStatus } from './dialogs/form-layout';
import { el } from './dom';

interface ChartSheet {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly rowCount: number;
  readonly columnCount: number;
}

export interface ChartPanelContext {
  spec: ChartSpec;
  /** What the chart shows now (null: nothing). */
  data: ChartData | null;
  /** What a chart of this type and these ranges shows, or null when they do not go together. */
  ofRanges: (ranges: readonly ChartSource[], type: ChartType) => Pick<ChartSpec, 'source' | 'series'> | null;
  /** The file's worksheets, in tab order. */
  sheets: readonly ChartSheet[];
  /** The language of the file, in which it shows dates. */
  language: DisplayLanguageId;
  disabled: boolean;
  apply: (spec: ChartSpec) => void;
  /** Replace the data the chart keeps (rows as `chartDataToRows` writes them). */
  editData: (rows: string[][]) => void;
  /** Put the data the chart keeps into a new sheet and show those cells. */
  dataToSheet: () => void;
}

/** `spec` with `key` set to `value`, or left out when `value` is undefined. */
export function withSetting<K extends keyof ChartSpec>(
  spec: ChartSpec,
  key: K,
  value: ChartSpec[K] | undefined,
): ChartSpec {
  const next = { ...spec };
  if (value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }
  return next;
}

export function select(
  key: string,
  options: ReadonlyArray<[value: string, label: string]>,
  current: string,
  disabled: boolean,
  onChange: (value: string) => void,
): HTMLSelectElement {
  const box = el('select', { attrs: { 'data-focus-key': key } }) as HTMLSelectElement;
  for (const [value, label] of options) {
    box.append(el('option', { text: label, attrs: { value } }));
  }
  box.value = current;
  box.disabled = disabled;
  box.addEventListener('change', () => onChange(box.value));
  return box;
}

export function input(
  type: string,
  key: string,
  value: string,
  disabled: boolean,
  onChange: (value: string) => void,
): HTMLInputElement {
  const box = el('input', { attrs: { type, 'data-focus-key': key } }) as HTMLInputElement;
  box.value = value;
  box.disabled = disabled;
  box.addEventListener('change', () => onChange(box.value));
  return box;
}

/** The names of the series, as the chart shows them. */
export const seriesNames = ({ data }: ChartPanelContext): string[] =>
  (data?.series ?? []).slice(0, MAX_CHART_SERIES).map((s, i) => s.name || t('chart.series', { n: i + 1 }));

/** A field whose changes run `apply`, which gives back what is wrong with its text, if something is. */
export function checkedField(label: string, box: HTMLInputElement, apply: () => string | null): HTMLElement {
  const status = el('p', { className: 'dialog-error', attrs: { role: 'alert' } });
  status.hidden = true;
  box.spellcheck = false;
  box.addEventListener('change', () => {
    const problem = apply();
    status.textContent = problem ?? '';
    status.hidden = problem === null;
    box.setAttribute('aria-invalid', String(problem !== null));
  });
  return formFieldWithStatus(label, box, status);
}

export function checkField(
  key: string,
  label: string,
  isOn: boolean,
  disabled: boolean,
  apply: (isOn: boolean) => void,
): HTMLElement {
  const box = el('input', {
    attrs: { type: 'checkbox', 'data-focus-key': `chart:${key}` },
  }) as HTMLInputElement;
  box.checked = isOn;
  box.disabled = disabled;
  box.addEventListener('change', () => apply(box.checked));
  return formCheck(box, label);
}

/** Fields that belong together, under their name. */
export const fieldGroup = (name: string, fields: HTMLElement[]): HTMLElement =>
  el('div', { className: 'form-section', attrs: { role: 'group', 'aria-label': name } }, [
    el('h4', { className: 'form-subtitle', text: name }),
    ...fields,
  ]);

/** Fields side by side, two in a row. */
export const fieldPairs = (fields: HTMLElement[]): HTMLElement =>
  el('div', { className: 'form-grid form-grid-pair' }, fields);
