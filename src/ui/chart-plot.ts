// SPDX-License-Identifier: MIT
/**
 * The charts with two axes: bars, lines and areas, each series from zero or
 * on top of the one before. Bars are thin with a rounded data end, lines 2px
 * with ringed markers, areas a wash under such a line; gridlines are
 * hairlines. One chart may have series of all three, and a second value axis
 * at the right for some of them. A chart lies on its side or runs backwards
 * by where {@link Plot.at} puts a value, and is drawn the same otherwise.
 * What is set for an axis by hand may leave out some of the values. The
 * points of a scatter chart are the marks of such lines, placed by an axis
 * of numbers in place of the names of categories.
 */
import type { NumberFormat } from '../core/workbook/cell-style';
import { type ChartAxis, WHOLE_SHARES } from '../core/workbook/chart-axes';
import { type LineLook, lineOf } from '../core/workbook/chart-lines';
import {
  chartColor,
  type ChartData,
  type ChartSpec,
  type ChartType,
  hasShares,
  labelPartsOf,
  reachesEdges,
  seriesOn,
  seriesType,
  stackOf,
  valueAxisOf,
} from '../core/workbook/sheet-charts';
import {
  type ChartWords,
  fit,
  formatNumber,
  formatShare,
  type Frame,
  label,
  labelTexts,
  onMark,
  placeName,
  seriesName,
  titled,
  widthOf,
} from './chart-parts';
import { lineNode, markNode, pathThrough, type Point } from './chart-marks';
import { axisLines } from './chart-scale';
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

/** One value axis: where it begins and ends, the values it has lines at, and where they are. */
interface Scale {
  from: number;
  to: number;
  lines: readonly number[];
  /** How a value is written along it; nothing when its numbers are not shown. */
  named(v: number): string;
  /** The place of a value on the screen: across for bars that lie, and down for the others. */
  along(v: number): number;
}

/** The axes: where a value and a category are on the screen. */
interface Plot {
  /** Whether the bars lie on their side. */
  lies: boolean;
  /** The width of one category's band. */
  band: number;
  size: number;
  /** The point of the value `v` of series `si` at `place` ({@link placeOf}). */
  at(si: number, place: number, v: number): [x: number, y: number];
  /** The value of the axis of series `si` that is nearest to `v`. */
  within(si: number, v: number): number;
  /** Whether that point is within the axes. */
  shows(si: number, place: number, v: number): boolean;
  /** Where lines go that the axes may cut off. */
  lined: SVGElement;
}

interface Drawing {
  spec: ChartSpec;
  data: ChartData;
  /** For each series, a mark for each category. */
  marks: ReadonlyArray<ReadonlyArray<Mark | null>>;
  f: Frame;
  /** Where the labels at the values go: over every mark, each of which is still under the pointer. */
  labels: SVGElement;
  words: ChartWords;
}

const isBar = (type: ChartType): boolean => type === 'bar' || type === 'horizontalBar';

/**
 * Where each value is drawn. The series of the chart's own type may be in
 * stacks, one for each value axis, where bars below zero go down from it on
 * their own. An area, and a line in a stack, goes to zero where a value is
 * missing: a gap would be one in those above it too.
 */
function marksOf(spec: ChartSpec, data: ChartData): Drawing['marks'] {
  const marks: Array<Array<Mark | null>> = data.series.map(() => []);
  for (const isSecond of [false, true]) {
    const all = seriesOn(spec, data.series.length, isSecond);
    const isShares = hasShares(spec, all);
    const inStack = all.filter((si) => stackOf(spec, seriesType(spec, si)));
    const totals = data.categories.map((_, i) =>
      inStack.reduce((sum, si) => sum + Math.abs(data.series[si].values[i] ?? 0), 0),
    );
    const above = totals.map(() => 0);
    const below = totals.map(() => 0);
    for (const si of all) {
      const type = seriesType(spec, si);
      const isStacked = inStack.includes(si);
      const goesOn = type === 'area' || (type === 'line' && isStacked);
      const { values, x } = data.series[si];
      marks[si] = values.map((value, i) => {
        if ((value === null && !goesOn) || (type === 'scatter' && x?.[i] == null)) {
          return null;
        }
        if (!isStacked) {
          return { value, from: 0, to: value ?? 0, share: null };
        }
        const share = isShares ? (value ?? 0) / (totals[i] || 1) : null;
        const length = share ?? value ?? 0;
        const stack = isBar(type) && length < 0 ? below : above;
        const from = stack[i];
        stack[i] += length;
        return { value, from, to: stack[i], share };
      });
    }
  }
  return marks;
}

