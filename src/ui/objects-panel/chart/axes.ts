// SPDX-License-Identifier: MIT
/** The axes of a chart, and the labels at its values, in the objects panel (`index.ts`). */
import { t } from '../../../app/i18n';
import { formatCellNumber } from '../../../core/workbook/cell/number-format';
import type { NumberFormat } from '../../../core/workbook/cell/style';
import {
  type ChartAxis,
  type ChartLabels,
  LABEL_PARTS,
  type LabelPart,
  labelPlaces,
  MAX_LOG_BASE,
  WHOLE_SHARES,
} from '../../../core/workbook/chart/axes';
import { LABEL_PLACES, type LabelPlace } from '../../../core/workbook/chart/looks';
import {
  type ChartType,
  hasDates,
  hasPlaces,
  hasShares,
  isRound,
  labelPartsOf,
  labelPlaceOf,
  MAX_CHART_SERIES,
  MAX_CHART_TEXT,
  seriesOn,
  seriesType,
  stackOf,
} from '../../../core/workbook/sheet/charts';
import { textButton } from '../../components/button';
import { formField, formSection } from '../../dialogs/form-layout';
import { chooseNumberFormat } from '../../dialogs/number-format';
import { CHART_WORDS, UNIT_NAMES } from '../../chart/words';
import {
  applyIn,
  type ChartPanelContext,
  checkedField,
  checkField,
  fieldGroup,
  fieldPairs,
  input,
  numberField,
  select,
  seriesNames,
  someOf,
  withSetting,
} from './fields';

/** A day to show a date format by: the last one of 2025. */
const SAMPLE_DAY = 46022;

type TitleKey = 'title' | 'xTitle' | 'yTitle' | 'y2Title';

export function titleField(ctx: ChartPanelContext, key: TitleKey, label: string = key): HTMLElement {
  const box = input('text', `chart:${key}`, ctx.spec[key] ?? '', ctx.disabled, (value) =>
    ctx.apply(withSetting(ctx.spec, key, value.trim() === '' ? undefined : value.slice(0, MAX_CHART_TEXT))),
  );
  box.maxLength = MAX_CHART_TEXT;
  return formField(t(`panel.objects.chart.${label}`), box);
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

/** The limits, lines and numbers of an axis of values, or of the places of points; `fields` go before these. */
function valueAxis(
  ctx: ChartPanelContext,
  key: 'xAxis' | 'yAxis' | 'y2Axis',
  name: string,
  fields: HTMLElement[],
): HTMLElement {
  const { spec, data, disabled } = ctx;
  const axis = spec[key] ?? {};
  const series = seriesOn(spec, data?.series.length ?? 0, key === 'y2Axis');
  // Shares are 0 to 1, and set in percent.
  const isShares = key !== 'xAxis' && hasShares(spec, series);
  const unit = isShares ? 100 : 1;
  const set = (own: Partial<ChartAxis>): void => applyIn(ctx, key, own);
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
  const shown = key === 'xAxis' ? data?.series[0]?.x : own?.values;
  const sample = isShares ? 0.5 : (shown?.find((value) => value !== null) ?? 1000);
  const format = axis.format === undefined && isShares ? WHOLE_SHARES : axis.format;
  const units = Object.keys(UNIT_NAMES).map(Number);
  if (axis.unit !== undefined && !units.includes(axis.unit)) {
    units.push(axis.unit);
  }
  const unitChoice = select(
    `chart:${key}:unit`,
    [
      ['', t('panel.objects.chart.unit.none')],
      ...units.map((n): [string, string] => [String(n), CHART_WORDS.unit(n)]),
    ],
    axis.unit === undefined ? '' : String(axis.unit),
    disabled,
    (value) => set({ unit: value === '' ? undefined : Number(value) }),
  );
  return fieldGroup(name, [
    ...fields,
    fieldPairs([
      limit('min'),
      limit('max'),
      limit('step'),
      formatField(ctx, `${key}:format`, format, sample, (next) => set({ format: next })),
      ...(isShares
        ? []
        : [
            formField(t('panel.objects.chart.unit'), unitChoice),
            numberField(
              ctx,
              `${key}:log`,
              t('panel.objects.chart.log'),
              axis.log,
              { min: 2, max: MAX_LOG_BASE, usual: t('panel.objects.chart.log.none') },
              (log) => set({ log }),
            ),
          ]),
    ]),
    checkField(`${key}:numbers`, t('panel.objects.chart.showNumbers'), !axis.hidden, disabled, (isOn) =>
      set({ hidden: isOn ? undefined : true }),
    ),
    ...(key === 'y2Axis'
      ? []
      : [
          checkField(`${key}:lines`, t('panel.objects.chart.showLines'), !axis.noLines, disabled, (isOn) =>
            set({ noLines: isOn ? undefined : true }),
          ),
          checkField(
            `${key}:minorLines`,
            t('panel.objects.chart.minorLines'),
            axis.minorLines === true,
            disabled,
            (isOn) => set({ minorLines: isOn ? true : undefined }),
          ),
        ]),
  ]);
}

/** Whether categories that are days are at their places in time, and how the names that are numbers are written. */
function dateFields(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data, disabled } = ctx;
  const isTimed = hasDates(spec);
  if (!isTimed && !ctx.hasDays) {
    return [];
  }
  const day = data?.dates?.find((own) => own !== null) ?? SAMPLE_DAY;
  return [
    checkField('xAxis:dates', t('panel.objects.chart.dates'), isTimed, disabled, (isOn) =>
      applyIn(ctx, 'xAxis', { dates: isOn ? true : undefined }),
    ),
    formatField(ctx, 'xAxis:format', spec.xAxis?.format, day, (format) => applyIn(ctx, 'xAxis', { format })),
  ];
}

