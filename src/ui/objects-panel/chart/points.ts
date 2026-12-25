// SPDX-License-Identifier: MIT
/** What a single value of a chart has of its own, its color and its label, in the objects panel (`index.ts`). */
import { t } from '../../../app/i18n';
import type { ChartPoint } from '../../../core/workbook/chart/looks';
import {
  colorsCategories,
  labelPartsOf,
  MAX_CHART_TEXT,
  paintOf,
  pointOf,
} from '../../../core/workbook/sheet/charts';
import { formField, formSection } from '../../dialogs/form-layout';
import { el } from '../../dom';
import {
  type ChartPanelContext,
  folded,
  input,
  paintField,
  select,
  seriesNames,
  tidied,
  withOne,
  withSetting,
} from './fields';

const label = (key: string): string => t(`panel.objects.chart.${key}`);

/** The value that the fields are for; the panel is drawn again after each change. */
const chosen = { series: 0, at: 0 };

/** The fields for the chosen value; `redraw` shows those of another one. */
function fields(ctx: ChartPanelContext, redraw: () => void): HTMLElement[] {
  const { spec, data, disabled } = ctx;
  // A pie shows its first series only.
  const names = seriesNames(ctx).slice(0, spec.type === 'pie' ? 1 : undefined);
  const categories = data?.categories ?? [];
  const series = Math.min(chosen.series, names.length - 1);
  const at = Math.min(chosen.at, categories.length - 1);
  const choice = (key: 'series' | 'at', texts: readonly string[], now: number): HTMLSelectElement =>
    select(
      `chart:point:${key}`,
      texts.map((text, i) => [String(i), text || String(i + 1)]),
      String(now),
      false,
      (value) => {
        chosen[key] = Number(value);
        redraw();
      },
    );
  const own = pointOf(spec, series, at);
  const put = (change: Partial<ChartPoint>): void => {
    const next = tidied({ color: own?.color, label: own?.label, ...change });
    const others = (spec.points?.[series] ?? []).filter((point) => point.at !== at);
    const all = [...others, ...(next ? [{ at, ...next }] : [])].sort((a, b) => a.at - b.at);
    ctx.apply(withSetting(spec, 'points', withOne(spec.points, series, all.length > 0 ? all : null)));
  };
  const hasLabel = labelPartsOf(spec, series).length > 0;
  const text = typeof own?.label === 'string' ? own.label : null;
  const says = own?.label === undefined ? 'usual' : text !== null ? 'text' : own.label ? 'shown' : 'hidden';
  const labelChoice = select(
    'chart:point:label',
    [
      ['usual', label(hasLabel ? 'point.asSeries' : 'point.none')],
      // The other of the two, whichever the series has.
      hasLabel ? ['hidden', label('point.none')] : ['shown', label('point.shown')],
      ['text', label('point.text')],
    ],
    says,
    disabled,
    (value) =>
      put({
        label: { usual: undefined, hidden: false, shown: true, text: categories[at] || label('point.text') }[
          value
        ],
      }),
  );
  const words = input('text', 'chart:point:text', text ?? '', disabled, (value) =>
    put({ label: value.trim() === '' ? undefined : value }),
  );
  words.maxLength = MAX_CHART_TEXT;
  return [
    ...(names.length > 1 ? [formField(label('point.series'), choice('series', names, series))] : []),
    formField(label('point.value'), choice('at', categories, at)),
    // Slices have their colors with those of the others.
    ...(colorsCategories(spec, names.length)
      ? []
      : [
          paintField(
            ctx,
            'point:color',
            label('point.color'),
            own?.color ?? paintOf(spec, names.length, series),
            label('sameAsSeries'),
            (color) => put({ color: color === 'none' ? undefined : color }),
          ),
        ]),
    formField(label('point.label'), labelChoice),
    ...(text === null ? [] : [formField(label('point.words'), words)]),
  ];
}

/** The settings of one value, which is chosen here. */
export function pointSection(ctx: ChartPanelContext): HTMLElement[] {
  if (!ctx.data || ctx.data.series.length === 0 || ctx.data.categories.length === 0) {
    return [];
  }
  const all = el('div', { className: 'form-section' });
  const redraw = (): void => {
    const key = (document.activeElement as HTMLElement | null)?.dataset.focusKey;
    all.replaceChildren(...fields(ctx, redraw));
    if (key) all.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.focus();
  };
  redraw();
  return [formSection(null, [folded('point', label('point'), [all])])];
}
