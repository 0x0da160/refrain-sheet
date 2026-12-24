// SPDX-License-Identifier: MIT
/** The settings of each series of a chart in the objects panel: its color, its type and axis, and its cells. */
import { t } from '../app/i18n';
import { chartRangesText, firstSheet, readChartRanges } from '../core/workbook/chart-ranges';
import {
  chartColor,
  type ChartSpec,
  hasSides,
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
import {
  type ChartPanelContext,
  checkedField,
  fieldPairs,
  input,
  select,
  seriesNames,
} from './objects-panel-chart-fields';

const pairs = (note: string, fields: HTMLElement[]): HTMLElement[] =>
  fields.length === 0 ? [] : [el('p', { className: 'dialog-note', text: note }), fieldPairs(fields)];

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

/** The type of each series, and the side its value axis is at, in charts that can have several. */
function typeFields(ctx: ChartPanelContext, names: readonly string[]): HTMLElement[] {
  const { spec, disabled } = ctx;
  const count = names.length;
  const left = names.filter((_, i) => !onSecondAxis(spec, count, i)).length;
  return names.flatMap((name, i) => {
    const type = (): HTMLElement =>
      select(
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
    return isMixed(spec.type)
      ? [formField(name, type()), formField(t('panel.objects.chart.axisOf', { name }), axis)]
      : [formField(name, axis)];
  });
}

/** The cells with the values of each series, and those that say where its points are, when the chart has some for each. */
function cellFields(ctx: ChartPanelContext, names: readonly string[]): HTMLElement[] {
  const { spec, sheets, disabled } = ctx;
  const field = (i: number, part: 'categories' | 'values', label: string): HTMLElement => {
    const cells = spec.series![i][part];
    const alone: ChartSpec = { type: spec.type, ...(isSource(cells) ? { source: cells } : {}) };
    const here = firstSheet(alone) ?? firstSheet(spec) ?? '';
    const key = part === 'values' ? `chart:cells:${i}` : `chart:places:${i}`;
    const box = input('text', key, chartRangesText(alone, sheets) ?? '', disabled, () => {});
    return checkedField(label, box, () => {
      const ranges = readChartRanges(box.value, sheets, here);
      const own = ranges?.length === 1 ? ranges[0] : null;
      if (!own || (own.top !== own.bottom && own.left !== own.right)) {
        return t('panel.objects.chart.cellsError');
      }
      const series = spec.series!.map((ser, n) => (n === i ? { ...ser, [part]: own } : ser));
      ctx.apply({ ...spec, series });
      return null;
    });
  };
  return names
    .slice(0, spec.series?.length ?? 0)
    .flatMap((name, i) =>
      spec.type === 'scatter'
        ? [
            field(i, 'categories', t('panel.objects.chart.xCells', { name })),
            field(i, 'values', t('panel.objects.chart.yCells', { name })),
          ]
        : [field(i, 'values', name)],
    );
}

/** What can be set for each series; for round charts, the color of each slice. */
export function seriesFields(ctx: ChartPanelContext): HTMLElement[] {
  const names = seriesNames(ctx);
  const { type } = ctx.spec;
  const note = isMixed(type) ? 'seriesTypes' : 'seriesAxes';
  return [
    ...(hasSides(type) ? pairs(t(`panel.objects.chart.${note}`), typeFields(ctx, names)) : []),
    ...pairs(t('panel.objects.chart.seriesCells'), cellFields(ctx, names)),
    ...pairs(t('panel.objects.chart.colors'), colorFields(ctx)),
  ];
}
