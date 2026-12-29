// SPDX-License-Identifier: MIT
/** The legend of a chart (`view.ts`), beside, above or below the plot. */
import { type LineLook, lineOf } from '../../core/workbook/chart/lines';
import type { DrawnFill } from '../../core/workbook/shape/fills';
import {
  chartColor,
  type ChartData,
  type ChartSpec,
  colorsCategories,
  fillOf,
  hasLegend,
  isFilled,
  legendCount,
  paintOf,
  seriesType,
  stackOf,
  trendsOf,
} from '../../core/workbook/sheet/charts';
import { lineNode, markNode } from './marks';
import { type ChartWords, fit, type Frame, label, seriesName, titled, widthOf } from './parts';
import { svgNode } from '../svg';

interface LegendEntry {
  name: string;
  color: string;
  /** What it has in place of that color. */
  fill?: DrawnFill;
  /** How its line looks, when the legend shows that. */
  line?: LineLook;
}

/** The names of the legend: of the slices, or of the series and the lines these follow; none when it has no place. */
export function legendOf(spec: ChartSpec, data: ChartData, words: ChartWords): LegendEntry[] {
  const count = data.series.length;
  if (!hasLegend(spec, legendCount(spec, count, data.categories.length))) {
    return [];
  }
  const isListed = (_: unknown, i: number): boolean => !spec.unlisted?.includes(i);
  if (colorsCategories(spec, count)) {
    return data.categories
      .map((name, i) => ({ name, color: paintOf(spec, count, i), fill: fillOf(spec, i) }))
      .filter(isListed);
  }
  const all = trendsOf(spec, count);
  const names = data.series.map((_, i) => seriesName(data, i, words));
  const own = seriesEntries(spec, names);
  return [
    ...inLegend(spec, count).map((i) => ({ i, ...own[i] })),
    ...all.map(({ trend: { kind, name, color, dash, width }, index }, n) => ({
      i: count + n,
      name: name ?? words.trend(kind, names[index]),
      color: color ?? chartColor(spec, index),
      line: { dash, width, marker: 'none' as const },
    })),
  ].filter(({ i }) => isListed(null, i));
}

/** The series of a chart with the names `names`, each as a legend shows it. */
export function seriesEntries(spec: ChartSpec, names: readonly string[]): LegendEntry[] {
  const count = names.length;
  // Lines are shown as they look when one of them has a look of its own, and points always.
  const isLine = names.map(
    (_, si) =>
      ['line', 'scatter'].includes(seriesType(spec, si)) || (spec.type === 'radar' && !isFilled(spec)),
  );
  const hasLooks =
    spec.type === 'scatter' ||
    trendsOf(spec, count).length > 0 ||
    spec.lines?.some((line, i) => line && isLine[i]) === true;
  return names.map((name, i) => ({
    name,
    color: paintOf(spec, count, i),
    ...(hasLooks && isLine[i]
      ? { line: lineOf(spec, i) }
      : { fill: isLine[i] ? undefined : fillOf(spec, i) }),
  }));
}

/**
 * The numbers of the series of a chart in the order of its legend: areas,
 * bars and lines, and those of a stack one above the other as they are there
 * when the legend is beside it.
 */
function inLegend(spec: ChartSpec, count: number): number[] {
  const all = Array.from({ length: count }, (_, i) => i);
  const isBeside = spec.legend !== 'top' && spec.legend !== 'bottom';
  return (['area', 'bar', undefined] as const).flatMap((type) => {
    const own = all.filter((i) => {
      const drawn = seriesType(spec, i);
      return type ? drawn === type : drawn !== 'area' && drawn !== 'bar';
    });
    const isStack = own.length > 0 && stackOf(spec, seriesType(spec, own[0])) !== undefined;
    // Bars that lie are from the bottom up, too, when these are side by side.
    const isUpwards = spec.type === 'horizontalBar' ? !isStack && spec.reverse : isStack;
    return isUpwards && isBeside ? own.reverse() : own;
  });
}

