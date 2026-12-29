// SPDX-License-Identifier: MIT
/**
 * How the marks of a chart are drawn, its names in the legend, and its card,
 * in the objects panel (`index.ts`).
 */
import { t } from '../../../app/i18n';
import { DOWN_COLOR, UP_COLOR } from '../../../core/workbook/chart/analysis';
import {
  CHART_BLANKS,
  type ChartCard,
  type ChartTable,
  HEADING_SIZE,
  MAX_APART,
  MAX_BAR_GAP,
  MAX_BUBBLE_SCALE,
  MAX_HOLE,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  TEXT_SIZE,
} from '../../../core/workbook/chart/looks';
import {
  type ChartSpec,
  clearness,
  hasLines,
  hasTable,
  isBar,
  isMixed,
  isRound,
  legendCount,
  MAX_CHART_SERIES,
  seriesType,
  trendsOf,
  usualClearness,
} from '../../../core/workbook/sheet/charts';
import { CHART_WORDS } from '../../chart/words';
import { formField } from '../../dialogs/form-layout';
import {
  applyIn,
  type ChartPanelContext,
  checkField,
  fieldGroup,
  fieldPairs,
  folded,
  numberField,
  paintField,
  select,
  seriesNames,
  someOf,
  tidied,
  withSetting,
} from './fields';

const label = (key: string): string => t(`panel.objects.chart.${key}`);
const flagField = (
  ctx: ChartPanelContext,
  key: 'depth' | 'filled' | 'varied' | 'legendAlways',
): HTMLElement =>
  checkField(key, label(key), ctx.spec[key] === true, ctx.disabled, (isOn) =>
    ctx.apply(withSetting(ctx.spec, key, isOn ? true : undefined)),
  );

function barFields(ctx: ChartPanelContext, count: number): HTMLElement[] {
  const { bars } = ctx.spec;
  const field = (key: 'gap' | 'overlap', min: number, max: number): HTMLElement =>
    numberField(
      ctx,
      `bars:${key}`,
      label(`bars.${key}`),
      bars?.[key],
      { min, max, usual: label('auto') },
      (n) => applyIn(ctx, 'bars', { [key]: n }),
    );
  return [
    fieldPairs([field('gap', 0, MAX_BAR_GAP), field('overlap', -100, 100)]),
    ...(count === 1 ? [flagField(ctx, 'varied')] : []),
  ];
}

function sliceFields(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data } = ctx;
  const { start, hole, apart } = spec.slices ?? {};
  const names = (data?.categories ?? []).slice(0, MAX_CHART_SERIES);
  const moved = (n: number, by: number | undefined): void => {
    const next = names.map((_, i) => (i === n ? (by ?? 0) : (apart?.[i] ?? 0)));
    applyIn(ctx, 'slices', { apart: next.some((own) => own > 0) ? next : undefined });
  };
  return [
    fieldPairs([
      numberField(ctx, 'slices:start', label('slices.start'), start, { min: 0, max: 360, usual: '0' }, (n) =>
        applyIn(ctx, 'slices', { start: n || undefined }),
      ),
      ...(spec.type === 'doughnut'
        ? [
            numberField(
              ctx,
              'slices:hole',
              label('slices.hole'),
              hole,
              { min: 1, max: MAX_HOLE, usual: label('auto') },
              (n) => applyIn(ctx, 'slices', { hole: n }),
            ),
          ]
        : []),
    ]),
    fieldGroup(label('slices.apart'), [
      fieldPairs(
        names.map((name, i) =>
          numberField(
            ctx,
            `slices:apart:${i}`,
            name || CHART_WORDS.series(i + 1),
            apart?.[i] || undefined,
            { min: 0, max: MAX_APART, usual: '0' },
            (by) => moved(i, by),
          ),
        ),
      ),
    ]),
  ];
}

const bubbleFields = (ctx: ChartPanelContext): HTMLElement[] => [
  numberField(
    ctx,
    'bubbles:scale',
    label('bubbles.scale'),
    ctx.spec.bubbles?.scale,
    { min: 1, max: MAX_BUBBLE_SCALE, usual: '100' },
    (scale) => applyIn(ctx, 'bubbles', { scale }),
  ),
  checkField(
    'bubbles:byWidth',
    label('bubbles.byWidth'),
    ctx.spec.bubbles?.byWidth === true,
    ctx.disabled,
    (isOn) => applyIn(ctx, 'bubbles', { byWidth: isOn ? true : undefined }),
  ),
];

/** What lines do where a value is missing. */
function blanksField(ctx: ChartPanelContext): HTMLElement {
  const { spec, disabled } = ctx;
  const choice = select(
    'chart:blanks',
    CHART_BLANKS.map((value) => [value, label(`blanks.${value}`)]),
    spec.blanks ?? 'gap',
    disabled,
    (value) =>
      ctx.apply(withSetting(spec, 'blanks', value === 'gap' ? undefined : (value as ChartSpec['blanks']))),
  );
  return formField(label('blanks'), choice);
}

/** The lines and bars between the lines of a chart. */
function linkFields(ctx: ChartPanelContext): HTMLElement[] {
  const { links } = ctx.spec;
  const check = (key: 'drop' | 'highLow' | 'upDown'): HTMLElement =>
    checkField(`links:${key}`, label(`links.${key}`), links?.[key] === true, ctx.disabled, (isOn) =>
      applyIn(ctx, 'links', {
        [key]: isOn ? true : undefined,
        ...(key === 'upDown' && !isOn ? { up: undefined, down: undefined } : {}),
      }),
    );
  const color = (key: 'up' | 'down', usual: string): HTMLElement =>
    paintField(ctx, `links:${key}`, label(`links.${key}`), links?.[key] ?? usual, undefined, (own) =>
      applyIn(ctx, 'links', { [key]: own }),
    );
  return [
    check('drop'),
    check('highLow'),
    check('upDown'),
    ...(links?.upDown ? [fieldPairs([color('up', UP_COLOR), color('down', DOWN_COLOR)])] : []),
  ];
}

