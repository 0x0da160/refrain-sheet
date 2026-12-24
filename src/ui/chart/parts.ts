// SPDX-License-Identifier: MIT
/** What every kind of chart is drawn with (`view.ts`, `plot.ts`): its inks, texts and marks. */
import { formatCellNumber } from '../../core/workbook/cell/number-format';
import type { NumberFormat } from '../../core/workbook/cell/style';
import { type LabelPart, shareFormat } from '../../core/workbook/chart/axes';
import type { DisplayLanguageId } from '../../core/workbook/display-language';
import type { ChartData, ChartSpec } from '../../core/workbook/sheet/charts';
import { svgNode } from '../svg';

export const SURFACE = '#ffffff';
export const INK = '#1f1f1f';
const INK_SOFT = '#595959';

/** The words the chart shows that come from the application, not the file. */
export interface ChartWords {
  series: (n: number) => string;
  noData: string;
  /** The language weekdays are written in, when it is not the usual one. */
  language?: DisplayLanguageId;
}

/** The chart's picture, and the area left in it after the title and legend. */
export interface Frame {
  svg: SVGElement;
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A mark with its value: its name, and the app's tooltip (`tooltip.ts`). */
export function titled(element: SVGElement, tip: string): SVGElement {
  element.setAttribute('aria-label', tip);
  element.setAttribute('data-tooltip', tip);
  return element;
}

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
/** `n` in `format`, or plainly when there is none. */
export const formatNumber = (
  n: number,
  format: NumberFormat | null | undefined,
  { language }: ChartWords,
): string => (format ? formatCellNumber(n, format, language) : numberFormat.format(n));
/** A share of a whole, 1 for all of it. */
export const formatShare = (share: number): string => `${Math.round(share * 1000) / 10}%`;

/** About how wide `text` is at `size` (an estimate: no layout pass). */
export const widthOf = (text: string, size: number): number => text.length * size * 0.6;

/** Text cut to about `px` pixels at `size`. */
export function fit(text: string, px: number, size: number): string {
  const max = Math.max(1, Math.floor(px / (size * 0.6)));
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

type Look = Record<string, string | number>;

/** A text at `x`, `y`: its middle there, unless `look` says otherwise. */
export const label = (text: string, x: number, y: number, size: number, look: Look = {}): SVGElement =>
  svgNode('text', { x, y, 'text-anchor': 'middle', 'font-size': size, fill: INK_SOFT, ...look }, text);

/** The look of a text over a colored mark, which it stands out from with a rim. */
export const onMark = (z: number): Look => ({
  fill: INK,
  stroke: SURFACE,
  'stroke-width': 3 * z,
  'paint-order': 'stroke',
});

export function seriesName(data: ChartData, i: number, words: ChartWords): string {
  return data.series[i].name || words.series(i + 1);
}

/** What the value `i` of the series `si` is for: its category, or where a point is, in `format` unless that is left out. */
export function placeName(
  { type }: ChartSpec,
  { categories, series }: ChartData,
  si: number,
  i: number,
  words: ChartWords,
  format: NumberFormat | null | undefined = series[si].xFormat,
): string {
  return type === 'scatter' ? formatNumber(series[si].x?.[i] ?? 0, format, words).trim() : categories[i];
}

/** What the label at the value `i` of the series `si` says, `parts` of it. A part beside others stands by itself. */
export function labelTexts(
  spec: ChartSpec,
  data: ChartData,
  si: number,
  i: number,
  share: number,
  parts: readonly LabelPart[],
  words: ChartWords,
): string[] {
  const { labels } = spec;
  const { values, format } = data.series[si];
  const texts: Record<LabelPart, () => string> = {
    series: () => seriesName(data, si, words),
    category: () => placeName(spec, data, si, i, words, labels?.format),
    value: () =>
      formatNumber(values[i] ?? 0, labels?.format === undefined ? format : labels.format, words).trim(),
    percent: () =>
      labels?.format === undefined && !parts.includes('value')
        ? formatShare(share)
        : formatNumber(share, shareFormat(parts, labels?.format), words),
  };
  return parts.map((part) => texts[part]());
}
