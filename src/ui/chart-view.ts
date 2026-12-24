// SPDX-License-Identifier: MIT
/**
 * How a chart object (`src/core/workbook/sheet-charts.ts`) is drawn: one
 * SVG on a white card, like a shape's own fill, so it reads the same in
 * either theme and when printed. This module has the card, the title, the
 * legend and the round charts; the ones with axes are in `chart-plot.ts`. A
 * legend is shown for two or more series (round charts: slices), and every
 * mark carries its value in a tooltip. Text is set with `textContent` only.
 */
import { type LineLook, lineOf } from '../core/workbook/chart-lines';
import {
  chartColor,
  type ChartData,
  type ChartSpec,
  isRound,
  labelPartsOf,
  seriesType,
} from '../core/workbook/sheet-charts';
import {
  type ChartWords,
  fit,
  formatNumber,
  formatShare,
  type Frame,
  INK,
  label,
  labelTexts,
  onMark,
  seriesName,
  SURFACE,
  titled,
  widthOf,
} from './chart-parts';
import { lineNode, markNode } from './chart-marks';
import { cartesian } from './chart-plot';
import { svgNode } from './svg';

interface LegendEntry {
  name: string;
  color: string;
  /** How its line looks, when the legend shows that. */
  line?: LineLook;
}

/** The card, title and legend; returns what is left for the plot. */
function frame(spec: ChartSpec, w: number, h: number, z: number, entries: readonly LegendEntry[]): Frame {
  const svg = svgNode('svg', { class: 'sheet-chart', width: Math.max(w, 1), height: Math.max(h, 1) });
  const card = { x: 0.5, y: 0.5, width: Math.max(0, w - 1), height: Math.max(0, h - 1) };
  svg.append(svgNode('rect', { ...card, rx: 4 * z, fill: SURFACE, stroke: '#d0d0d0' }));
  const pad = 10 * z;
  const f: Frame = { svg, z, x: pad, y: pad, w: w - 2 * pad, h: h - 2 * pad };
  if (spec.title) {
    const size = 14 * z;
    const look = { 'font-weight': 600, fill: INK };
    svg.append(label(fit(spec.title, f.w, size), w / 2, f.y + size, size, look));
    f.y += size + 8 * z;
    f.h -= size + 8 * z;
  }
  if (entries.length >= 2 && spec.legend !== 'none') {
    if (spec.legend === 'top' || spec.legend === 'bottom') {
      legendRows(f, entries, spec.legend);
    } else {
      legendColumn(f, entries, spec.legend ?? 'right', Math.min(w * 0.3, 140 * z));
    }
  }
  return { ...f, w: Math.max(0, f.w), h: Math.max(0, f.h) };
}

/** How wide what stands before the names of `entries` is: a piece of a line needs more room than a color. */
const swatchOf = (entries: readonly LegendEntry[], z: number): number =>
  (entries.some(({ line }) => line) ? 24 : 10) * z;

/** One entry: its color, or a piece of its line, and its name, at most `px` wide. */
function legendEntry(
  { svg, z }: Frame,
  { name, color, line }: LegendEntry,
  x: number,
  y: number,
  swatch: number,
  px: number,
): void {
  const size = 11 * z;
  const height = 10 * z;
  if (line) {
    const middle = y + height / 2;
    svg.append(...lineNode(`M${x},${middle} H${x + swatch}`, line, color, z));
    if (line.marker !== 'none') svg.append(markNode(line.marker, [x + swatch / 2, middle], color, z * 0.8));
  } else {
    const box = { x: x + (swatch - height) / 2, y, width: height, height, rx: 2 * z };
    svg.append(svgNode('rect', { ...box, fill: color }));
  }
  svg.append(
    label(fit(name, px, size), x + swatch + 4 * z, y + height - z, size, { 'text-anchor': 'start' }),
  );
}

