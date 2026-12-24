// SPDX-License-Identifier: MIT
/** The axes of a chart, and the labels at its values, in the objects panel (`objects-panel-chart.ts`). */
import { t } from '../app/i18n';
import { formatCellNumber } from '../core/workbook/cell-number-format';
import type { NumberFormat } from '../core/workbook/cell-style';
import {
  type ChartAxis,
  type ChartLabels,
  LABEL_PARTS,
  type LabelPart,
  WHOLE_SHARES,
} from '../core/workbook/chart-axes';
import {
  hasShares,
  isRound,
  labelPartsOf,
  MAX_CHART_SERIES,
  MAX_CHART_TEXT,
  seriesOn,
  valueAxisOf,
} from '../core/workbook/sheet-charts';
import { textButton } from './components/button';
import { formCheck, formField, formSection } from './dialogs/form-layout';
import { chooseNumberFormat } from './dialogs/number-format';
import { el } from './dom';
import {
  type ChartPanelContext,
  checkedField,
  input,
  seriesNames,
  withSetting,
} from './objects-panel-chart-fields';

type TitleKey = 'title' | 'xTitle' | 'yTitle' | 'y2Title';

export function titleField(ctx: ChartPanelContext, key: TitleKey): HTMLElement {
  const box = input('text', `chart:${key}`, ctx.spec[key] ?? '', ctx.disabled, (value) =>
    ctx.apply(withSetting(ctx.spec, key, value.trim() === '' ? undefined : value.slice(0, MAX_CHART_TEXT))),
  );
  box.maxLength = MAX_CHART_TEXT;
  return formField(t(`panel.objects.chart.${key}`), box);
}

