// SPDX-License-Identifier: MIT
/** How each line of a chart looks, in the objects panel (`index.ts`). */
import { t } from '../../../app/i18n';
import {
  type LineLook,
  LINE_DASHES,
  LINE_WIDTH,
  lineOf,
  MARKERS,
  MAX_LINE_WIDTH,
  MIN_LINE_WIDTH,
  linesFor,
} from '../../../core/workbook/chart/lines';
import { isFilled, isLined, MAX_CHART_SERIES, seriesType } from '../../../core/workbook/sheet/charts';
import { formField, formSection } from '../../dialogs/form-layout';
import {
  type ChartPanelContext,
  checkedField,
  checkField,
  fieldGroup,
  fieldPairs,
  input,
  select,
  seriesNames,
  withSetting,
} from './fields';

/** The fields of the line number `i`, under its name. */
function lineFields(ctx: ChartPanelContext, name: string, i: number): HTMLElement {
  const { spec, disabled } = ctx;
  const look = lineOf(spec, i);
  const set = (own: LineLook): void => {
    const lines = Array.from({ length: MAX_CHART_SERIES }, (_, n) => lineOf(spec, n));
    lines[i] = { ...look, ...own };
    ctx.apply(withSetting(spec, 'lines', linesFor(spec.type, lines)));
  };
  const dash = select(
    `chart:line:${i}:dash`,
    ['solid', ...LINE_DASHES, 'none'].map((value) => [value, t(`panel.objects.chart.dash.${value}`)]),
    look.dash ?? 'solid',
    disabled,
    (value) => set({ dash: value === 'solid' ? undefined : (value as LineLook['dash']) }),
  );
  const width = input(
    'number',
    `chart:line:${i}:width`,
    String(look.width ?? LINE_WIDTH),
    disabled || look.dash === 'none',
    () => {},
  );
  width.step = 'any';
  const marker = select(
    `chart:line:${i}:marker`,
    [...MARKERS, 'none'].map((value) => [value, t(`panel.objects.chart.marker.${value}`)]),
    look.marker ?? 'circle',
    disabled,
    (value) => set({ marker: value === 'circle' ? undefined : (value as LineLook['marker']) }),
  );
  return fieldGroup(name, [
    fieldPairs([
      formField(t('panel.objects.chart.dash'), dash),
      checkedField(t('panel.objects.chart.lineWidth'), width, () => {
        const typed = width.value.trim() === '' ? LINE_WIDTH : Number(width.value);
        if (width.validity.badInput || !(typed >= MIN_LINE_WIDTH && typed <= MAX_LINE_WIDTH)) {
          return t('panel.objects.chart.numberRange', { min: MIN_LINE_WIDTH, max: MAX_LINE_WIDTH });
        }
        set({ width: typed });
        return null;
      }),
      formField(t('panel.objects.chart.marker'), marker),
    ]),
    checkField(
      `line:${i}:smooth`,
      t('panel.objects.chart.smooth'),
      look.smooth === true,
      disabled || look.dash === 'none',
      (isOn) => set({ smooth: isOn ? true : undefined }),
    ),
  ]);
}

/** The lines of a chart that has some, or its points. */
export function linesSection(ctx: ChartPanelContext): HTMLElement[] {
  const lines = seriesNames(ctx).flatMap((name, i) =>
    isLined(seriesType(ctx.spec, i)) && !isFilled(ctx.spec) ? [lineFields(ctx, name, i)] : [],
  );
  const title = ctx.spec.type === 'scatter' ? 'pointsAndLines' : 'lines';
  return lines.length > 0 ? [formSection(t(`panel.objects.chart.${title}`), lines)] : [];
}