/** The legend in rows above or below the plot, which is left less high in `f`. */
function legendRows(f: Frame, entries: readonly LegendEntry[], side: 'top' | 'bottom'): void {
  const { z } = f;
  const size = 11 * z;
  const rowH = size + 6 * z;
  const longest = 120 * z;
  const swatch = swatchOf(entries, z);
  let x = f.x;
  let rows = 1;
  const places = entries.map((entry): [LegendEntry, x: number, row: number] => {
    const itemW = swatch + 4 * z + widthOf(fit(entry.name, longest, size), size) + 12 * z;
    if (x + itemW > f.x + f.w && x > f.x) {
      x = f.x;
      rows += 1;
    }
    x += itemW;
    return [entry, x - itemW, rows - 1];
  });
  const top = side === 'top' ? f.y : f.y + f.h - rows * rowH + 4 * z;
  places.forEach(([entry, at, row]) => legendEntry(f, entry, at, top + row * rowH, swatch, longest));
  f.h -= rows * rowH;
  if (side === 'top') f.y += rows * rowH;
}

/** The legend one under the other beside the plot, which is left less wide in `f`. */
function legendColumn(
  f: Frame,
  entries: readonly LegendEntry[],
  side: 'left' | 'right',
  width: number,
): void {
  const { z } = f;
  const size = 11 * z;
  const swatch = swatchOf(entries, z);
  const x = side === 'left' ? f.x : f.x + f.w - width + 8 * z;
  entries.forEach((entry, i) => {
    const y = f.y + i * (size + 6 * z);
    if (y + size <= f.y + f.h) {
      legendEntry(f, entry, x, y, swatch, width - swatch - 16 * z);
    }
  });
  f.w -= width;
  if (side === 'left') f.x += width;
}

/** How far into a doughnut of one ring, and of more, its hole goes: 1 is all the way. */
const HOLES = { one: 0.55, more: 0.3 };

/**
 * A pie of the first series, or a doughnut with a ring for each, the first
 * one inside. Slices below zero or empty are left out.
 */
function round(spec: ChartSpec, data: ChartData, f: Frame, words: ChartWords): void {
  const isPie = spec.type === 'pie';
  const radius = Math.max(0, Math.min(f.w, f.h) / 2 - 2 * f.z);
  const count = isPie ? 1 : data.series.length;
  const hole = isPie ? 0 : radius * (count > 1 ? HOLES.more : HOLES.one);
  for (let i = 0; i < count; i++) {
    const [from, to] = [i, i + 1].map((n) => hole + ((radius - hole) * n) / count);
    ring(spec, data, f, i, from, to, count > 1 ? `${seriesName(data, i, words)}: ` : '', words);
  }
}

