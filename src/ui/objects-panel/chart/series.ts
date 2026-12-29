// SPDX-License-Identifier: MIT
/** The settings of each series of a chart in the objects panel: its color, its type and axis, and its cells. */
import { t } from '../../../app/i18n';
import { chartRangesText, firstSheet, readChartRanges } from '../../../core/workbook/chart/ranges';
import {
  chartColor,
  type ChartSpec,
  colorsCategories,
  hasPlaces,
  hasSides,
  isFilled,
  isLined,
  isMixed,
  isSource,
  MAX_CHART_SERIES,
  MIXED_TYPES,
  type MixedType,
  onSecondAxis,
  paintOf,
  seriesType,
  withSecondAxis,
  withSeriesType,
} from '../../../core/workbook/sheet/charts';
import { formField } from '../../dialogs/form-layout';
import { el } from '../../dom';
import {
  type ChartPanelContext,
  checkedField,
  fieldPairs,
  input,
  paintField,
  select,
  seriesNames,
  withOne,
  withSetting,
} from './fields';

const pairs = (note: string, fields: HTMLElement[]): HTMLElement[] =>
  fields.length === 0 ? [] : [el('p', { className: 'dialog-note', text: note }), fieldPairs(fields)];

/** One color per series (round charts: per slice), named as the chart names it. */
function colorFields(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data } = ctx;
  if (!data) {
    return [];
  }
  const count = data.series.length;
  const names = colorsCategories(spec, count)
    ? data.categories
    : data.series.map((s, i) => s.name ?? t('chart.series', { n: i + 1 }));
  return names.slice(0, MAX_CHART_SERIES).map((name, i) => {
    const label = name === '' ? t('chart.series', { n: i + 1 }) : name;
    const isLine = isLined(seriesType(spec, i)) && !isFilled(spec);
    // What is not filled keeps its place, as the lower bars of steps do.
    const none = isLine ? undefined : t('panel.objects.fill.none');
    return paintField(ctx, `color:${i}`, label, paintOf(spec, count, i), none, (color) => {
      const unpainted = [
        ...(spec.unpainted ?? []).filter((own) => own !== i),
        ...(color === 'none' ? [i] : []),
      ].sort((a, b) => a - b);
      const plain = withSetting(spec, 'fills', withOne(spec.fills, i, null));
      const next = withSetting(plain, 'unpainted', unpainted.length > 0 ? unpainted : undefined);
      if (color === 'none') {
        ctx.apply(next);
        return;
      }
      const colors = Array.from({ length: i + 1 }, (_, n) => chartColor(spec, n));
      colors[i] = color;
      ctx.apply({ ...next, colors: [...colors, ...(spec.colors?.slice(i + 1) ?? [])] });
    });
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
  const field = (i: number, part: 'categories' | 'values' | 'sizes', label: string): HTMLElement => {
    const cells = spec.series![i][part];
    const alone: ChartSpec = { type: spec.type, ...(isSource(cells) ? { source: cells } : {}) };
    const here = firstSheet(alone) ?? firstSheet(spec) ?? '';
    const key = `chart:${{ values: 'cells', categories: 'places', sizes: 'sizes' }[part]}:${i}`;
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
      hasPlaces(spec.type)
        ? [
            field(i, 'categories', t('panel.objects.chart.xCells', { name })),
            field(i, 'values', t('panel.objects.chart.yCells', { name })),
            ...(spec.type === 'bubble'
              ? [field(i, 'sizes', t('panel.objects.chart.sizeCells', { name }))]
              : []),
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