interface AxisScale extends Omit<Scale, 'along'> {
  /** The room its values take beside it. */
  width: number;
  along(v: number, length: number): number;
}

/** The least and the greatest of `values` and zero; without zero for points that are all far from it. */
function endsOf(values: readonly number[], isPoints: boolean): [lo: number, hi: number] {
  const lo = values.reduce((least, v) => Math.min(least, v), Infinity);
  const hi = values.reduce((most, v) => Math.max(most, v), -Infinity);
  const isFar = lo * hi > 0 && hi > lo && hi - lo < Math.max(Math.abs(lo), Math.abs(hi)) / 6;
  return isPoints && isFar ? [lo, hi] : [Math.min(0, lo), Math.max(0, hi)];
}

/** The first value axis, or the second one. */
function scaleOf(drawing: Drawing, isSecond: boolean, size: number): AxisScale {
  const { spec, data, marks, words } = drawing;
  const series = seriesOn(spec, marks.length, isSecond);
  const values = series.flatMap((si) => marks[si].flatMap((mark) => (mark ? [mark.to] : [])));
  // Without a format of its own, an axis is written as the cells of its first series.
  const usual = hasShares(spec, series) ? WHOLE_SHARES : data.series[series[0]]?.format;
  const rooms = series.map((si) => roomForLabels(drawing, si, size));
  const room = [0, 1].map((end) => Math.max(0, ...rooms.map((own) => own[end])));
  const ends = endsOf(values, spec.type === 'scatter');
  return numbered(ends, valueAxisOf(spec, isSecond), usual, room, size, words);
}

/** The axis that says where the points of a scatter chart are. */
function placesScale({ spec, data, marks, words }: Drawing, size: number): AxisScale {
  const places = data.series.flatMap(({ x = [] }, si) =>
    x.filter((v, i): v is number => v !== null && marks[si][i] !== null),
  );
  return numbered(endsOf(places, true), spec.xAxis, data.series[0].xFormat, [0, 0], size, words);
}

/**
 * An axis of numbers from `lo` to `hi`, as far as `axis` does not say
 * otherwise, written like `usual` when it has no format. At its low and high
 * ends is `room` for other things; `along` gives the distance of a value from
 * its low end when it is `length` long.
 */
function numbered(
  [lo, hi]: readonly [number, number],
  axis: ChartAxis = {},
  usual: NumberFormat | undefined,
  [low, high]: readonly number[],
  size: number,
  words: ChartWords,
): AxisScale {
  const format = axis.format === undefined ? usual : axis.format;
  const written = (v: number): string => formatNumber(v, format, words).trim();
  // Shares may add up to a hair more than all.
  const lines = axisLines(Number(lo.toPrecision(12)), Number(hi.toPrecision(12)), axis, written);
  const { from, to } = lines;
  const named = axis.hidden ? (): string => '' : written;
  return {
    ...lines,
    named,
    width: Math.max(0, ...lines.lines.map((v) => widthOf(named(v), size))),
    along: (v, length) => ((v - from) / (to - from)) * Math.max(1, length - low - high) + low,
  };
}