/** The slices of the series `si` between two distances from the middle. */
function ring(
  spec: ChartSpec,
  data: ChartData,
  { svg, z, x, y, w, h }: Frame,
  si: number,
  inner: number,
  outer: number,
  named: string,
  words: ChartWords,
): void {
  const { values = [], format } = data.series[si] ?? {};
  const parts = labelPartsOf(spec, si);
  const total = values.reduce<number>((sum, v) => sum + (v !== null && v > 0 ? v : 0), 0);
  if (total <= 0 || outer <= 0) {
    return;
  }
  const [cx, cy] = [x + w / 2, y + h / 2];
  const point = (a: number, r: number): string => `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
  let angle = -Math.PI / 2;
  values.forEach((v, i) => {
    if (v === null || v <= 0) return;
    const share = v / total;
    const [a1, a2] = [angle, angle + share * Math.PI * 2];
    angle = a2;
    const arc = (r: number, to: number, sweep: 0 | 1): string =>
      `A${r},${r} 0 ${share > 0.5 ? 1 : 0} ${sweep} ${point(to, r)}`;
    const circle = (r: number): string =>
      `M${cx - r},${cy} A${r},${r} 0 1 1 ${cx + r},${cy} A${r},${r} 0 1 1 ${cx - r},${cy} Z`;
    const d =
      share >= 1 - 1e-9
        ? circle(outer) + (inner > 0 ? ` ${circle(inner)}` : '')
        : inner > 0
          ? `M${point(a1, inner)} L${point(a1, outer)} ${arc(outer, a2, 1)} L${point(a2, inner)} ${arc(inner, a1, 0)} Z`
          : `M${cx},${cy} L${point(a1, outer)} ${arc(outer, a2, 1)} Z`;
    const parted = { stroke: SURFACE, 'stroke-width': 2 * z, 'stroke-linejoin': 'round' };
    const slice = svgNode('path', { d, fill: chartColor(spec, i), 'fill-rule': 'evenodd', ...parted });
    const value = formatNumber(v, format, words).trim();
    svg.append(titled(slice, `${named}${data.categories[i]} = ${value} (${formatShare(share)})`));
    const size = 11 * z;
    // Where the slice is wide enough for it.
    const middle = inner > 0 ? (inner + outer) / 2 : outer * 0.62;
    const isWide = share * Math.PI * 2 > 0.25 && (inner === 0 || outer - inner > size * 1.5);
    if (parts.length > 0 && isWide) {
      const [lx, ly] = point((a1 + a2) / 2, middle)
        .split(',')
        .map(Number);
      const look = { 'font-weight': 600, ...onMark(z) };
      // One part under the other, each as long as the slice has room for.
      const room = Math.max(share * Math.PI * 2 * middle, (outer - inner) * 0.7, size * 3);
      labelTexts(spec, data, si, i, share, parts, words).forEach((text, line, all) => {
        const y = ly + 4 * z + (line - (all.length - 1) / 2) * size * 1.2;
        svg.append(label(fit(text, room, size), lx, y, size, look));
      });
    }
  });
}

/** The chart without the series whose cells are hidden, the others as they are beside them. */
function withoutHidden(
  spec: ChartSpec,
  data: ChartData,
  words: ChartWords,
): { spec: ChartSpec; data: ChartData } {
  const shown = data.series.flatMap((s, i) => (s.isHidden ? [] : [i]));
  if (shown.length === data.series.length) {
    return { spec, data };
  }
  const placed = (all: readonly number[] = []): number[] =>
    all.map((i) => shown.indexOf(i)).filter((i) => i >= 0);
  const { labels, secondAxis } = spec;
  const labelled = labels?.series && placed(labels.series);
  const own: ChartSpec = {
    ...spec,
    // The labels of series that are all hidden are not those of the others.
    ...(labelled?.length === 0 ? { dataLabels: undefined } : {}),
    ...(labelled ? { labels: { ...labels, series: labelled } } : {}),
    ...(secondAxis ? { secondAxis: placed(secondAxis) } : {}),
    seriesTypes: shown.map((i) => spec.seriesTypes?.[i] ?? null),
    lines: shown.map((i) => spec.lines?.[i] ?? null),
    ...(isRound(spec.type) ? {} : { colors: shown.map((i) => chartColor(spec, i)) }),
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
  if (!data?.series.some((s) => s.values.some((v) => v !== null))) {
    const f = frame(spec, w, h, zoom, []);
    f.svg.append(label(words.noData, f.x + f.w / 2, f.y + f.h / 2, 12 * zoom));
    return f.svg;
  }
  const names = isRound(spec.type) ? data.categories : data.series.map((_, i) => seriesName(data, i, words));
  // Lines are shown as they look when one of them has a look of its own, and points always.
  const isScatter = spec.type === 'scatter';
  const isLine = names.map((_, i) => isScatter || seriesType(spec, i) === 'line');
  const hasLooks = isScatter || spec.lines?.some((line, i) => line && isLine[i]) === true;
  const entries = names.map((name, i): LegendEntry => ({
    name,
    color: chartColor(spec, i),
    ...(hasLooks && isLine[i] ? { line: lineOf(spec, i) } : {}),
  }));
  const f = frame(spec, w, h, zoom, entries);
  (isRound(spec.type) ? round : cartesian)(spec, data, f, words);
  return f.svg;
}
