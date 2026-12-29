// SPDX-License-Identifier: MIT
/**
 * The chart settings in the objects panel (`index.ts`): the chart's
 * type, the worksheet and ranges it shows, whether series run down the
 * columns or across the rows and are stacked, its title and legend, what each
 * series has of its own (`series.ts`, and for lines
 * `lines.ts`), its axes (`axes.ts`) and labels (`labels.ts`), and, folded, how
 * its marks and its card look (`looks.ts`), its trend lines and errors
 * (`analysis.ts`) and what single values have (`points.ts`).
 * Each change hands the whole new chart to `apply`, one undoable step
 * through the panel.
 */
import { t } from '../../../app/i18n';
import { chartRangesText, firstSheet, readChartRanges } from '../../../core/workbook/chart/ranges';
import { chartDataToRows } from '../../../core/workbook/chart/data';
import {
  CHART_LEGENDS,
  CHART_STACKS,
  CHART_TYPES,
  type ChartSpec,
  type ChartType,
  canStack,
  hasPlaces,
  without,
} from '../../../core/workbook/sheet/charts';
import { formField, formSection } from '../../dialogs/form-layout';
import { el } from '../../dom';
import { textButton } from '../../components/button';
import { analysisSection } from './analysis';
import { axesSection, titleField } from './axes';
import {
  type ChartPanelContext,
  checkedField,
  checkField,
  input,
  select,
  tidied,
  withSetting,
} from './fields';
import { labelsSection } from './labels';
import { linesSection } from './lines';
import { cardFold, legendFields, marksFold, tableFields } from './looks';
import { pointSection } from './points';
import { seriesFields } from './series';

/** `spec` with the cells `own` in place of the cells or the data it has. */
function withCells(spec: ChartSpec, own: Pick<ChartSpec, 'source' | 'series'>): ChartSpec {
  const rest = without(spec, 'source', 'series', 'data');
  return { ...(own.source ? rest : without(rest, 'seriesInRows')), ...own };
}

/**
 * The chart as one of `type`. The first of several ranges says where points
 * are, and in other charts it is a series like the others when it has numbers,
 * as it is within one range.
 */
function retyped({ spec, sheets, ofRanges }: ChartPanelContext, type: ChartType): ChartSpec {
  const next = { ...spec, type };
  const text = spec.series ? chartRangesText(spec, sheets) : null;
  // Bubbles have their sizes beside their values, which another chart has as values.
  const isAlike = hasPlaces(type) === hasPlaces(spec.type) && type !== 'bubble' && spec.type !== 'bubble';
  if (text === null || isAlike) {
    return next;
  }
  const ranges = readChartRanges(text, sheets, firstSheet(spec) ?? '');
  const own = ranges && ofRanges(ranges, type);
  return own ? withCells(next, own) : next;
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
    const own = ranges && ctx.ofRanges(ranges, spec.type);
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
    checkedField(t('panel.objects.chart.range'), range, pointAt),
    ...(!isKept && shown === null
      ? [el('p', { className: 'dialog-note', text: t('panel.objects.chart.apart') })]
      : []),
    formField(t('panel.objects.chart.series'), series),
  ];
  if (isKept) {
    fields.push(...keptDataFields(ctx));
  } else {
    fields.push(
      checkField('shownOnly', t('panel.objects.chart.shownOnly'), spec.shownOnly === true, disabled, (isOn) =>
        ctx.apply(withSetting(spec, 'shownOnly', isOn ? true : undefined)),
      ),
    );
  }
  return fields;
}

/**
 * The data a chart keeps (its worksheet was deleted, or it was pasted from
 * another file), editable as tab-separated text, and the way back to cells.
 */
function keptDataFields(ctx: ChartPanelContext): HTMLElement[] {
  const { data, type } = ctx.spec;
  const rows = data ? chartDataToRows(data, type, (n) => t('chart.series', { n })) : [];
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
    formField(
      t(
        `panel.objects.chart.${type === 'bubble' ? 'dataOfBubbles' : hasPlaces(type) ? 'dataOfPoints' : 'data'}`,
      ),
      text,
    ),
    toSheet,
  ];
}

export function chartSections(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, disabled } = ctx;
  const type = select(
    'chart:type',
    CHART_TYPES.map((value): [string, string] => [value, t(`panel.objects.chart.type.${value}`)]),
    spec.type,
    disabled,
    (value) => ctx.apply(retyped(ctx, value as ChartType)),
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
    disabled || !canStack(spec.type),
    (value) => {
      const next = withSetting(
        spec,
        'stacked',
        value === 'none' ? undefined : (value as ChartSpec['stacked']),
      );
      // Bars in a stack are on each other, and those side by side are not.
      ctx.apply(withSetting(next, 'bars', tidied({ ...spec.bars, overlap: undefined })));
    },
  );
  return [
    formSection(t('panel.objects.chart'), [
      formField(t('panel.objects.chart.type'), type),
      formField(t('panel.objects.chart.stacked'), stacked),
      ...dataFields(ctx),
      titleField(ctx, 'title'),
      formField(t('panel.objects.chart.legend'), legend),
      ...legendFields(ctx),
      ...tableFields(ctx),
      ...seriesFields(ctx),
      ...marksFold(ctx),
      cardFold(ctx),
    ]),
    ...linesSection(ctx),
    ...axesSection(ctx),
    labelsSection(ctx),
    ...analysisSection(ctx),
    ...pointSection(ctx),
  ];
}
