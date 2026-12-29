// SPDX-License-Identifier: MIT
/** What the chart settings in the objects panel are made of (`index.ts`). */
import { t } from '../../../app/i18n';
import { formatCellNumber } from '../../../core/workbook/cell/number-format';
import type { NumberFormat } from '../../../core/workbook/cell/style';
import type { DisplayLanguageId } from '../../../core/workbook/display-language';
import {
  type ChartData,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  MAX_CHART_SERIES,
} from '../../../core/workbook/sheet/charts';
import { colorField } from '../../color-picker';
import { textButton } from '../../components/button';
import { disclosure } from '../../components/disclosure';
import { formCheck, formField, formFieldWithStatus } from '../../dialogs/form-layout';
import { chooseNumberFormat } from '../../dialogs/number-format';
import { el } from '../../dom';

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
  /** Whether its categories are days, which can be at their places in time. */
  hasDays: boolean;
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

/** `own` without the settings that are undefined; undefined when none are left. */
export function tidied<T extends object>(own: T): T | undefined {
  const all = Object.entries(own).filter(([, value]) => value !== undefined);
  return all.length > 0 ? (Object.fromEntries(all) as T) : undefined;
}

/** The settings of a chart that have settings of their own. */
type GroupKey = 'labels' | 'xAxis' | 'yAxis' | 'y2Axis' | 'links' | 'bars' | 'slices' | 'bubbles' | 'card';

/** Apply `own` to the group `key` of the chart's settings: those that are undefined there go. */
export function applyIn<K extends GroupKey>(
  ctx: ChartPanelContext,
  key: K,
  own: Partial<NonNullable<ChartSpec[K]>>,
): void {
  const all = { ...ctx.spec[key], ...own } as NonNullable<ChartSpec[K]>;
  ctx.apply(withSetting(ctx.spec, key, tidied(all)));
}

/** `all`, which has something for each series or null, with `value` for the number `i`; undefined when none has any. */
export function withOne<T>(
  all: ReadonlyArray<T | null> | undefined,
  i: number,
  value: T | null,
): Array<T | null> | undefined {
  const next = Array.from({ length: Math.max(all?.length ?? 0, i + 1) }, (_, n) =>
    n === i ? value : (all?.[n] ?? null),
  );
  while (next.length > 0 && next[next.length - 1] === null) next.pop();
  return next.length > 0 ? next : undefined;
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

/** A field for a number from `min` to `max`, or for none. */
export function numberField(
  ctx: ChartPanelContext,
  key: string,
  label: string,
  value: number | undefined,
  { min, max, isWhole, usual }: { min: number; max: number; isWhole?: boolean; usual: string },
  apply: (value: number | undefined) => void,
): HTMLElement {
  const box = input(
    'number',
    `chart:${key}`,
    value === undefined ? '' : String(value),
    ctx.disabled,
    () => {},
  );
  box.step = isWhole ? '1' : 'any';
  box.placeholder = usual;
  return checkedField(label, box, () => {
    const typed = Number(box.value);
    const isEmpty = box.value.trim() === '' && !box.validity.badInput;
    if (!isEmpty && (box.validity.badInput || !(typed >= min && typed <= max))) {
      return Number.isFinite(max) && max < Number.MAX_VALUE
        ? t('panel.objects.chart.numberRange', { min, max })
        : t('panel.objects.chart.numberError');
    }
    apply(isEmpty ? undefined : isWhole ? Math.round(typed) : typed);
    return null;
  });
}

/** A number format, which shows an example of itself and opens the choice of another one. */
export function formatField(
  ctx: ChartPanelContext,
  key: string,
  format: NumberFormat | null | undefined,
  sample: number,
  apply: (format: NumberFormat | undefined) => void,
): HTMLElement {
  const text =
    format === undefined
      ? t('panel.objects.chart.format.cells')
      : format === null
        ? t('panel.objects.chart.format.none')
        : formatCellNumber(sample, format, ctx.language).trim();
  const button = textButton({ label: text, attrs: { 'data-focus-key': `chart:${key}` } });
  button.disabled = ctx.disabled;
  button.addEventListener('click', () => {
    void chooseNumberFormat(format ?? null, sample, { sample, language: ctx.language }).then((result) => {
      if (result) apply(result.action === 'apply' ? result.format : undefined);
    });
  });
  return formField(t('panel.objects.chart.format'), button);
}

/** A field for a color, or for none where that has a name. */
export function paintField(
  ctx: ChartPanelContext,
  key: string,
  label: string,
  value: string,
  noneLabel: string | undefined,
  apply: (color: string) => void,
): HTMLElement {
  const box = colorField(null, value, label, noneLabel);
  box.dataset.focusKey = `chart:${key}`;
  box.disabled = ctx.disabled;
  box.addEventListener('change', () => apply(box.value.toLowerCase()));
  return formField(label, box);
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

/** The folds that are open: the panel is drawn again after each change. */
const opened = new Set<string>();

/** Fields that most charts need no change of, behind their name. */
export function folded(key: string, title: string, fields: HTMLElement[]): HTMLElement {
  const { element } = disclosure(title, { open: opened.has(key), children: fields });
  element.querySelector('summary')!.dataset.focusKey = `chart:fold:${key}`;
  element.addEventListener('toggle', () => {
    if (element.open) opened.add(key);
    else opened.delete(key);
  });
  return element;
}

/** Boxes to check for some of `all`, of which one always is; in a fold, its title is their name. */
export function someOf<T extends string | number>(
  key: string,
  note: string,
  all: ReadonlyArray<readonly [value: T, label: string]>,
  chosen: readonly T[],
  disabled: boolean,
  apply: (chosen: T[]) => void,
  isInFold = false,
): HTMLElement {
  const boxes = all.map(([value, label]) => {
    const isOn = chosen.includes(value);
    return checkField(`${key}:${value}`, label, isOn, disabled || (isOn && chosen.length === 1), () =>
      apply(all.map(([own]) => own).filter((own) => (own === value ? !isOn : chosen.includes(own)))),
    );
  });
  return el('div', { className: 'form-stack', attrs: { role: 'group', 'aria-label': note } }, [
    ...(isInFold ? [] : [el('p', { className: 'form-field-label', text: note })]),
    el('div', { className: 'form-choices form-choices-inline' }, boxes),
  ]);
}

/** Fill `all` with `fields`, which get a function that does so again, such as when another thing is chosen there. */
export function redrawn(all: HTMLElement, fields: (redraw: () => void) => HTMLElement[]): void {
  const redraw = (): void => {
    const key = (document.activeElement as HTMLElement | null)?.dataset.focusKey;
    all.replaceChildren(...fields(redraw));
    if (key) all.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.focus();
  };
  redraw();
}
