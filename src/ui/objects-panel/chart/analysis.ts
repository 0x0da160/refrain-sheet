// SPDX-License-Identifier: MIT
/** The trend lines of the series of a chart, and how far their values may be off, in the objects panel (`index.ts`). */
import { t } from '../../../app/i18n';
import {
  type ChartErrors,
  type ChartTrend,
  ERROR_KINDS,
  type ErrorKind,
  MAX_TREND_ORDER,
  MAX_TREND_PERIOD,
  MAX_TRENDS,
  MIN_TREND_ORDER,
  TREND_KINDS,
  type TrendKind,
} from '../../../core/workbook/chart/analysis';
import {
  LINE_DASHES,
  type LineLook,
  LINE_WIDTH,
  MAX_LINE_WIDTH,
  MIN_LINE_WIDTH,
} from '../../../core/workbook/chart/lines';
import { chartRangesText, firstSheet, readChartRanges } from '../../../core/workbook/chart/ranges';
import {
  chartColor,
  hasExtras,
  hasPlaces,
  isSource,
  MAX_CHART_TEXT,
} from '../../../core/workbook/sheet/charts';
import { textButton } from '../../components/button';
import { formField, formSection } from '../../dialogs/form-layout';
import {
  type ChartPanelContext,
  checkedField,
  checkField,
  fieldGroup,
  fieldPairs,
  folded,
  input,
  numberField,
  paintField,
  select,
  seriesNames,
  tidied,
  withOne,
  withSetting,
} from './fields';

const label = (key: string): string => t(`panel.objects.chart.${key}`);
const ANY = { min: -Number.MAX_VALUE, max: Number.MAX_VALUE };

/** What each kind of trend line can have beside the others. */
const CAN_START: readonly TrendKind[] = ['linear', 'exponential', 'polynomial'];

/** The fields of the trend line number `n` of the series `i`: one that is not there yet when `trend` is undefined. */
function trendFields(
  ctx: ChartPanelContext,
  i: number,
  n: number,
  trend: ChartTrend | undefined,
  put: (trend: ChartTrend | null) => void,
): HTMLElement[] {
  const key = `trend:${i}:${n}`;
  const kind = select(
    `chart:${key}:kind`,
    ['none', ...TREND_KINDS].map((value) => [value, label(`trend.${value}`)]),
    trend?.kind ?? 'none',
    ctx.disabled,
    (value) =>
      put(
        value === 'none'
          ? null
          : {
              // A new one is told from the line of the values by its gaps.
              ...(trend ? { ...trend, order: undefined, period: undefined } : { dash: 'dash' }),
              kind: value as TrendKind,
            },
      ),
  );
  const fields = [formField(label('trend'), kind)];
  if (!trend) {
    return fields;
  }
  const set = (own: Partial<ChartTrend>): void => put(tidied({ ...trend, ...own })!);
  const number = (
    name: 'order' | 'period' | 'forward' | 'backward' | 'start' | 'width',
    limits: { min: number; max: number; isWhole?: boolean },
    usual: number | string,
  ): HTMLElement =>
    numberField(
      ctx,
      `${key}:${name}`,
      label(`trend.${name}`),
      trend[name],
      { ...limits, usual: String(usual) },
      (own) => set({ [name]: own }),
    );
  const check = (name: 'equation' | 'fit'): HTMLElement =>
    checkField(`${key}:${name}`, label(`trend.${name}`), trend[name] === true, ctx.disabled, (isOn) =>
      set({ [name]: isOn ? true : undefined }),
    );
  const isAverage = trend.kind === 'average';
  const name = input('text', `chart:${key}:name`, trend.name ?? '', ctx.disabled, (text) =>
    set({ name: text.trim() === '' ? undefined : text.slice(0, MAX_CHART_TEXT) }),
  );
  name.placeholder = label('auto');
  const dash = select(
    `chart:${key}:dash`,
    ['solid', ...LINE_DASHES].map((value) => [value, label(`dash.${value}`)]),
    trend.dash ?? 'solid',
    ctx.disabled,
    (value) => set({ dash: value === 'solid' ? undefined : (value as LineLook['dash']) }),
  );
  fields.push(
    fieldPairs([
      formField(label('trend.name'), name),
      ...(trend.kind === 'polynomial'
        ? [number('order', { min: MIN_TREND_ORDER, max: MAX_TREND_ORDER, isWhole: true }, MIN_TREND_ORDER)]
        : []),
      ...(isAverage ? [number('period', { min: 2, max: MAX_TREND_PERIOD, isWhole: true }, 2)] : []),
      ...(isAverage
        ? []
        : [number('forward', { ...ANY, min: 0 }, 0), number('backward', { ...ANY, min: 0 }, 0)]),
      ...(CAN_START.includes(trend.kind) ? [number('start', ANY, label('auto'))] : []),
      paintField(
        ctx,
        `${key}:color`,
        label('trend.color'),
        trend.color ?? chartColor(ctx.spec, i),
        label('sameAsSeries'),
        (own) => set({ color: own === 'none' ? undefined : own }),
      ),
      formField(label('dash'), dash),
      number('width', { min: MIN_LINE_WIDTH, max: MAX_LINE_WIDTH }, LINE_WIDTH),
    ]),
    ...(isAverage ? [] : [check('equation'), check('fit')]),
  );
  return fields;
}