/** The legend of `entries`; the plot is left less large in `f`. */
export function legend(f: Frame, spec: ChartSpec, entries: readonly LegendEntry[]): void {
  if (entries.length === 0) {
    return;
  }
  if (spec.legend === 'top' || spec.legend === 'bottom') {
    legendRows(f, entries, spec.legend);
  } else {
    legendColumn(f, entries, spec.legend === 'left' ? 'left' : 'right');
  }
}

/** How wide what stands before the names of `entries` is: a piece of a line needs more room than a color. */
export const swatchOf = (entries: readonly LegendEntry[], { z, text }: Pick<Frame, 'z' | 'text'>): number =>
  entries.some(({ line }) => line) ? Math.max(24 * z, text * 2) : text * 0.9;

/** One entry: its color, or a piece of its line, and its name in letters of `size`, at most `px` wide. */
export function legendEntry(
  { svg, paint, z, text: size }: Pick<Frame, 'svg' | 'paint' | 'z' | 'text'>,
  { name, color, fill, line }: LegendEntry,
  x: number,
  y: number,
  swatch: number,
  px: number,
): void {
  const height = size * 0.9;
  if (line) {
    const middle = y + height / 2;
    svg.append(...lineNode(`M${x},${middle} H${x + swatch}`, line, color, z));
    if (line.marker !== 'none') svg.append(markNode(line.marker, [x + swatch / 2, middle], color, z * 0.8));
  } else {
    const box = { x: x + (swatch - height) / 2, y, width: height, height, rx: 2 * z };
    svg.append(svgNode('rect', { ...box, fill: paint(color, fill) }));
  }
  const shown = fit(name, px, size);
  const own = label(shown, x + swatch + 4 * z, y + height - z, size, { 'text-anchor': 'start' });
  svg.append(shown === name ? own : titled(own, name));
}

/** The legend in rows above or below the plot, which is left less high in `f`. */
function legendRows(f: Frame, entries: readonly LegendEntry[], side: 'top' | 'bottom'): void {
  const { z, text: size } = f;
  const rowH = size + 6 * z;
  const longest = 160 * z;
  const swatch = swatchOf(entries, f);
  const rows: Array<{ width: number; all: Array<[LegendEntry, x: number]> }> = [];
  for (const entry of entries) {
    const width = swatch + 4 * z + widthOf(fit(entry.name, longest, size), size) + 12 * z;
    const last = rows[rows.length - 1];
    if (!last || last.width + width > f.w) rows.push({ width, all: [[entry, 0]] });
    else {
      last.all.push([entry, last.width]);
      last.width += width;
    }
  }
  // At most a part of the chart: the plot counts more than the last names.
  const shown = rows.slice(0, Math.max(1, Math.floor((f.h * 0.5) / rowH)));
  const top = side === 'top' ? f.y : f.y + f.h - shown.length * rowH + 4 * z;
  shown.forEach(({ width, all }, row) => {
    const left = f.x + Math.max(0, (f.w - width + 12 * z) / 2);
    all.forEach(([entry, x]) => legendEntry(f, entry, left + x, top + row * rowH, swatch, longest));
  });
  f.h -= shown.length * rowH;
  if (side === 'top') f.y += shown.length * rowH;
}

/** The legend one under the other beside the plot, which is left less wide in `f`. */
function legendColumn(f: Frame, entries: readonly LegendEntry[], side: 'left' | 'right'): void {
  const { z, text: size } = f;
  const rowH = size + 6 * z;
  const swatch = swatchOf(entries, f);
  const longest = Math.max(...entries.map(({ name }) => widthOf(name, size)));
  const width = Math.min(swatch + 20 * z + longest, Math.max((f.w + 20 * z) * 0.35, 60 * z));
  const x = side === 'left' ? f.x : f.x + f.w - width + 12 * z;
  const shown = entries.slice(0, Math.max(1, Math.floor(f.h / rowH)));
  const top = f.y + Math.max(0, (f.h - shown.length * rowH) / 2);
  shown.forEach((entry, i) => legendEntry(f, entry, x, top + i * rowH, swatch, width - swatch - 16 * z));
  f.w -= width;
  if (side === 'left') f.x += width;
}
