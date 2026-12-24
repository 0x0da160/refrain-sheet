// SPDX-License-Identifier: MIT
/**
 * The chart settings in the objects panel (`objects-panel.ts`): the chart's
 * type, the worksheet and ranges it shows, whether series run down the
 * columns or across the rows and are stacked, its titles, legend and data
 * labels, and what each series has of its own (`objects-panel-chart-series.ts`).
 * Each change hands the whole new chart to `apply`, one undoable step
 * through the panel.
 */
import { t } from '../app/i18n';
import { chartRangesText, firstSheet, readChartRanges } from '../core/workbook/chart-ranges';
import {
  CHART_LEGENDS,
  CHART_STACKS,
  CHART_TYPES,
  chartDataToRows,
  isRound,
  MAX_CHART_TEXT,
  seriesOn,
  type ChartSpec,
  without,
} from '../core/workbook/sheet-charts';
import { formCheck, formField, formSection } from './dialogs/form-layout';
import { el } from './dom';
import { textButton } from './components/button';
import { type ChartPanelContext, input, rangeField, select, withSetting } from './objects-panel-chart-fields';
import { seriesFields } from './objects-panel-chart-series';

/** `spec` with the cells `own` in place of the cells or the data it has. */
function withCells(spec: ChartSpec, own: Pick<ChartSpec, 'source' | 'series'>): ChartSpec {
  const rest = without(spec, 'source', 'series', 'data');
  return { ...(own.source ? rest : without(rest, 'seriesInRows')), ...own };
}

/** The worksheet and ranges: picking both points the chart at those cells (again). */
function dataFields(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, disabled } = ctx;
  const grids = ctx.sheets.filter((sheet) => sheet.kind === 'grid');
  const { source } = spec;
  const here = firstSheet(spec);
  const shown = chartRangesText(spec, ctx.sheets);
  const isKept = here === null;
  const range = input('text', 'chart:range', isKept ? '' : (shown ?? ''), disabled, () => {});
  const sheet = select(
    'chart:sheet',
    [
      ...(isKept ? [['', t('panel.objects.chart.kept')] as [string, string]] : []),
      ...grids.map((s): [string, string] => [s.id, s.name]),
    ],
    here ?? '',
    disabled,
    () => range.value.trim() !== '' && range.dispatchEvent(new Event('change')),
  );
  const pointAt = (): string | null => {
    if (sheet.value === '' || range.value.trim() === '') {
      return null;
    }
    const ranges = readChartRanges(range.value, grids, sheet.value);
    const own = ranges && ctx.ofRanges(ranges);
    if (own) ctx.apply(withCells(spec, own));
    return own ? null : t('panel.objects.chart.rangeError');
  };
  const series = select(
    'chart:seriesInRows',
    [
      ['columns', t('panel.objects.chart.seriesInColumns')],
      ['rows', t('panel.objects.chart.seriesInRows')],
    ],
    spec.seriesInRows ? 'rows' : 'columns',
    disabled || !source,
    (value) => ctx.apply(withSetting(spec, 'seriesInRows', value === 'rows' ? true : undefined)),
  );
  const fields = [
    formField(t('panel.objects.chart.sheet'), sheet),
    rangeField(t('panel.objects.chart.range'), range, pointAt),
    ...(!isKept && shown === null
      ? [el('p', { className: 'dialog-note', text: t('panel.objects.chart.apart') })]
      : []),
    formField(t('panel.objects.chart.series'), series),
  ];
  if (isKept) {
    fields.push(...keptDataFields(ctx));
  }
  return fields;
}

/**
 * The data a chart keeps (its worksheet was deleted, or it was pasted from
 * another file), editable as tab-separated text, and the way back to cells.
 */
