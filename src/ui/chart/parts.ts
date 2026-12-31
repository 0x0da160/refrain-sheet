// SPDX-License-Identifier: MIT
/** What every kind of chart is drawn with (`view.ts`, `plot.ts`): its inks, texts and marks. */
import { formatCellNumber } from '../../core/workbook/cell/number-format';
import type { NumberFormat } from '../../core/workbook/cell/style';
import type { TrendKind } from '../../core/workbook/chart/analysis';
import { type LabelPart, shareFormat } from '../../core/workbook/chart/axes';
import type { LabelPlace } from '../../core/workbook/chart/looks';
import type { DisplayLanguageId } from '../../core/workbook/display-language';
import type { DrawnFill } from '../../core/workbook/shape/fills';
import { type ChartData, type ChartSpec, hasPlaces, labelLookOf } from '../../core/workbook/sheet/charts';
import { fillPaint } from '../fill-svg';
import { svgNode } from '../svg';

export const SURFACE = '#ffffff';
export const INK = '#1f1f1f';
export const INK_SOFT = '#595959';
/** The lines of an axis, the thinner ones between them, and the one that bars stand on. */
export const GRID = '#e6e6e6';
export const THIN_GRID = '#f2f2f2';
export const BASELINE = '#a6a6a6';

/** The words the chart shows that come from the application, not the file. */
export interface ChartWords {
  series: (n: number) => string;
  noData: string;
  /** The name of a line that the values of `series` follow. */
  trend: (kind: TrendKind, series: string) => string;
  /** What so many of something are called. */
  unit: (n: number) => string;
  /** `text` with `note` after it in brackets. */
  note: (text: string, note: string) => string;
  /** The language weekdays are written in, when it is not the usual one. */
  language?: DisplayLanguageId;
}

/** What something is painted with: its color, or `fill` in place of it. */
export type Painter = (color: string, fill: DrawnFill | undefined) => string;

/** The paints of the picture `svg`, each of which is in it once. */
export function painterOf(svg: SVGElement, z: number): Painter {
  const known = new Map<string, string>();
  let defs: SVGElement | undefined;
  return (color, fill) => {
    if (!fill || color === 'none') {
      return color;
    }
    const key = JSON.stringify([color, fill]);
    let paint = known.get(key);
    if (paint === undefined) {
      const own = fillPaint(fill, color, z);
      if (!defs) svg.append((defs = svgNode('defs')));
      defs.append(own.node);
      known.set(key, (paint = own.paint));
    }
    return paint;
  };
}

/** The chart's picture, and the area left in it after the title and legend. */
export interface Frame {
  svg: SVGElement;
  paint: Painter;
  z: number;
  /** How high its texts are, on the screen. */
  text: number;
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

/** About how wide a letter is, in parts of its height: those of East Asian writing are as wide as high. */
const letterWidth = (letter: string): number => (letter >= '\u2e80' ? 1 : 0.6);

/** About how wide `text` is at `size` (an estimate: no layout pass). */
export const widthOf = (text: string, size: number): number =>
  [...text].reduce((sum, letter) => sum + letterWidth(letter), 0) * size;

/** Text cut to about `px` pixels at `size`. */
export function fit(text: string, px: number, size: number): string {
  if (widthOf(text, size) <= px + 0.5) {
    return text;
  }
  const letters = [...text];
  let [kept, width] = [0, size * 0.6];
  while (kept < letters.length && width + letterWidth(letters[kept]) * size <= px) {
    width += letterWidth(letters[kept]) * size;
    kept += 1;
  }
  return `${letters.slice(0, Math.max(1, kept)).join('')}…`;
}

/** Text in lines of about `px` pixels at `size`, at most `most` of them, broken between words where it has any. */
export function wrapped(text: string, px: number, size: number, most: number): string[] {
  const lines = [''];
  for (const word of text.match(/[^\s\u2e80-\uffff]+\s*|\s+|[\u2e80-\uffff]\s*/gu) ?? []) {
    const last = lines[lines.length - 1];
    if (last === '' || widthOf((last + word).trimEnd(), size) <= px) lines[lines.length - 1] += word;
    else lines.push(word);
  }
  const shown = lines.slice(0, most).map((line) => line.trim());
  if (lines.length > most) shown[most - 1] += ` ${lines[most].trim()}`;
  return shown.map((line) => fit(line, px, size));
}

/** How far the lines of a title are apart, in parts of the height of its letters. */
const TITLE_LINE = 1.2;
/** The most lines of a title, and the part of a chart that it takes at most. */
const [MAX_TITLE_LINES, MAX_TITLE_PART] = [3, 0.3];

/** A title as the lines it has where there are `px` pixels along it and `across` it. */
export const titleLines = (text: string, px: number, across: number, size: number): string[] =>
  wrapped(
    text,
    px,
    size,
    Math.max(1, Math.min(MAX_TITLE_LINES, Math.floor((across * MAX_TITLE_PART) / (size * TITLE_LINE)))),
  );

/** How far the line `n` of a title is from its first one. */
export const titleStep = (n: number, size: number): number => n * size * TITLE_LINE;
/** How high the lines of a title are together. */
export const titleHeight = (lines: readonly string[], size: number): number =>
  size + titleStep(lines.length - 1, size);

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

/** A text at the `place` of the mark at `x`, `y` that is `far` from its middle to its edge. */
export function besideMark(
  place: LabelPlace | undefined,
  text: string,
  [x, y]: readonly [number, number],
  far: number,
  size: number,
  z: number,
): SVGElement {
  const [beside, middle] = [far + 3 * z, y + size * 0.35];
  switch (place) {
    case 'above':
      return label(text, x, y - far - z, size, onMark(z));
    case 'below':
      return label(text, x, y + far + size, size, onMark(z));
    case 'left':
      return label(text, x - beside, middle, size, { ...onMark(z), 'text-anchor': 'end' });
    case 'right':
      return label(text, x + beside, middle, size, { ...onMark(z), 'text-anchor': 'start' });
    default:
      return label(text, x, middle, size, onMark(z));
  }
}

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
  return hasPlaces(type) ? formatNumber(series[si].x?.[i] ?? 0, format, words).trim() : categories[i];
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
  const { format: own } = labelLookOf(spec, si);
  const { values, format } = data.series[si];
  const texts: Record<LabelPart, () => string> = {
    series: () => seriesName(data, si, words),
    category: () => placeName(spec, data, si, i, words, own),
    value: () => formatNumber(values[i] ?? 0, own === undefined ? format : own, words).trim(),
    percent: () =>
      own === undefined && !parts.includes('value')
        ? formatShare(share)
        : formatNumber(share, shareFormat(parts, own), words),
  };
  return parts.map((part) => texts[part]());
}