/** The axes; round charts have none. */
export function axesSection(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data, disabled } = ctx;
  if (isRound(spec.type)) {
    return [];
  }
  const isPlaced = hasPlaces(spec.type);
  const hasSecond = seriesOn(spec, data?.series.length ?? 0, true).length > 0;
  const reverse = checkField(
    'reverse',
    t(`panel.objects.chart.${isPlaced ? 'xReverse' : 'reverse'}`),
    spec.reverse === true,
    disabled,
    (isOn) => ctx.apply(withSetting(spec, 'reverse', isOn ? true : undefined)),
  );
  const names = (): HTMLElement =>
    fieldGroup(t('panel.objects.chart.axis.names'), [
      titleField(ctx, 'xTitle'),
      reverse,
      checkField('xAxis:names', t('panel.objects.chart.showNames'), !spec.xAxis?.hidden, disabled, (isOn) =>
        applyIn(ctx, 'xAxis', { hidden: isOn ? undefined : true }),
      ),
      ...(spec.type === 'radar'
        ? []
        : [
            checkField(
              'xAxis:lines',
              t('panel.objects.chart.categoryLines'),
              spec.xAxis?.lines === true,
              disabled,
              (isOn) => applyIn(ctx, 'xAxis', { lines: isOn ? true : undefined }),
            ),
          ]),
      ...dateFields(ctx),
    ]);
  const lower = isPlaced
    ? valueAxis(ctx, 'xAxis', t('panel.objects.chart.axis.x'), [
        titleField(ctx, 'xTitle', 'axis.xTitle'),
        reverse,
      ])
    : names();
  const first = hasSecond ? 'leftValues' : isPlaced ? 'y' : 'values';
  return [
    formSection(t('panel.objects.chart.axes'), [
      lower,
      valueAxis(ctx, 'yAxis', t(`panel.objects.chart.axis.${first}`), [
        titleField(ctx, 'yTitle', isPlaced && !hasSecond ? 'axis.yTitle' : 'yTitle'),
      ]),
      ...(hasSecond
        ? [valueAxis(ctx, 'y2Axis', t('panel.objects.chart.axis.rightValues'), [titleField(ctx, 'y2Title')])]
        : []),
    ]),
  ];
}

/** What a part of a label is called: a point has two numbers. */
const partLabel = (type: ChartType, part: LabelPart): string =>
  hasPlaces(type) && part !== 'series'
    ? `labelParts.${part === 'category' ? 'x' : 'y'}`
    : `labelParts.${part}`;

/** Whether the chart has labels at its values, at which, and what they say. */
export function labelsSection(ctx: ChartPanelContext): HTMLElement {
  const { spec, data, disabled } = ctx;
  const { labels = {} } = spec;
  const names = seriesNames(ctx).slice(0, spec.type === 'pie' ? 1 : MAX_CHART_SERIES);
  const set = (own: Partial<ChartLabels>): void => applyIn(ctx, 'labels', own);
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
        all.map((part): [LabelPart, string] => [
          part,
          t(`panel.objects.chart.${partLabel(spec.type, part)}`),
        ]),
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
    fields.push(...placeField(ctx, shown, set));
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

/** Where the labels of the series `shown` are, when there is more than one place for them. */
function placeField(
  ctx: ChartPanelContext,
  shown: readonly number[],
  set: (own: Partial<ChartLabels>) => void,
): HTMLElement[] {
  const { spec, disabled } = ctx;
  const all = shown.map((i) => {
    const type = seriesType(spec, i);
    return labelPlaces(type, stackOf(spec, type) !== undefined);
  });
  const places = LABEL_PLACES.filter((place) => all.some((own) => own.includes(place)));
  if (places.length < 2) {
    return [];
  }
  const usual = all.every(([first]) => first === all[0][0]) ? all[0][0] : undefined;
  const now = usual === undefined ? (spec.labels?.place ?? '') : (labelPlaceOf(spec, shown[0]) ?? '');
  const choice = select(
    'chart:labels:place',
    [
      // Bars and lines have their own usual places.
      ...(usual === undefined ? [['', t('panel.objects.chart.auto')] as [string, string]] : []),
      ...places.map((place): [string, string] => [place, t(`panel.objects.chart.labelPlace.${place}`)]),
    ],
    now,
    disabled,
    (value) => set({ place: value === '' || value === usual ? undefined : (value as LabelPlace) }),
  );
  return [formField(t('panel.objects.chart.labelPlace'), choice)];
}

/** The format of labels as the field for it shows it: shares have one of their own, never that of the cells. */
const formatShown = ({ format }: ChartLabels, isShare: boolean): ChartLabels['format'] =>
  isShare && format === undefined ? { ...WHOLE_SHARES, decimals: 1 } : format;