function checkField(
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

/** `own` without the settings that are undefined; undefined when none are left. */
function tidied<T extends object>(own: T): T | undefined {
  const all = Object.entries(own).filter(([, value]) => value !== undefined);
  return all.length > 0 ? (Object.fromEntries(all) as T) : undefined;
}

/** A number format, which shows an example of itself and opens the choice of another one. */
function formatField(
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

/** The fields of one axis under its name. */
function axisGroup(
  name: string,
  title: HTMLElement,
  fields: HTMLElement[],
  checks: HTMLElement[],
): HTMLElement {
  return el('div', { className: 'form-section', attrs: { role: 'group', 'aria-label': name } }, [
    el('h4', { className: 'form-subtitle', text: name }),
    title,
    ...(fields.length > 0 ? [el('div', { className: 'form-grid form-grid-pair' }, fields)] : []),
    ...checks,
  ]);
}

/** The limits, lines and numbers of a value axis. */
function valueAxis(ctx: ChartPanelContext, isSecond: boolean, name: string): HTMLElement {
  const { spec, data, disabled } = ctx;
  const key = isSecond ? 'y2Axis' : 'yAxis';
  const axis = valueAxisOf(spec, isSecond);
  const series = seriesOn(spec, data?.series.length ?? 0, isSecond);
  // Shares are 0 to 1, and set in percent.
  const isShares = hasShares(spec, series);
  const unit = isShares ? 100 : 1;
  const set = (own: Partial<ChartAxis>): void =>
    ctx.apply(withSetting(spec, key, tidied({ ...axis, ...own })));
  const limit = (setting: 'min' | 'max' | 'step'): HTMLElement => {
    const value = axis[setting];
    const shown = value === undefined ? '' : String(Number((value * unit).toPrecision(12)));
    const box = input('number', `chart:${key}:${setting}`, shown, disabled, () => {});
    box.step = 'any';
    box.placeholder = t('panel.objects.chart.auto');
    const label = t(`panel.objects.chart.${setting}`);
    return checkedField(isShares ? t('panel.objects.chart.inPercent', { name: label }) : label, box, () => {
      const typed = Number(box.value) / unit;
      if (box.validity.badInput || !Number.isFinite(typed)) {
        return t('panel.objects.chart.numberError');
      }
      const next = { ...axis, [setting]: box.value.trim() === '' ? undefined : typed };
      if (next.step !== undefined && next.step <= 0) {
        return t('panel.objects.chart.stepError');
      }
      if (next.min !== undefined && next.max !== undefined && next.min >= next.max) {
        return t('panel.objects.chart.limitsError');
      }
      set(next);
      return null;
    });
  };
  const own = data?.series[series[0]];
  const sample = isShares ? 0.5 : (own?.values.find((value) => value !== null) ?? 1000);
  const format = axis.format === undefined && isShares ? WHOLE_SHARES : axis.format;
  return axisGroup(
    name,
    titleField(ctx, isSecond ? 'y2Title' : 'yTitle'),
    [
      limit('min'),
      limit('max'),
      limit('step'),
      formatField(ctx, `${key}:format`, format, sample, (next) => set({ format: next })),
    ],
    [
      checkField(`${key}:numbers`, t('panel.objects.chart.showNumbers'), !axis.hidden, disabled, (isOn) =>
        set({ hidden: isOn ? undefined : true }),
      ),
      ...(isSecond
        ? []
        : [
            checkField(`${key}:lines`, t('panel.objects.chart.showLines'), !axis.noLines, disabled, (isOn) =>
              set({ noLines: isOn ? undefined : true }),
            ),
          ]),
    ],
  );
}

/** The axes; round charts have none. */
export function axesSection(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data, disabled } = ctx;
  if (isRound(spec.type)) {
    return [];
  }
  const hasSecond = seriesOn(spec, data?.series.length ?? 0, true).length > 0;
  const names = axisGroup(
    t('panel.objects.chart.axis.names'),
    titleField(ctx, 'xTitle'),
    [],
    [
      checkField('reverse', t('panel.objects.chart.reverse'), spec.reverse === true, disabled, (isOn) =>
        ctx.apply(withSetting(spec, 'reverse', isOn ? true : undefined)),
      ),
      checkField('xAxis:names', t('panel.objects.chart.showNames'), !spec.xAxis?.hidden, disabled, (isOn) =>
        ctx.apply(
          withSetting(spec, 'xAxis', tidied({ ...spec.xAxis, hidden: isOn ? undefined : (true as const) })),
        ),
      ),
    ],
  );
  return [
    formSection(t('panel.objects.chart.axes'), [
      names,
      valueAxis(ctx, false, t(`panel.objects.chart.axis.${hasSecond ? 'leftValues' : 'values'}`)),
      ...(hasSecond ? [valueAxis(ctx, true, t('panel.objects.chart.axis.rightValues'))] : []),
    ]),
  ];
}

/** Boxes to check for some of `all`, of which one always is. */
function someOf<T extends string | number>(
  key: string,
  note: string,
  all: ReadonlyArray<readonly [value: T, label: string]>,
  chosen: readonly T[],
  disabled: boolean,
  apply: (chosen: T[]) => void,
): HTMLElement {
  const boxes = all.map(([value, label]) => {
    const isOn = chosen.includes(value);
    return checkField(`${key}:${value}`, label, isOn, disabled || (isOn && chosen.length === 1), () =>
      apply(all.map(([own]) => own).filter((own) => (own === value ? !isOn : chosen.includes(own)))),
    );
  });
  return el('div', { className: 'form-stack', attrs: { role: 'group', 'aria-label': note } }, [
    el('p', { className: 'form-field-label', text: note }),
    el('div', { className: 'form-choices form-choices-inline' }, boxes),
  ]);
}

/** Whether the chart has labels at its values, at which, and what they say. */
export function labelsSection(ctx: ChartPanelContext): HTMLElement {
  const { spec, data, disabled } = ctx;
  const { labels = {} } = spec;
  const names = seriesNames(ctx).slice(0, spec.type === 'pie' ? 1 : MAX_CHART_SERIES);
  const set = (own: Partial<ChartLabels>): void =>
    ctx.apply(withSetting(spec, 'labels', tidied({ ...labels, ...own })));
  const isShown = checkField(
    'dataLabels',
    t('panel.objects.chart.dataLabels'),
    spec.dataLabels === true,
    disabled,
    (isOn) => ctx.apply(withSetting(spec, 'dataLabels', isOn ? true : undefined)),
  );
  const fields: HTMLElement[] = [];
  if (spec.dataLabels) {
    const shown = names.flatMap((_, i) => (labelPartsOf(spec, i).length > 0 ? [i] : []));
    const parts = labelPartsOf({ ...spec, labels: { ...labels, series: undefined } }, 0);
    const usual = labelPartsOf({ type: spec.type, dataLabels: true }, 0);
    const all = LABEL_PARTS.filter((part) => part !== 'percent' || isRound(spec.type));
    fields.push(
      someOf(
        'labels:parts',
        t('panel.objects.chart.labelParts'),
        all.map((part): [LabelPart, string] => [part, t(`panel.objects.chart.labelParts.${part}`)]),
        parts,
        disabled,
        (now) => set({ parts: now.join() === usual.join() ? undefined : now }),
      ),
    );
    if (names.length > 1) {
      const series = names.map((name, i): [number, string] => [i, name]);
      fields.push(
        someOf('labels:series', t('panel.objects.chart.labelSeries'), series, shown, disabled, (now) =>
          set({ series: now.length === names.length ? undefined : now }),
        ),
      );
    }
    const isShare = parts.includes('percent') && !parts.includes('value');
    const sample = data?.series[shown[0] ?? 0]?.values.find((value) => value !== null) ?? 1000;
    if (isShare || parts.includes('value')) {
      fields.push(
        formatField(ctx, 'labels:format', formatShown(labels, isShare), isShare ? 0.125 : sample, (format) =>
          set({ format }),
        ),
      );
    }
  }
  return formSection(t('panel.objects.chart.labels'), [isShown, ...fields]);
}

/** The format of labels as the field for it shows it: shares have one of their own, never that of the cells. */
const formatShown = ({ format }: ChartLabels, isShare: boolean): ChartLabels['format'] =>
  isShare && format === undefined ? { ...WHOLE_SHARES, decimals: 1 } : format;
