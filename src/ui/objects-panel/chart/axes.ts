// SPDX-License-Identifier: MIT
/** The axes of a chart in the objects panel (`index.ts`). */
import { t } from '../../../app/i18n';
import { type ChartAxis, MAX_LOG_BASE, WHOLE_SHARES } from '../../../core/workbook/chart/axes';
import {
  hasDates,
  hasPlaces,
  hasShares,
  isRound,
  MAX_CHART_TEXT,
  seriesOn,
} from '../../../core/workbook/sheet/charts';
import { formField, formSection } from '../../dialogs/form-layout';
import { CHART_WORDS, UNIT_NAMES } from '../../chart/words';
import {
  applyIn,
  type ChartPanelContext,
  checkedField,
  checkField,
  fieldGroup,
  fieldPairs,
  formatField,
  input,
  numberField,
  select,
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
    ...(key === 'y2Axis' ||
    spec.type === 'radar' ||
    (key === 'yAxis' && seriesOn(spec, data?.series.length ?? 0, true).length > 0)
      ? []
      : [oppositeField(ctx, key)]),
    // Which way the lower axis runs is said with its title.
    ...(key === 'xAxis' || spec.type === 'radar'
      ? []
      : [
          checkField(
            `${key}:reverse`,
            t('panel.objects.chart.valuesReverse'),
            axis.reverse === true,
            disabled,
            (isOn) => set({ reverse: isOn ? true : undefined }),
          ),
        ]),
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

/** Whether an axis is at the other side of the chart: at the right, or on top. */
const oppositeField = (ctx: ChartPanelContext, key: 'xAxis' | 'yAxis'): HTMLElement =>
  checkField(
    `${key}:opposite`,
    // Bars that lie have their categories at the left.
    t(
      (ctx.spec.type === 'horizontalBar') === (key === 'xAxis')
        ? 'panel.objects.chart.atRight'
        : 'panel.objects.chart.onTop',
    ),
    ctx.spec[key]?.opposite === true,
    ctx.disabled || ctx.spec[key]?.hidden === true,
    (isOn) => applyIn(ctx, key, { opposite: isOn ? true : undefined }),
  );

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
            oppositeField(ctx, 'xAxis'),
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