/** The trend lines of the series number `i`: one after the other, and a way to more of them. */
function trendsFor(ctx: ChartPanelContext, i: number): HTMLElement[] {
  const all = ctx.spec.trends?.[i] ?? [];
  const put = (n: number, trend: ChartTrend | null): void => {
    const next = [...all.slice(0, n), ...(trend ? [trend] : []), ...all.slice(n + 1)];
    ctx.apply(withSetting(ctx.spec, 'trends', withOne(ctx.spec.trends, i, next.length > 0 ? next : null)));
  };
  const shown = all.length > 0 ? all : [undefined];
  const more = textButton({ label: label('trend.add'), attrs: { 'data-focus-key': `chart:trend:${i}:add` } });
  more.disabled = ctx.disabled;
  more.addEventListener('click', () => put(all.length, { kind: 'linear', dash: 'dash' }));
  return [
    ...shown.flatMap((trend, n) => trendFields(ctx, i, n, trend, (own) => put(n, own))),
    ...(all.length > 0 && all.length < MAX_TRENDS ? [more] : []),
  ];
}

/** The numbers in `text`, with commas between them, or null when it has something else. */
function numbersOf(text: string): number[] | null {
  const parts = text.split(/[,，、]/).map((part) => part.trim());
  const numbers = parts.map(Number);
  return parts.every((part) => part !== '') && numbers.every(Number.isFinite) ? numbers : null;
}

/** The cells, or the numbers, that say how far each value may be off to one side. */
function ownField(
  ctx: ChartPanelContext,
  key: string,
  side: 'plus' | 'minus',
  errors: ChartErrors,
  set: (own: Partial<ChartErrors>) => void,
): HTMLElement {
  const { spec, sheets, disabled } = ctx;
  const own = errors[side];
  const text = isSource(own) ? chartRangesText({ type: spec.type, source: own }, sheets) : own?.join(', ');
  const box = input('text', `chart:${key}:${side}`, text ?? '', disabled, () => {});
  return checkedField(label(`errors.${side}Cells`), box, () => {
    if (box.value.trim() === '') {
      set({ [side]: undefined });
      return null;
    }
    const here =
      (isSource(own) ? own.sheetId : firstSheet(spec)) ?? sheets.find(({ kind }) => kind === 'grid')?.id;
    const ranges = readChartRanges(box.value, sheets, here ?? '');
    const cells = ranges?.length === 1 ? ranges[0] : null;
    const isStrip = cells !== null && (cells.top === cells.bottom || cells.left === cells.right);
    const next = isStrip ? cells : numbersOf(box.value);
    if (next === null) {
      return label('errors.cellsError');
    }
    set({ [side]: next });
    return null;
  });
}