/** The value axes with their gridlines, the names of the categories, and the titles of all. */
function axes(drawing: Drawing): Plot {
  const { spec, data, f } = drawing;
  const { svg, z } = f;
  const size = 10 * z;
  const lies = spec.type === 'horizontalBar';
  const second = seriesOn(spec, data.series.length, true);
  const own = scaleOf(drawing, false, size);
  const other = second.length > 0 ? scaleOf(drawing, true, size) : null;
  const lower = spec.type === 'scatter' ? placesScale(drawing, size) : null;
  const isNameless = spec.xAxis?.hidden === true;
  const nameW = isNameless || lower ? 0 : Math.max(0, ...data.categories.map((name) => widthOf(name, size)));
  // From the outside in: a title at the left and one below, then what stands along the axes.
  const [leftTitle, lowTitle] = lies ? [spec.xTitle, spec.yTitle] : [spec.yTitle, spec.xTitle];
  const rightTitle = other ? spec.y2Title : undefined;
  const titleH = size + 6 * z;
  const left = f.x + (leftTitle ? titleH : 0) + (lies ? Math.min(nameW, f.w * 0.35) : own.width) + 6 * z;
  const isLowEmpty = lies ? own.width === 0 : isNameless;
  const bottom = f.y + f.h - (lowTitle ? titleH : 0) - (isLowEmpty ? 2 * z : titleH);
  const top = f.y + size / 2;
  // The last value under the axis needs room for its half.
  const last = (lies ? own.width : (lower?.width ?? 0)) / 2;
  const beside = other ? other.width + 6 * z + (rightTitle ? titleH : 0) : last;
  const width = Math.max(1, f.x + f.w - left - beside);
  const height = Math.max(1, bottom - top);
  axisTitles(f, [leftTitle, rightTitle, lowTitle], { left, width, bottom }, size);
  const count = Math.max(1, data.categories.length);
  const band = (lies ? height : width) / count;
  const place = (scale: AxisScale): Scale => ({
    ...scale,
    along: (v) => (lies ? left + scale.along(v, width) : bottom - scale.along(v, height)),
  });
  const [first, next] = [place(own), other && place(other)];
  const area = { left, top, width, height };
  const places = lower && across(lower, left, width, spec.reverse === true);
  if (places) gridlines(f, places, { lies: true, isPlain: spec.xAxis?.noLines === true, ...area }, size);
  gridlines(f, first, { lies, isPlain: spec.yAxis?.noLines === true, ...area }, size);
  if (next) numbersBeside(f, next, left + width, size);
  const scale = (si: number): Scale => (next && second.includes(si) ? next : first);
  const at: Plot['at'] = (si, from, v) => {
    const along = scale(si).along(v);
    if (places) {
      return [places.along(from), along];
    }
    const beside = (spec.reverse ? count - from : from) * band;
    return lies ? [along, top + beside] : [left + beside, along];
  };
  const within: Plot['within'] = (si, v) => Math.min(scale(si).to, Math.max(scale(si).from, v));
  const shows: Plot['shows'] = (si, place, v) =>
    within(si, v) === v && (!places || (place >= places.from && place <= places.to));
  const isCut = drawing.marks.some((all, si) =>
    all.some((mark, i) => mark && !shows(si, placeOf(drawing, si, i), mark.to)),
  );
  const plot: Plot = { lies, band, size, at, within, shows, lined: isCut ? cutTo(f, area) : svg };
  if (!isNameless && !places) {
    categoryNames(drawing, plot, {
      x: f.x + (leftTitle ? titleH : 0),
      left,
      right: left + width,
      bottom,
    });
  }
  return plot;
}

/** The titles at the left, at the right and below, around a plot that ends at `bottom`. */
function axisTitles(
  { svg, z, x: from, y, w, h }: Frame,
  [leftTitle, rightTitle, lowTitle]: ReadonlyArray<string | undefined>,
  { left, width, bottom }: Record<'left' | 'width' | 'bottom', number>,
  size: number,
): void {
  const turned = (text: string, x: number): void => {
    const middle = y + (bottom - y) / 2;
    const look = { transform: `rotate(-90 ${x} ${middle})` };
    svg.append(label(fit(text, bottom - y, size), x, middle, size, look));
  };
  if (leftTitle) turned(leftTitle, from + size);
  if (rightTitle) turned(rightTitle, from + w - 3 * z);
  if (lowTitle) svg.append(label(fit(lowTitle, w, size), left + width / 2, y + h, size));
}

/** The numbers of the second value axis, right of `x`, where the plot ends. */
function numbersBeside({ svg, z }: Frame, { lines, named, along }: Scale, x: number, size: number): void {
  for (const v of lines) {
    svg.append(label(named(v), x + 6 * z, along(v) + size * 0.35, size, { 'text-anchor': 'start' }));
  }
}

