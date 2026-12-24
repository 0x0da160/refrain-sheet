// SPDX-License-Identifier: MIT
/** The settings of each series of a chart in the objects panel: its color, its type and axis, and its cells. */
import { t } from '../app/i18n';
import { chartRangesText, firstSheet, readChartRanges } from '../core/workbook/chart-ranges';
import {
  chartColor,
  type ChartSpec,
  isMixed,
  isRound,
  isSource,
  MAX_CHART_SERIES,
  MIXED_TYPES,
  type MixedType,
  onSecondAxis,
  seriesType,
  withSecondAxis,
  withSeriesType,
} from '../core/workbook/sheet-charts';
import { colorField } from './color-picker';
import { formField } from './dialogs/form-layout';
import { el } from './dom';
import { type ChartPanelContext, input, rangeField, select } from './objects-panel-chart-fields';

const pairs = (note: string, fields: HTMLElement[]): HTMLElement[] =>
  fields.length === 0
    ? []
    : [
        el('p', { className: 'dialog-note', text: note }),
        el('div', { className: 'form-grid form-grid-pair' }, fields),
      ];

/** The names of the series, as the chart shows them. */
const seriesNames = ({ data }: ChartPanelContext): string[] =>
  (data?.series ?? []).slice(0, MAX_CHART_SERIES).map((s, i) => s.name || t('chart.series', { n: i + 1 }));

/** One color per series (round charts: per slice), named as the chart names it. */
function colorFields(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data } = ctx;
  if (!data) {
    return [];
  }
  const names = isRound(spec.type)
    ? data.categories
    : data.series.map((s, i) => s.name ?? t('chart.series', { n: i + 1 }));
  return names.slice(0, MAX_CHART_SERIES).map((name, i) => {
    const label = name === '' ? t('chart.series', { n: i + 1 }) : name;
    const box = colorField(null, chartColor(spec, i), label);
    box.dataset.focusKey = `chart:color:${i}`;
    box.disabled = ctx.disabled;
    box.addEventListener('change', () => {
      const colors = Array.from({ length: i + 1 }, (_, n) => chartColor(spec, n));
      colors[i] = box.value.toLowerCase();
      ctx.apply({ ...spec, colors: [...colors, ...(spec.colors?.slice(i + 1) ?? [])] });
    });
    return formField(label, box);
  });
}

/** The type of each series and the side its value axis is at, in charts that can have several. */
function typeFields(ctx: ChartPanelContext, names: readonly string[]): HTMLElement[] {
  const { spec, disabled } = ctx;
  const count = names.length;
  const left = names.filter((_, i) => !onSecondAxis(spec, count, i)).length;
  return names.flatMap((name, i) => {
    const type = select(
      `chart:type:${i}`,
      MIXED_TYPES.map((value) => [value, t(`panel.objects.chart.type.${value}`)]),
      seriesType(spec, i),
      disabled,
      (value) => ctx.apply(withSeriesType(spec, count, i, value as MixedType)),
    );
    const isRight = onSecondAxis(spec, count, i);
    const axis = select(
      `chart:axis:${i}`,
      [
        ['left', t('panel.objects.chart.axis.left')],
        ['right', t('panel.objects.chart.axis.right')],
      ],
      isRight ? 'right' : 'left',
      // The axis at the left always has one.
      disabled || (!isRight && left === 1),
      (value) => ctx.apply(withSecondAxis(spec, count, i, value === 'right')),
    );
    return [formField(name, type), formField(t('panel.objects.chart.axisOf', { name }), axis)];
  });
}

/** The cells with the values of each series, when the chart has some for each. */
function cellFields(ctx: ChartPanelContext, names: readonly string[]): HTMLElement[] {
  const { spec, sheets, disabled } = ctx;
  return (spec.series ?? []).slice(0, names.length).map(({ values }, i) => {
    const alone: ChartSpec = { type: spec.type, ...(isSource(values) ? { source: values } : {}) };
    const here = firstSheet(alone) ?? firstSheet(spec) ?? '';
    const box = input('text', `chart:cells:${i}`, chartRangesText(alone, sheets) ?? '', disabled, () => {});
    return rangeField(names[i], box, () => {
      const ranges = readChartRanges(box.value, sheets, here);
      const own = ranges?.length === 1 ? ranges[0] : null;
      if (!own || (own.top !== own.bottom && own.left !== own.right)) {
        return t('panel.objects.chart.cellsError');
      }
      const series = spec.series!.map((ser, n) => (n === i ? { ...ser, values: own } : ser));
      ctx.apply({ ...spec, series });
      return null;
    });
  });
}

/** What can be set for each series; for round charts, the color of each slice. */
export function seriesFields(ctx: ChartPanelContext): HTMLElement[] {
  const names = seriesNames(ctx);
  return [
    ...(isMixed(ctx.spec.type) ? pairs(t('panel.objects.chart.seriesTypes'), typeFields(ctx, names)) : []),
    ...pairs(t('panel.objects.chart.seriesCells'), cellFields(ctx, names)),
    ...pairs(t('panel.objects.chart.colors'), colorFields(ctx)),
  ];
}
