// SPDX-License-Identifier: MIT
/**
 * The charts with two axes: bars, lines and areas, each series from zero or
 * on top of the one before. Bars are thin with a rounded data end, lines 2px
 * with ringed markers, areas a wash under such a line; gridlines are
 * hairlines. A chart lies on its side or runs backwards by where
 * {@link Plot.at} puts a value, and is drawn the same otherwise.
 */
import { chartColor, type ChartData, type ChartSpec } from '../core/workbook/sheet-charts';
import {
  type ChartWords,
  fit,
  formatNumber,
  formatShare,
  type Frame,
  INK,
  label,
  onMark,
  seriesName,
  SURFACE,
  titled,
  widthOf,
} from './chart-parts';
import { svgNode } from './svg';

const GRID = '#e6e6e6';
const BASELINE = '#a6a6a6';

/** A value where it is drawn: between two places of the value axis. */
interface Mark {
  /** Null where there is no number, but a stack goes on. */
  value: number | null;
  from: number;
  to: number;
  /** Its part of the category, when the chart shows these. */
  share: number | null;
}

/** The axes: where a value and a category are on the screen. */
interface Plot {
  /** Whether the bars lie on their side. */
  lies: boolean;
  /** The width of one category's band. */
  band: number;
  size: number;
  /** The point of the value `v` at `place`, counted in bands from where the categories begin. */
  at(place: number, v: number): [x: number, y: number];
}

interface Drawing {
  spec: ChartSpec;
  data: ChartData;
  /** For each series, a mark for each category. */
  marks: ReadonlyArray<ReadonlyArray<Mark | null>>;
  f: Frame;
  words: ChartWords;
}

const hasBars = ({ type }: ChartSpec): boolean => type === 'bar' || type === 'horizontalBar';