/** The axis `own` of the places of points from `left` on, or from the other end of `width` when it is turned. */
const across = (own: AxisScale, left: number, width: number, isTurned: boolean): Scale => ({
  ...own,
  along: (v) => left + (isTurned ? width - own.along(v, width) : own.along(v, width)),
});

/** A part of the picture that shows nothing outside the plot, but a line along its edge whole. */
function cutTo({ svg, z }: Frame, { left, top, width, height }: PlotArea): SVGElement {
  const [x, y, w, h] = [left, top - 2 * z, width, height + 4 * z];
  const box = { x, y, width: w, height: h, viewBox: `${x} ${y} ${w} ${h}`, overflow: 'hidden' };
  const own = svgNode('svg', box);
  svg.append(own);
  return own;
}

type PlotArea = Record<'left' | 'top' | 'width' | 'height', number>;

/** The lines of a value axis across the plot, each with its value; in a plain chart only the one that bars stand on. */
function gridlines(
  { svg, z }: Frame,
  { from, to, lines, named, along }: Scale,
  { lies, isPlain, left, top, width, height }: { lies: boolean; isPlain: boolean } & PlotArea,
  size: number,
): void {
  const bottom = top + height;
  const base = Math.min(to, Math.max(from, 0));
  for (const v of lines.includes(base) ? lines : [...lines, base]) {
    if (isPlain && v !== base) {
      continue;
    }
    const at = along(v);
    const ends = lies
      ? { x1: at, x2: at, y1: top, y2: bottom }
      : { x1: left, x2: left + width, y1: at, y2: at };
    svg.append(svgNode('line', { ...ends, stroke: v === base ? BASELINE : GRID, 'stroke-width': 1 }));
  }
  const texts = lines.map(named);
  if (texts.every((text) => text === '')) {
    return;
  }
  const room = lies ? Math.max(...texts.map((text) => widthOf(text, size))) + 6 * z : size;
  const apart = Math.abs(along(lines[1] ?? to) - along(lines[0]));
  const every = Math.max(1, Math.ceil(room / Math.max(apart, 1e-6)));
  lines.forEach((v, i) => {
    if (i % every !== 0) {
      return;
    }
    const at = along(v);
    svg.append(
      lies
        ? label(texts[i], at, bottom + size + 4 * z, size)
        : label(texts[i], left - 6 * z, at + size * 0.35, size, { 'text-anchor': 'end' }),
    );
  });
}

/** The names of the categories below the plot, or left of bars that lie, from `x` on. */
function categoryNames(
  drawing: Drawing,
  { lies, band, size, at }: Plot,
  { x: from, left, right, bottom }: Record<'x' | 'left' | 'right' | 'bottom', number>,
): void {
  const { svg, z } = drawing.f;
  // Every k-th name, so neighbours never collide.
  const every = Math.max(1, Math.ceil((size * (lies ? 1.4 : 4)) / band));
  drawing.data.categories.forEach((name, i) => {
    if (i % every !== 0) {
      return;
    }
    const [x, y] = at(0, placeOf(drawing, 0, i), 0);
    if (lies) {
      const text = fit(name, left - 6 * z - from, size);
      svg.append(label(text, left - 6 * z, y + size * 0.35, size, { 'text-anchor': 'end' }));
    } else {
      // The names at the ends of an area do not go past them.
      const anchor = x <= left + 1 ? 'start' : x >= right - 1 ? 'end' : 'middle';
      const text = fit(name, band * every - 4 * z, size);
      svg.append(label(text, x, bottom + size + 4 * z, size, { 'text-anchor': anchor }));
    }
  });
}

/** What the label at the value `i` of the series `si` says; nothing when it has none. */
function labelOf({ spec, data, words }: Drawing, si: number, i: number): string {
  return labelTexts(spec, data, si, i, 0, labelPartsOf(spec, si), words).join(' ');
}

/** The room the labels next to the marks of a series need at the low and the high end of its value axis. */
function roomForLabels(drawing: Drawing, si: number, size: number): [low: number, high: number] {
  const { spec, marks, f } = drawing;
  const { z } = f;
  const type = seriesType(spec, si);
  if (labelPartsOf(spec, si).length === 0 || (stackOf(spec, type) && isBar(type))) {
    return [0, 0];
  }
  const values = marks[si].flatMap((mark, i) => (mark?.value == null ? [] : [[mark.value, i] as const]));
  const room =
    type === 'horizontalBar'
      ? Math.max(0, ...values.map(([, i]) => widthOf(labelOf(drawing, si, i), size))) + 6 * z
      : size + 2 * z;
  return [isBar(type) && values.some(([v]) => v < 0) ? room : 0, room];
}

