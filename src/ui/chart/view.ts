// SPDX-License-Identifier: MIT
/**
 * How a chart object (`src/core/workbook/sheet/charts.ts`) is drawn: one
 * SVG on a white card, like a shape's own fill, so it reads the same in
 * either theme and when printed. This module has the card and the title; the
 * charts with axes are in `plot.ts`, the others in `round.ts` and `radar.ts`.
 * Every mark carries its value in a tooltip. Text is set with `textContent`
 * only.
 */
import { fontFamilyCss } from '../../app/cell-fonts';
import { HEADING_SIZE, shaded, TEXT_SIZE } from '../../core/workbook/chart/looks';
import {
  chartColor,
  type ChartData,
  type ChartSpec,
  isRound,
  trendsOf,
  without,
} from '../../core/workbook/sheet/charts';
import { legend, legendOf } from './legend';
import {
  BASELINE,
  type ChartWords,
  type Frame,
  GRID,
  INK,
  INK_SOFT,
  label,
  painterOf,
  seriesName,
  SURFACE,
  THIN_GRID,
  titleHeight,
  titleLines,
  titleStep,
} from './parts';
import { cartesian } from './plot';
import { radar } from './radar';
import { round } from './round';
import { svgNode } from '../svg';

/** How many pixels a point is. */
const POINT = 4 / 3;

/** The card, title and legend; returns what is left for the plot. */
function frame(
  spec: ChartSpec,
  w: number,
  h: number,
  z: number,
  entries: ReturnType<typeof legendOf>,
): Frame {
  const svg = svgNode('svg', { class: 'sheet-chart', width: Math.max(w, 1), height: Math.max(h, 1) });
  if (spec.card?.font) svg.style.fontFamily = fontFamilyCss(spec.card.font);
  const card = { x: 0.5, y: 0.5, width: Math.max(0, w - 1), height: Math.max(0, h - 1) };
  const { fill = SURFACE, line = '#d0d0d0' } = spec.card ?? {};
  const paint = painterOf(svg, z);
  svg.append(svgNode('rect', { ...card, rx: 4 * z, fill: paint(fill, spec.cardFill), stroke: line }));
  const pad = 10 * z;
  const { text = TEXT_SIZE, heading = HEADING_SIZE } = spec.card ?? {};
  const f: Frame = { svg, paint, z, text: text * POINT * z, x: pad, y: pad, w: w - 2 * pad, h: h - 2 * pad };
  if (spec.title) {
    const size = heading * POINT * z;
    const look = { 'font-weight': 600, fill: INK };
    const lines = titleLines(spec.title, f.w, h, size);
    lines.forEach((line, n) => svg.append(label(line, w / 2, f.y + size + titleStep(n, size), size, look)));
    const height = titleHeight(lines, size) + 8 * z;
    f.y += height;
    f.h -= height;
  }
  legend(f, spec, entries);
  return { ...f, w: Math.max(0, f.w), h: Math.max(0, f.h) };
}

/** Whether something light stands out from `color` more than something dark. */
const isDark = (color: string): boolean => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 < 128;
};

/** The inks and lines of the card in `svg`, which are for a white one, changed for a card that is not. */
function recolor(svg: SVGElement, { card }: ChartSpec): void {
  if (!card) {
    return;
  }
  const own = [card.plot, card.fill].find((color) => color && color !== 'none') ?? SURFACE;
  const [behind, dark] = [own, isDark(own)];
  const ink = card.ink ?? (dark ? '#ffffff' : undefined);
  const changed: Record<string, string> = {
    [SURFACE]: behind,
    ...(ink ? { [INK]: ink, [INK_SOFT]: ink } : {}),
    ...(dark
      ? { [GRID]: shaded(own, 0.25), [THIN_GRID]: shaded(own, 0.12), [BASELINE]: shaded(own, 0.5) }
      : {}),
  };
  for (const node of svg.querySelectorAll('text, [stroke]')) {
    for (const name of node.tagName === 'text' ? ['fill', 'stroke'] : ['stroke']) {
      const next = changed[node.getAttribute(name) ?? ''];
      if (next) node.setAttribute(name, next);
    }
  }
}

/** The chart without the series whose cells are hidden, the others as they are beside them. */
function withoutHidden(
  spec: ChartSpec,
  data: ChartData,
  words: ChartWords,
): { spec: ChartSpec; data: ChartData } {
  const shown = data.series.flatMap((s, i) => (s.isHidden ? [] : [i]));
  const count = data.series.length;
  if (shown.length === count) {
    return { spec, data };
  }
  const placed = (all: readonly number[] = []): number[] =>
    all.map((i) => shown.indexOf(i)).filter((i) => i >= 0);
  const kept = <T>(all: ReadonlyArray<T | null> | undefined): Array<T | null> =>
    shown.map((i) => all?.[i] ?? null);
  const { labels, secondAxis, unlisted, unpainted } = spec;
  const labelled = labels?.series && placed(labels.series);
  // In the legend the lines that values follow are after all of the series.
  const lined = trendsOf(spec, count).flatMap(({ index }, n) => (shown.includes(index) ? [count + n] : []));
  const names = [...shown, ...lined];
  // A color for each bar is for the only series there is, not for the only one shown.
  const own: ChartSpec = {
    ...without(spec, 'varied'),
    // The labels of series that are all hidden are not those of the others.
    ...(labelled?.length === 0 ? { dataLabels: undefined } : {}),
    ...(labels
      ? { labels: { ...labels, ...(labelled ? { series: labelled } : {}), own: kept(labels.own) } }
      : {}),
    ...(secondAxis ? { secondAxis: placed(secondAxis) } : {}),
    ...(unpainted && !isRound(spec.type) ? { unpainted: placed(unpainted) } : {}),
    ...(unlisted && !isRound(spec.type)
      ? { unlisted: names.flatMap((name, i) => (unlisted.includes(name) ? [i] : [])) }
      : {}),
    seriesTypes: kept(spec.seriesTypes),
    lines: kept(spec.lines),
    points: kept(spec.points),
    trends: kept(spec.trends),
    errors: kept(spec.errors),
    ...(isRound(spec.type) ? {} : { colors: shown.map((i) => chartColor(spec, i)), fills: kept(spec.fills) }),
  };
  const series = shown.map((i) => ({ ...data.series[i], name: seriesName(data, i, words) }));
  return { spec: own, data: { ...data, series } };
}

/** The chart, `w` × `h` pixels at `zoom`, showing `data` (null: its cells are gone). */
export function buildChartSvg(
  whole: ChartSpec,
  all: ChartData | null,
  w: number,
  h: number,
  zoom: number,
  words: ChartWords,
): SVGElement {
  const { spec, data } = all ? withoutHidden(whole, all, words) : { spec: whole, data: null };
  if (data?.series.some((s) => s.values.some((v) => v !== null))) {
    const f = frame(spec, w, h, zoom, legendOf(spec, data, words));
    const draw = isRound(spec.type) ? round : spec.type === 'radar' ? radar : cartesian;
    draw(spec, data, f, words);
    recolor(f.svg, spec);
    return f.svg;
  }
  const f = frame(spec, w, h, zoom, []);
  f.svg.append(label(words.noData, f.x + f.w / 2, f.y + f.h / 2, 12 * zoom));
  recolor(f.svg, spec);
  return f.svg;
}