/** How the bars, slices, bubbles, areas and lines are drawn. */
export function marksFold(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data } = ctx;
  const count = data?.series.length ?? 0;
  const types = Array.from({ length: count }, (_, i) => seriesType(spec, i));
  const clear = types.find((type) => usualClearness(spec, type) > 0);
  const fields = [
    ...(isBar(spec.type) || spec.type === 'pie' ? [flagField(ctx, 'depth')] : []),
    ...(types.some(isBar) ? barFields(ctx, count) : []),
    ...(isRound(spec.type) ? sliceFields(ctx) : []),
    ...(spec.type === 'bubble' ? bubbleFields(ctx) : []),
    ...(spec.type === 'radar' ? [flagField(ctx, 'filled')] : []),
    ...(clear
      ? [
          numberField(
            ctx,
            'clear',
            label('clear'),
            spec.clear,
            { min: 0, max: 100, usual: String(clearness({ ...spec, clear: undefined }, clear)) },
            (own) => ctx.apply(withSetting(spec, 'clear', own)),
          ),
        ]
      : []),
    ...(hasLines(spec, count) ? [blanksField(ctx)] : []),
    ...(isMixed(spec.type) && types.some((type) => type === 'line' || type === 'area')
      ? linkFields(ctx)
      : []),
  ];
  return fields.length > 0 ? [folded('marks', label('marks'), fields)] : [];
}

/** Which names the legend has. */
export function legendFields(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, data, disabled } = ctx;
  const series = seriesNames(ctx);
  const count = legendCount(spec, series.length, data?.categories.length ?? 0);
  if (spec.legend === 'none' || count === 0) {
    return [];
  }
  if (count === 1) {
    return [flagField(ctx, 'legendAlways')];
  }
  const trends = trendsOf(spec, series.length).map(
    ({ trend, index }) => trend.name ?? CHART_WORDS.trend(trend.kind, series[index]),
  );
  const names = count === series.length + trends.length ? [...series, ...trends] : (data?.categories ?? []);
  const all = names.slice(0, MAX_CHART_SERIES).map((name, i): [number, string] => [i, name]);
  const isListed = ([i]: [number, string]): boolean => !spec.unlisted?.includes(i);
  return [
    folded('legend', label('legendNames'), [
      someOf(
        'legend',
        label('legendNames'),
        all,
        all.filter(isListed).map(([i]) => i),
        disabled,
        (listed) => {
          const left = [
            ...all.flatMap(([i]) => (listed.includes(i) ? [] : [i])),
            ...(spec.unlisted ?? []).filter((i) => i >= all.length),
          ];
          ctx.apply(withSetting(spec, 'unlisted', left.length > 0 ? left : undefined));
        },
        true,
      ),
    ]),
  ];
}

/** The values as a table below the plot. */
export function tableFields(ctx: ChartPanelContext): HTMLElement[] {
  const { spec, disabled } = ctx;
  if (!hasTable({ type: spec.type, table: {} })) {
    return [];
  }
  const { table } = spec;
  const put = (own: ChartTable | undefined): void => ctx.apply(withSetting(spec, 'table', own));
  const lines = { rows: true, columns: true, outline: true } as const;
  return [
    checkField('table', label('table'), table !== undefined, disabled, (isOn) =>
      put(isOn ? { ...lines, keys: true } : undefined),
    ),
    ...(table
      ? [
          checkField('table:keys', label('table.keys'), table.keys === true, disabled, (isOn) =>
            put(tidied({ ...table, keys: isOn ? true : undefined }) ?? {}),
          ),
        ]
      : []),
  ];
}

/** The card of a chart without colors of its own. */
const USUAL = { fill: '#ffffff', line: '#d0d0d0', plot: 'none', ink: '#595959' } as const;

/** The colors behind and around the chart, and its texts. */
export function cardFold(ctx: ChartPanelContext): HTMLElement {
  const { card } = ctx.spec;
  const set = (own: ChartCard): void => applyIn(ctx, 'card', own);
  const color = (key: keyof typeof USUAL, none?: string): HTMLElement =>
    paintField(ctx, `card:${key}`, label(`card.${key}`), card?.[key] ?? USUAL[key], none, (own) => {
      const more = key === 'fill' ? 'cardFill' : key === 'plot' ? 'plotFill' : null;
      const spec = more ? withSetting(ctx.spec, more, undefined) : ctx.spec;
      applyIn({ ...ctx, spec }, 'card', { [key]: own === USUAL[key] ? undefined : own });
    });
  const size = (key: 'text' | 'heading', usual: number): HTMLElement =>
    numberField(
      ctx,
      `card:${key}`,
      label(`card.${key}`),
      card?.[key] ?? usual,
      { min: MIN_TEXT_SIZE, max: MAX_TEXT_SIZE, usual: String(usual) },
      (own) => set({ [key]: own === usual ? undefined : own }),
    );
  const [noFill, noLine] = [t('panel.objects.fill.none'), t('panel.objects.stroke.none')];
  return folded('card', label('card'), [
    fieldPairs([
      color('fill', noFill),
      color('plot', noFill),
      color('line', noLine),
      color('ink'),
      size('heading', HEADING_SIZE),
      size('text', TEXT_SIZE),
    ]),
  ]);
}