/**
 * Where the value `i` of the series `si` is: in the middle of the band of its
 * category, counted in bands from where these begin, but areas go from edge
 * to edge. A point is at a number of the lower axis.
 */
function placeOf({ spec, data }: Drawing, si: number, i: number): number {
  if (spec.type === 'scatter') {
    return data.series[si].x?.[i] ?? 0;
  }
  const count = data.categories.length;
  return reachesEdges(spec, data.series.length) && count > 1 ? (i / (count - 1)) * count : i + 0.5;
}

function tip({ spec, data, words }: Drawing, si: number, i: number, { value, share }: Mark): string {
  const part = share === null ? '' : ` (${formatShare(share)})`;
  const written = formatNumber(value!, data.series[si].format, words).trim();
  const place = placeName(spec, data, si, i, words);
  return `${seriesName(data, si, words)}: ${spec.type === 'scatter' ? `(${place}, ${written})` : `${place} = ${written}${part}`}`;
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

/**
 * The bars next to each other in one band: a series each, or those of one
 * stack together. Each value axis has a stack of its own.
 */
function barsAcross(spec: ChartSpec, count: number): number[][] {
  const stacks = [false, true].flatMap((isSecond) => {
    const own = seriesOn(spec, count, isSecond).filter((si) => isBar(seriesType(spec, si)));
    return isBar(spec.type) && spec.stacked && own.length > 0 ? [own] : own.map((si) => [si]);
  });
  return stacks.sort(([a], [b]) => a - b);
}

/** Bars side by side in each category's band, or in stacks with thin gaps between their parts. */
function bars(drawing: Drawing, plot: Plot): void {
  const { spec, data, f } = drawing;
  const { z } = f;
  const all = barsAcross(spec, data.series.length);
  const gap = 2 * z;
  const beside = Math.max(1, all.length);
  const thick = Math.max(1, Math.min(24 * z, (plot.band * 0.8 - gap * (beside - 1)) / beside));
  const group = thick * beside + gap * (beside - 1);
  all.forEach((stack, n) => {
    const middle = n * (thick + gap) + thick / 2 - group / 2;
    barStack(drawing, plot, stack, middle / plot.band, thick);
  });
}

/** The bars of the series `stack`, `thick` wide and `middle` bands from the middle of each category's. */
function barStack(
  drawing: Drawing,
  { lies, size, at, within }: Plot,
  stack: readonly number[],
  middle: number,
  thick: number,
): void {
  const { spec, marks, f, labels } = drawing;
  const { z } = f;
  const isStacked = isBar(spec.type) && spec.stacked !== undefined;
  // The bar at the end of the stack, and of the one below zero.
  const ends = new Map<string, Mark>();
  for (const si of stack) {
    marks[si].forEach((mark, i) => mark?.value && ends.set(`${i} ${mark.value > 0 ? '+' : '-'}`, mark));
  }
  const isEnd = (mark: Mark, i: number): boolean =>
    !isStacked || ends.get(`${i} +`) === mark || ends.get(`${i} -`) === mark;
  for (const si of stack) {
    marks[si].forEach((mark, i) => {
      if (mark?.value == null) {
        return;
      }
      const place = i + 0.5 + middle;
      const [from, to] = [mark.from, mark.to].map((v) => at(si, place, within(si, v)));
      const [along, across] = lies ? [0, 1] : [1, 0];
      const end = to[along];
      const length = Math.abs(end - from[along]);
      if (length === 0 && mark.from !== mark.to) {
        // It is not where the axis goes.
        return;
      }
      const parted = mark.from === 0 ? 0 : Math.min(2 * z, length / 2);
      const base = from[along] + (end < from[along] ? -parted : parted);
      const path = barPath(lies, to[across] - thick / 2, thick, base, end, isEnd(mark, i) ? 4 * z : 0);
      const bar = svgNode('path', { d: path, fill: chartColor(spec, si) });
      f.svg.append(titled(bar, tip(drawing, si, i, mark)));
      const text = labelOf(drawing, si, i);
      if (text === '') {
        return;
      }
      if (isStacked) {
        // In the middle of its bar, when it has room there.
        const room = lies ? widthOf(text, size) : size;
        const [x, y] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
        if (length >= room + 2 * z) {
          labels.append(label(text, x, y + size * 0.35, size, onMark(z)));
        }
      } else if (lies) {
        const isBelow = mark.value < 0;
        const x = end + (isBelow ? -4 : 4) * z;
        const look = { ...onMark(z), 'text-anchor': isBelow ? 'end' : 'start' };
        labels.append(label(text, x, to[1] + size * 0.35, size, look));
      } else {
        const y = mark.value >= 0 ? end - 4 * z : end + size + 2 * z;
        labels.append(label(text, to[0], y, size, onMark(z)));
      }
    });
  }
}

/** What an area is filled with of its color: one in a stack hides none, others show through. */
const FILLED = { stack: 0.7, own: 0.25 };

/** A line for each of `series`, with a gap where a value is missing; for areas, over what it is the edge of. */
function lines(drawing: Drawing, plot: Plot, series: readonly number[]): void {
  const { spec, marks, f, labels } = drawing;
  const { svg, z } = f;
  const isArea = (si: number): boolean => seriesType(spec, si) === 'area';
  // An area has its values where the pointer finds them, without a marker.
  const lookOf = (si: number): LineLook => (isArea(si) ? { marker: 'none' } : lineOf(spec, si));
  const pointAt = (si: number, i: number, v: number): [number, number] =>
    plot.at(si, placeOf(drawing, si, i), v);
  for (const si of series) {
    const own = marks[si];
    const color = chartColor(spec, si);
    if (isArea(si)) {
      const upper = own.map((mark, i) => pointAt(si, i, mark!.to));
      const lower = own.map((mark, i) => pointAt(si, i, mark!.from)).reverse();
      const opacity = stackOf(spec, 'area') ? FILLED.stack : FILLED.own;
      const d = `M${[...upper, ...lower].map((point) => point.join(',')).join(' L')} Z`;
      plot.lined.append(svgNode('path', { d, fill: color, 'fill-opacity': opacity, stroke: 'none' }));
    }
    // The line has a gap where a value is missing.
    const runs: Point[][] = [];
    own.forEach((mark, i) => {
      if (!mark) return;
      if (i === 0 || !own[i - 1]) runs.push([]);
      runs[runs.length - 1].push(pointAt(si, i, mark.to));
    });
    const look = lookOf(si);
    const d = runs.map((run) => pathThrough(run, look.smooth)).join(' ');
    plot.lined.append(...lineNode(d, look, color, z));
  }
  for (const si of series) {
    marks[si].forEach((mark, i) => {
      if (mark?.value == null || !plot.shows(si, placeOf(drawing, si, i), mark.to)) {
        return;
      }
      const { marker } = lookOf(si);
      const [cx, cy] = pointAt(si, i, mark.to);
      const node = markNode(marker, [cx, cy], chartColor(spec, si), z);
      svg.append(titled(node, tip(drawing, si, i, mark)));
      const text = labelOf(drawing, si, i);
      if (text !== '') {
        const y = cy - (marker === 'none' ? 5 : 8) * z;
        labels.append(label(text, cx, y, plot.size, onMark(z)));
      }
    });
  }
}

/** Bars, lines and areas between a value axis, or two, and the names of the categories. */
export function cartesian(spec: ChartSpec, data: ChartData, f: Frame, words: ChartWords): void {
  const labels = svgNode('g', { 'pointer-events': 'none' });
  const drawing: Drawing = { spec, data, marks: marksOf(spec, data), f, labels, words };
  const plot = axes(drawing);
  const all = data.series.map((_, si) => si);
  const of = (type: ChartType): number[] => all.filter((si) => seriesType(spec, si) === type);
  // Areas are behind the bars, and lines before them.
  lines(drawing, plot, of('area'));
  bars(drawing, plot);
  lines(drawing, plot, [...of('line'), ...of('scatter')]);
  f.svg.append(labels);
}