/** Round tick values covering `min`…`max` (about five steps). */
function ticks(min: number, max: number): number[] {
  if (min === max) {
    max = min + 1;
  }
  const raw = (max - min) / 5;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 1e-9; v += step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

/**
 * Where each value is drawn. In a stack, bars below zero go down from it on
 * their own. An area, and a line in a stack, goes to zero where a value is
 * missing: a gap would be one in those above it too.
 */
function marksOf(spec: ChartSpec, data: ChartData): Drawing['marks'] {
  const goesOn = spec.type === 'area' || (spec.type === 'line' && spec.stacked !== undefined);
  const totals = data.categories.map((_, i) =>
    data.series.reduce((sum, { values }) => sum + Math.abs(values[i] ?? 0), 0),
  );
  const above = totals.map(() => 0);
  const below = totals.map(() => 0);
  return data.series.map(({ values }) =>
    values.map((value, i) => {
      if (value === null && !goesOn) {
        return null;
      }
      const share = spec.stacked === 'percent' ? (value ?? 0) / (totals[i] || 1) : null;
      const length = share === null ? (value ?? 0) : share * 100;
      if (!spec.stacked) {
        return { value, from: 0, to: length, share };
      }
      const stack = hasBars(spec) && length < 0 ? below : above;
      const from = stack[i];
      stack[i] += length;
      return { value, from, to: stack[i], share };
    }),
  );
}

/** The value axis with its gridlines, the names of the categories, and the titles of both. */
function axes({ spec, data, marks, f }: Drawing): Plot {
  const { svg, z } = f;
  const size = 10 * z;
  const lies = spec.type === 'horizontalBar';
  let [lo, hi] = [0, 0];
  for (const mark of marks.flat()) {
    lo = Math.min(lo, mark?.to ?? 0);
    hi = Math.max(hi, mark?.to ?? 0);
  }
  // Shares may add up to a hair more than all.
  const scale = ticks(Number(lo.toPrecision(12)), Number(hi.toPrecision(12)));
  [lo, hi] = [scale[0], scale[scale.length - 1]];
  const named = (v: number): string => `${formatNumber(v)}${spec.stacked === 'percent' ? '%' : ''}`;
  const valueW = Math.max(...scale.map((v) => widthOf(named(v), size)));
  const nameW = Math.max(0, ...data.categories.map((name) => widthOf(name, size)));
  // From the outside in: a title at the left and one below, then what stands along the axes.
  const [leftTitle, lowTitle] = lies ? [spec.xTitle, spec.yTitle] : [spec.yTitle, spec.xTitle];
  const titleH = size + 6 * z;
  const left = f.x + (leftTitle ? titleH : 0) + (lies ? Math.min(nameW, f.w * 0.35) : valueW) + 6 * z;
  const bottom = f.y + f.h - (lowTitle ? titleH : 0) - titleH;
  const top = f.y + size / 2;
  // The last value under the axis needs room for its half.
  const width = Math.max(1, f.x + f.w - left - (lies ? valueW / 2 : 0));
  const height = Math.max(1, bottom - top);
  if (leftTitle) {
    const [x, y] = [f.x + size, f.y + (bottom - f.y) / 2];
    const turned = { transform: `rotate(-90 ${x} ${y})` };
    svg.append(label(fit(leftTitle, bottom - f.y, size), x, y, size, turned));
  }
  if (lowTitle) {
    svg.append(label(fit(lowTitle, f.w, size), left + (f.x + f.w - left) / 2, f.y + f.h, size));
  }
  const count = Math.max(1, data.categories.length);
  const band = (lies ? height : width) / count;
  const [low, high] = roomForLabels(spec, marks, size, z);
  const along = (v: number): number => {
    const at = ((v - lo) / (hi - lo)) * Math.max(1, (lies ? width : height) - low - high) + low;
    return lies ? left + at : bottom - at;
  };
  const plot: Plot = {
    lies,
    band,
    size,
    at: (place, v) => {
      const across = (spec.reverse ? count - place : place) * band;
      return lies ? [along(v), top + across] : [left + across, along(v)];
    },
  };
  const everyValue = lies ? Math.ceil((valueW + 6 * z) / (along(scale[1]) - along(lo))) : 1;
  scale.forEach((v, i) => {
    const [at, stroke] = [along(v), v === 0 ? BASELINE : GRID];
    const ends = lies
      ? { x1: at, x2: at, y1: top, y2: bottom }
      : { x1: left, x2: left + width, y1: at, y2: at };
    svg.append(svgNode('line', { ...ends, stroke, 'stroke-width': 1 }));
    if (lies && i % everyValue === 0) {
      svg.append(label(named(v), at, bottom + size + 4 * z, size));
    } else if (!lies) {
      svg.append(label(named(v), left - 6 * z, at + size * 0.35, size, { 'text-anchor': 'end' }));
    }
  });
  // Every k-th category name, so neighbours never collide.
  const every = Math.max(1, Math.ceil((size * (lies ? 1.4 : 4)) / band));
  data.categories.forEach((name, i) => {
    if (i % every !== 0) {
      return;
    }
    const [x, y] = plot.at(placeOf(spec, i, count), lo);
    if (lies) {
      const text = fit(name, left - 6 * z - f.x - (leftTitle ? titleH : 0), size);
      svg.append(label(text, left - 6 * z, y + size * 0.35, size, { 'text-anchor': 'end' }));
    } else {
      // The names at the ends of an area do not go past them.
      const anchor = x <= left + 1 ? 'start' : x >= left + width - 1 ? 'end' : 'middle';
      const text = fit(name, band * every - 4 * z, size);
      svg.append(label(text, x, bottom + size + 4 * z, size, { 'text-anchor': anchor }));
    }
  });
  return plot;
}

/** The room the values next to the marks need at the low and the high end of the value axis. */
function roomForLabels(
  spec: ChartSpec,
  marks: Drawing['marks'],
  size: number,
  z: number,
): [low: number, high: number] {
  if (!spec.dataLabels || (spec.stacked && hasBars(spec))) {
    return [0, 0];
  }
  const values = marks.flat().flatMap((mark) => mark?.value ?? []);
  const room =
    spec.type === 'horizontalBar'
      ? Math.max(0, ...values.map((v) => widthOf(formatNumber(v), size))) + 6 * z
      : size + 2 * z;
  return [hasBars(spec) && values.some((v) => v < 0) ? room : 0, room];
}

/** Where category `i` is: in the middle of its band, but an area goes from edge to edge. */
const placeOf = ({ type }: ChartSpec, i: number, count: number): number =>
  type === 'area' && count > 1 ? (i / (count - 1)) * count : i + 0.5;

function tip({ data, words }: Drawing, si: number, i: number, { value, share }: Mark): string {
  const part = share === null ? '' : ` (${formatShare(share)})`;
  return `${seriesName(data, si, words)}: ${data.categories[i]} = ${formatNumber(value!)}${part}`;
}

/**
 * A bar `thick` wide from `base` to `end`, both along the value axis, with
 * its first side at `side`: a rounded data end of radius `r` and a square base.
 */
function barPath(lies: boolean, side: number, thick: number, base: number, end: number, r: number): string {
  const p = (along: number, across: number): string => (lies ? `${along},${across}` : `${across},${along}`);
  const radius = Math.min(r, thick / 2, Math.abs(base - end));
  const tip = end < base ? end + radius : end - radius;
  const arc = `A${radius},${radius} 0 0 ${end < base !== lies ? 1 : 0}`;
  return (
    `M${p(base, side)} L${p(tip, side)} ${arc} ${p(end, side + radius)} ` +
    `L${p(end, side + thick - radius)} ${arc} ${p(tip, side + thick)} L${p(base, side + thick)} Z`
  );
}

/** Bars side by side in each category's band, or in one stack with thin gaps between them. */
function bars(drawing: Drawing, plot: Plot): void {
  const { spec, data, marks, f } = drawing;
  const { z } = f;
  const { lies, band, size } = plot;
  const beside = spec.stacked ? 1 : data.series.length;
  const gap = 2 * z;
  const thick = Math.max(1, Math.min(24 * z, (band * 0.8 - gap * (beside - 1)) / Math.max(1, beside)));
  const group = thick * beside + gap * (beside - 1);
  // The bar at the end of each stack, and of the one below zero.
  const ends = new Map<string, Mark>();
  marks.forEach((own) =>
    own.forEach((mark, i) => mark?.value && ends.set(`${i} ${mark.value > 0 ? '+' : '-'}`, mark)),
  );
  const isEnd = (mark: Mark, i: number): boolean =>
    !spec.stacked || ends.get(`${i} +`) === mark || ends.get(`${i} -`) === mark;
  marks.forEach((own, si) => {
    const middle = spec.stacked ? 0 : si * (thick + gap) + thick / 2 - group / 2;
    own.forEach((mark, i) => {
      if (mark?.value == null) {
        return;
      }
      const place = i + 0.5 + middle / band;
      const [from, to] = [plot.at(place, mark.from), plot.at(place, mark.to)];
      const [along, across] = lies ? [0, 1] : [1, 0];
      const end = to[along];
      const length = Math.abs(end - from[along]);
      const parted = mark.from === 0 ? 0 : Math.min(gap, length / 2);
      const base = from[along] + (end < from[along] ? -parted : parted);
      const path = barPath(lies, to[across] - thick / 2, thick, base, end, isEnd(mark, i) ? 4 * z : 0);
      const bar = svgNode('path', { d: path, fill: chartColor(spec, si) });
      f.svg.append(titled(bar, tip(drawing, si, i, mark)));
      if (!spec.dataLabels) {
        return;
      }
      const text = formatNumber(mark.value);
      if (spec.stacked) {
        // In the middle of its bar, when it has room there.
        const room = lies ? widthOf(text, size) : size;
        const [x, y] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
        if (length >= room + 2 * z) {
          f.svg.append(label(text, x, y + size * 0.35, size, onMark(z)));
        }
      } else if (lies) {
        const isBelow = mark.value < 0;
        const x = end + (isBelow ? -4 : 4) * z;
        const look = { fill: INK, 'text-anchor': isBelow ? 'end' : 'start' };
        f.svg.append(label(text, x, to[1] + size * 0.35, size, look));
      } else {
        const y = mark.value >= 0 ? end - 4 * z : end + size + 2 * z;
        f.svg.append(label(text, to[0], y, size, { fill: INK }));
      }
    });
  });
}

/** What an area is filled with of its color: one in a stack hides none, others show through. */
const FILLED = { stack: 0.7, own: 0.25 };

/** A line for each series, with a gap where a value is missing; for areas, over what it is the edge of. */
function lines(drawing: Drawing, plot: Plot): void {
  const { spec, data, marks, f } = drawing;
  const { svg, z } = f;
  const isArea = spec.type === 'area';
  const pointAt = (i: number, v: number): [number, number] =>
    plot.at(placeOf(spec, i, data.categories.length), v);
  marks.forEach((own, si) => {
    const color = chartColor(spec, si);
    if (isArea) {
      const upper = own.map((mark, i) => pointAt(i, mark!.to));
      const lower = own.map((mark, i) => pointAt(i, mark!.from)).reverse();
      const opacity = spec.stacked ? FILLED.stack : FILLED.own;
      const d = `M${[...upper, ...lower].map((point) => point.join(',')).join(' L')} Z`;
      svg.append(svgNode('path', { d, fill: color, 'fill-opacity': opacity, stroke: 'none' }));
    }
    const d = own.flatMap((mark, i) =>
      mark ? [`${i === 0 || !own[i - 1] ? 'M' : 'L'}${pointAt(i, mark.to).join(',')}`] : [],
    );
    svg.append(
      svgNode('path', {
        d: d.join(' '),
        fill: 'none',
        stroke: color,
        'stroke-width': 2 * z,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }),
    );
  });
  marks.forEach((own, si) => {
    own.forEach((mark, i) => {
      if (mark?.value == null) {
        return;
      }
      const [cx, cy] = pointAt(i, mark.to);
      // An area has its values where the pointer finds them, without a marker.
      const look: Record<string, string | number> = isArea
        ? { r: 8 * z, fill: 'transparent' }
        : { r: 4 * z, fill: chartColor(spec, si), stroke: SURFACE, 'stroke-width': 2 * z };
      svg.append(titled(svgNode('circle', { cx, cy, ...look }), tip(drawing, si, i, mark)));
      if (spec.dataLabels) {
        svg.append(label(formatNumber(mark.value), cx, cy - (isArea ? 5 : 8) * z, plot.size, { fill: INK }));
      }
    });
  });
}

/** Bars, lines or areas between a value axis and the names of the categories. */
export function cartesian(spec: ChartSpec, data: ChartData, f: Frame, words: ChartWords): void {
  const drawing: Drawing = { spec, data, marks: marksOf(spec, data), f, words };
  const plot = axes(drawing);
  if (hasBars(spec)) {
    bars(drawing, plot);
  } else {
    lines(drawing, plot);
  }
}