function keptDataFields(ctx: ChartPanelContext): HTMLElement[] {
  const rows = ctx.spec.data ? chartDataToRows(ctx.spec.data, (n) => t('chart.series', { n })) : [];
  const text = el('textarea', {
    className: 'objects-chart-data',
    attrs: { rows: '5', spellcheck: 'false', wrap: 'off', 'data-focus-key': 'chart:data' },
  }) as HTMLTextAreaElement;
  text.value = rows.map((row) => row.join('\t')).join('\n');
  text.disabled = ctx.disabled;
  text.addEventListener('change', () =>
    ctx.editData(text.value.split(/\r?\n/).map((line) => line.split('\t'))),
  );
  const toSheet = textButton({
    label: t('panel.objects.chart.dataToSheet'),
    attrs: { 'data-focus-key': 'chart:dataToSheet' },
  });
  toSheet.disabled = ctx.disabled;
  toSheet.addEventListener('click', () => ctx.dataToSheet());
  return [
    el('p', { className: 'dialog-note', text: t('panel.objects.chart.keptNote') }),
    formField(t('panel.objects.chart.data'), text),
    toSheet,
  ];
}

function textField(
  ctx: ChartPanelContext,
  key: 'title' | 'xTitle' | 'yTitle' | 'y2Title',
  disabled: boolean,
): HTMLElement {
  const box = input('text', `chart:${key}`, ctx.spec[key] ?? '', disabled, (value) =>
    ctx.apply(withSetting(ctx.spec, key, value.trim() === '' ? undefined : value.slice(0, MAX_CHART_TEXT))),
  );
  box.maxLength = MAX_CHART_TEXT;
  return formField(t(`panel.objects.chart.${key}`), box);
}

function checkField(ctx: ChartPanelContext, key: 'reverse' | 'dataLabels', disabled: boolean): HTMLElement {
  const box = el('input', {
    attrs: { type: 'checkbox', 'data-focus-key': `chart:${key}` },
  }) as HTMLInputElement;
  box.checked = ctx.spec[key] === true;
  box.disabled = disabled;
  box.addEventListener('change', () => ctx.apply(withSetting(ctx.spec, key, box.checked ? true : undefined)));
  return formCheck(box, t(`panel.objects.chart.${key}`));
}

export function chartSection(ctx: ChartPanelContext): HTMLElement {
  const { spec, disabled } = ctx;
  const type = select(
    'chart:type',
    CHART_TYPES.map((value): [string, string] => [value, t(`panel.objects.chart.type.${value}`)]),
    spec.type,
    disabled,
    (value) => ctx.apply({ ...spec, type: value as ChartSpec['type'] }),
  );
  const legend = select(
    'chart:legend',
    CHART_LEGENDS.map((value): [string, string] => [value, t(`panel.objects.chart.legend.${value}`)]),
    spec.legend ?? 'right',
    disabled,
    (value) =>
      ctx.apply(withSetting(spec, 'legend', value === 'right' ? undefined : (value as ChartSpec['legend']))),
  );
  const stacked = select(
    'chart:stacked',
    ['none', ...CHART_STACKS].map((value) => [value, t(`panel.objects.chart.stacked.${value}`)]),
    spec.stacked ?? 'none',
    disabled || isRound(spec.type),
    (value) =>
      ctx.apply(withSetting(spec, 'stacked', value === 'none' ? undefined : (value as ChartSpec['stacked']))),
  );
  const count = ctx.data?.series.length ?? 0;
  const hasSecond = seriesOn(spec, count, true).length > 0;
  return formSection(t('panel.objects.chart'), [
    formField(t('panel.objects.chart.type'), type),
    formField(t('panel.objects.chart.stacked'), stacked),
    ...dataFields(ctx),
    textField(ctx, 'title', disabled),
    el('div', { className: 'form-grid form-grid-pair' }, [
      textField(ctx, 'xTitle', disabled || isRound(spec.type)),
      textField(ctx, 'yTitle', disabled || isRound(spec.type)),
      ...(hasSecond ? [textField(ctx, 'y2Title', disabled)] : []),
    ]),
    checkField(ctx, 'reverse', disabled || isRound(spec.type)),
    formField(t('panel.objects.chart.legend'), legend),
    checkField(ctx, 'dataLabels', disabled),
    ...seriesFields(ctx),
  ]);
}