/** How far the values of the series number `i` may be off along one axis. */
function errorFields(ctx: ChartPanelContext, i: number, along: 'x' | undefined): HTMLElement[] {
  const { spec, disabled } = ctx;
  const all = spec.errors?.[i] ?? [];
  const errors = all.find((own) => own.along === along);
  const key = `errors:${i}:${along ?? 'y'}`;
  const put = (own: ChartErrors | null): void => {
    const others = all.filter((one) => one !== errors);
    const next = own
      ? [...others, own].sort((a, b) => Number(a.along === 'x') - Number(b.along === 'x'))
      : others;
    ctx.apply(withSetting(spec, 'errors', withOne(spec.errors, i, next.length > 0 ? next : null)));
  };
  const kind = select(
    `chart:${key}:kind`,
    ['none', ...ERROR_KINDS].map((value) => [value, label(`errors.${value}`)]),
    errors?.kind ?? 'none',
    disabled,
    (value) => {
      if (value === 'none') {
        put(null);
        return;
      }
      const amounts: Partial<Record<ErrorKind, number>> = { fixed: 1, percent: 5, deviation: 1 };
      put(
        tidied({
          along,
          ...errors,
          plus: undefined,
          minus: undefined,
          kind: value as ErrorKind,
          amount: amounts[value as ErrorKind],
        })!,
      );
    },
  );
  const name = hasPlaces(spec.type) ? (along ? 'errors.x' : 'errors.y') : 'errors';
  const fields = [formField(label(name), kind)];
  if (!errors) {
    return fields;
  }
  const set = (own: Partial<ChartErrors>): void => put(tidied({ ...errors, ...own })!);
  const side = select(
    `chart:${key}:side`,
    ['both', 'plus', 'minus'].map((value) => [value, label(`errors.side.${value}`)]),
    errors.side ?? 'both',
    disabled,
    (value) => set({ side: value === 'both' ? undefined : (value as ChartErrors['side']) }),
  );
  return [
    ...fields,
    ...(errors.kind === 'own'
      ? [ownField(ctx, key, 'plus', errors, set), ownField(ctx, key, 'minus', errors, set)]
      : []),
    fieldPairs([
      ...(['fixed', 'percent', 'deviation'].includes(errors.kind)
        ? [
            numberField(
              ctx,
              `${key}:amount`,
              label(`errors.amount.${errors.kind}`),
              errors.amount ?? 1,
              { min: 0, max: Number.MAX_VALUE, usual: '1' },
              (amount) => set({ amount }),
            ),
          ]
        : []),
      formField(label('errors.side'), side),
      paintField(ctx, `${key}:color`, label('errors.color'), errors.color ?? '#595959', undefined, (color) =>
        set({ color }),
      ),
    ]),
    checkField(`${key}:caps`, label('errors.caps'), !errors.noCaps, disabled, (isOn) =>
      set({ noCaps: isOn ? undefined : true }),
    ),
  ];
}

/** The trend lines and errors of each series that can have some. */
export function analysisSection(ctx: ChartPanelContext): HTMLElement[] {
  const names = seriesNames(ctx);
  const own = names.flatMap((name, i) =>
    hasExtras(ctx.spec, names.length, i)
      ? [
          fieldGroup(name, [
            ...trendsFor(ctx, i),
            ...errorFields(ctx, i, undefined),
            ...(hasPlaces(ctx.spec.type) ? errorFields(ctx, i, 'x') : []),
          ]),
        ]
      : [],
  );
  return own.length > 0 ? [formSection(null, [folded('analysis', label('analysis'), own)])] : [];
}
