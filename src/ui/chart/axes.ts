// SPDX-License-Identifier: MIT
/**
 * The axes of a chart that has two of them (`plot.ts`): their lines, numbers,
 * names and titles, and where a value and a category are between them. A
 * chart lies on its side or runs backwards by where {@link Plot.at} puts a
 * value, and is drawn the same otherwise. What is set for an axis by hand may
 * leave out some of the values.
 */
import type { NumberFormat } from '../../core/workbook/cell/style';
import { errorsAt } from '../../core/workbook/chart/analysis';
import { type ChartAxis, WHOLE_SHARES } from '../../core/workbook/chart/axes';
import { dayAfter, unitAt } from '../../core/workbook/chart/dates';
import {
  hasExtras,
  hasOppositeValues,
  hasPlaces,
  hasShares,
  isBar,
  isDeep,
  labelPlaceOf,
  reachesEdges,
  seriesOn,
  seriesType,
  stackOf,
  valueAxisOf,
} from '../../core/workbook/sheet/charts';
import { bubbleSizes } from './bubbles';
import {
  BASELINE,
  type ChartWords,
  fit,
  formatNumber,
  type Frame,
  GRID,
  label,
  SURFACE,
  THIN_GRID,
  titleHeight,
  titleLines,
  titleStep,
  widthOf,
} from './parts';
import { axisLines, endsOf, linesBetween, partsIn, powerLines } from './scale';
import { besideTable, drawTable, heightOf, roomOfTable, type TableRoom } from './table';
import { type Drawing, inBands, labelOf, placeOf } from './values';
import { svgNode } from '../svg';

/** One value axis: where it begins and ends, the values it has lines at, and where they are. */
interface Scale {
  from: number;
  to: number;
  lines: readonly number[];
  /** Those of the thinner lines. */
  between: readonly number[];
  /** How a value is written along it; nothing when its numbers are not shown. */
  named(v: number): string;
  /** The place of a value on the screen: across for bars that lie, and down for the others. */
  along(v: number): number;
}

/** The axes: where a value and a category are on the screen. */
export interface Plot {
  /** Whether the bars lie on their side. */
  lies: boolean;
  /** The width of one category's band. */
  band: number;
  size: number;
  /** How far behind the front of a body its back is, across and down. */
  back: readonly [across: number, down: number];
  /** The point of the value `v` of series `si` at `place` (`placeOf`). */
  at(si: number, place: number, v: number): [x: number, y: number];
  /** The value of the axis of series `si` that is nearest to `v`. */
  within(si: number, v: number): number;
  /** Whether that point is within the axes. */
  shows(si: number, place: number, v: number): boolean;
  /** Where lines go that end within the axes, unless these leave some values out. */
  lined(): SVGElement;
  /** The same for lines that go on anywhere. */
  cut(): SVGElement;
}

export interface AxisScale extends Omit<Scale, 'along'> {
  /** The room its values take beside it. */
  width: number;
  along(v: number, length: number): number;
}

/** How far the values `own` of the series `si` may be off along the lower axis, or that of the values. */
function reachOf(
  { spec, data }: Drawing,
  si: number,
  own: ReadonlyArray<number | null>,
  isLower: boolean,
): number[] {
  const all = hasExtras(spec, data.series.length, si) ? (spec.errors?.[si] ?? []) : [];
  return all.flatMap((errors, n) =>
    (errors.along === 'x') !== isLower
      ? []
      : errorsAt(errors, own, data.series[si].off?.[n]).flatMap((off, i) =>
          off === null ? [] : [own[i]! - off[0], own[i]! + off[1]],
        ),
  );
}

/** The first value axis, or the second one. */
export function scaleOf(drawing: Drawing, isSecond: boolean, size: number): AxisScale {
  const { spec, data, marks, f } = drawing;
  const series = seriesOn(spec, marks.length, isSecond);
  const values = series.flatMap((si) => [
    ...marks[si].flatMap((mark) => (mark ? [mark.to] : [])),
    ...reachOf(drawing, si, data.series[si].values, false),
  ]);
  const isShares = hasShares(spec, series);
  // Without a format of its own, an axis is written as the cells of its first series.
  const usual = isShares ? WHOLE_SHARES : data.series[series[0]]?.format;
  // An area is seen as large as it is, from zero on, and shares are never more than all.
  const isFromZero = series.some((si) => seriesType(spec, si) === 'area');
  // Shares may add up to a hair more than all.
  const share = (v: number): number => Number(v.toPrecision(12));
  const ends = isShares
    ? ([share(Math.min(0, ...values)), share(Math.max(0, ...values))] as const)
    : endsOf(values, isFromZero);
  const isAcross = spec.type === 'horizontalBar';
  const length = isAcross ? f.w * 0.9 : spec.type === 'radar' ? f.h / 2 - size * 2 : f.h - size * 2;
  const rooms = series.map((si) => roomForLabels(drawing, si, size));
  const room = (from: number, to: number): readonly number[] =>
    spec.type === 'bubble'
      ? roomForBubbles(drawing, (si, i) => marks[si][i]?.to, from, to, length)
      : [0, 1].map((end) => Math.max(0, ...rooms.map((own) => own[end])));
  return numbered(
    drawing,
    { values, ends, usual, room, isAcross, length },
    valueAxisOf(spec, isSecond),
    size,
  );
}

/** The axis that says where the points of a scatter or bubble chart are. */
function placesScale(drawing: Drawing, size: number): AxisScale {
  const { spec, data, marks, f } = drawing;
  const places = data.series.flatMap(({ x = [] }, si) => [
    ...x.filter((v, i): v is number => v !== null && marks[si][i] !== null),
    ...reachOf(drawing, si, x, true),
  ]);
  const length = f.w * 0.9;
  const room = (from: number, to: number): readonly number[] =>
    roomForBubbles(drawing, (si, i) => data.series[si].x?.[i], from, to, length);
  const values = { values: places, ends: endsOf(places, false), usual: data.series[0].xFormat };
  return numbered(drawing, { ...values, room, isAcross: true, length }, spec.xAxis, size);
}

/** The room that the bubbles need beyond the low and the high end of an axis on which they are `at` some values. */
function roomForBubbles(
  drawing: Drawing,
  at: (si: number, i: number) => number | null | undefined,
  from: number,
  to: number,
  length: number,
): [low: number, high: number] {
  const { spec, marks } = drawing;
  let [low, high] = [0, 0];
  if (spec.type === 'bubble') {
    const { radius } = bubbleSizes(drawing);
    marks.forEach((own, si) =>
      own.forEach((_, i) => {
        const v = at(si, i);
        if (v == null || v < from || v > to) return;
        const along = ((v - from) / (to - from)) * length;
        low = Math.max(low, radius(si, i) - along);
        high = Math.max(high, radius(si, i) - (length - along));
      }),
    );
  }
  return [low, high];
}

/** What an axis of numbers is for. */
interface Numbered {
  values: readonly number[];
  ends: readonly [number, number];
  /** How its numbers are written when it has no format. */
  usual: NumberFormat | undefined;
  /** The room for other things at its low and high ends, once it is known from where to where it goes. */
  room(from: number, to: number): readonly number[];
  /** Whether its numbers stand next to each other. */
  isAcross: boolean;
  /** About how long it is. */
  length: number;
}

/**
 * An axis of numbers, as far as `axis` does not say otherwise. `along` gives
 * the distance of a value from its low end when it is `length` long.
 */
function numbered(
  { words }: Drawing,
  { values, ends, usual, room, isAcross, length: about }: Numbered,
  axis: ChartAxis = {},
  size: number,
): AxisScale {
  const { log, unit = 1 } = axis;
  const format = axis.format === undefined ? usual : axis.format;
  const written = (v: number): string => formatNumber(v / unit, format, words).trim();
  const longest = Math.max(...ends.map((v) => widthOf(written(Number(v.toPrecision(2))), size)));
  const parts = partsIn(about, isAcross ? longest * 1.4 + size : size * 1.7);
  const lines = log === undefined ? axisLines(ends, axis, parts, written) : powerLines(values, axis, log);
  const { from, to } = lines;
  const named = axis.hidden ? (): string => '' : written;
  const place =
    log === undefined ? (v: number): number => v : (v: number): number => Math.log(Math.max(v, from / 1e6));
  const [start, end] = [place(from), place(to)];
  const [low, high] = room(from, to);
  return {
    ...lines,
    between: axis.minorLines ? linesBetween(lines, log) : [],
    named,
    width: Math.max(0, ...lines.lines.map((v) => widthOf(named(v), size))),
    along: (v, length) => ((place(v) - start) / (end - start)) * Math.max(1, length - low - high) + low,
  };
}

/** The title `text` of an axis, and what its numbers are so many of. */
const titleOf = (
  text: string | undefined,
  { unit }: ChartAxis = {},
  words: ChartWords,
): string | undefined =>
  unit === undefined ? text : [text, `(${words.unit(unit)})`].filter(Boolean).join(' ');

/** How the names of the categories stand below the plot, and the room they take. */
interface Names {
  isTurned: boolean;
  /** Every how many-th is shown, so neighbours never collide. */
  every: number;
  height: number;
}

/** The names `all` below bands `band` wide: turned when they do not fit next to each other. */
function namesBelow(all: readonly string[], band: number, size: number, z: number, most: number): Names {
  const longest = Math.max(0, ...all.map((name) => widthOf(name, size)));
  if (longest + 6 * z <= band || all.length < 2) {
    return { isTurned: false, every: 1, height: 0 };
  }
  const height = Math.min(longest, 90 * z, most) * Math.SQRT1_2;
  return { isTurned: true, every: Math.max(1, Math.ceil((size * 1.5) / band)), height };
}

/** What stands along the axes of a chart, and the room it leaves for the plot. */
interface Room {
  /** The value axes, the one of places for points, and the names of the categories. */
  own: AxisScale;
  other: AxisScale | null;
  lower: AxisScale | null;
  names: Names;
  /** The table of the values, and how far below the plot it is. */
  table: TableRoom | null;
  under: number;
  sides: Sides;
  /** How far the wall behind bodies is moved to the right and up. */
  back: Plot['back'];
  area: PlotArea;
}

/** The lines of the titles of the axes: beside the plot, at its other side, and below it or above; none is empty. */
interface Titles {
  sideTitle: readonly string[];
  endTitle: readonly string[];
  lowTitle: readonly string[];
}

/** A title may be longer than its axis, and takes more lines where it is longer than the chart. */
function titlesOf({ spec, words, f: { w, h, text } }: Drawing): Titles {
  const xTitle = titleOf(spec.xTitle, hasPlaces(spec.type) ? spec.xAxis : {}, words);
  const yTitle = titleOf(spec.yTitle, spec.yAxis, words);
  const endTitle = titleOf(spec.y2Title, spec.y2Axis, words);
  const [side, low] = spec.type === 'horizontalBar' ? [xTitle, yTitle] : [yTitle, xTitle];
  return {
    sideTitle: side ? titleLines(side, h, w, text) : [],
    endTitle: endTitle ? titleLines(endTitle, h, w, text) : [],
    lowTitle: low ? titleLines(low, w, h, text) : [],
  };
}

/** The room that a title takes, 0 for none. */
const roomForTitle = (lines: readonly string[], { z, text }: Frame): number =>
  lines.length > 0 ? titleHeight(lines, text) + 6 * z : 0;

/** From where to where the plot is, across: what stands along the axes is beside it. */
function acrossOf(
  drawing: Drawing,
  { own, other, lower }: Pick<Room, 'own' | 'other' | 'lower'>,
  { sideTitle, endTitle }: Titles,
  isRight: boolean,
  depth: number,
): Pick<PlotArea, 'left' | 'width'> {
  const { spec, data, f } = drawing;
  const { z, text: size } = f;
  const lies = spec.type === 'horizontalBar';
  const [beside, atEnd] = [roomForTitle(sideTitle, f), roomForTitle(endTitle, f)];
  // From the outside in: the title, then the names or the numbers.
  const names = lies && !spec.xAxis?.hidden ? data.categories.map((name) => widthOf(name, size)) : [0];
  const along = beside + (lies ? Math.min(Math.max(0, ...names), f.w * 0.35) : own.width) + 6 * z;
  // The last value under the axis needs room for its half, as does the first one.
  const last = (lies ? own.width : (lower?.width ?? 0)) / 2;
  const free = other ? other.width + 6 * z + atEnd : last;
  const table = besideTable(drawing);
  const left = f.x + (isRight ? Math.max(last, table) : Math.max(along, beside + table));
  return { left, width: Math.max(1, f.x + f.w - left - (isRight ? along : free) - depth) };
}

/** The room for the plot; the titles of the axes are written around it. */
function roomOf(drawing: Drawing, second: readonly number[]): Room {
  const { spec, data, f, bands } = drawing;
  const { z, text: size } = f;
  const lies = spec.type === 'horizontalBar';
  const own = scaleOf(drawing, false, size);
  const other = second.length > 0 ? scaleOf(drawing, true, size) : null;
  const lower = hasPlaces(spec.type) ? placesScale(drawing, size) : null;
  const isNameless = spec.xAxis?.hidden === true;
  const opposite = [spec.xAxis?.opposite === true, hasOppositeValues(spec, data.series.length)];
  const [isRight, isAbove] = lies ? opposite : opposite.reverse();
  const depth = isDeep(spec, data.series.length) ? Math.min(14 * z, f.w / 12) : 0;
  const titles = titlesOf(drawing);
  const { left, width } = acrossOf(drawing, { own, other, lower }, titles, isRight, depth);
  const table = roomOfTable(drawing, width / (lies ? Math.max(1, data.categories.length) : bands.count));
  const names =
    lies || lower || isNameless || bands.days || table
      ? { isTurned: false, every: 1, height: 0 }
      : namesBelow(data.categories, width / bands.count, size, z, f.h * 0.4);
  const isLowEmpty = lies ? own.width === 0 : isNameless || table !== null;
  const low = isLowEmpty ? 2 * z : Math.max(size + 6 * z, names.height + 8 * z);
  const lowTitleH = roomForTitle(titles.lowTitle, f);
  const under = isAbove ? 2 * z : low;
  const bottom = f.y + f.h - (isAbove ? 0 : lowTitleH) - (table ? heightOf(table) : 0) - under;
  const top = f.y + (isAbove ? lowTitleH + Math.max(low, size / 2) : size / 2) + depth * 0.6;
  const height = Math.max(1, bottom - top);
  const area = { left, top, width, height };
  const back = [depth, -depth * 0.6] as const;
  const room = (isRight ? f.x + f.w - left - width : left - f.x) - roomForTitle(titles.sideTitle, f);
  const sides = { left, right: left + width, top, bottom: top + height, room, back, isRight, isAbove };
  axisTitles(f, { ...titles, endTitle: other ? titles.endTitle : [] }, sides, size);
  return { own, other, lower, names, table, under, sides, back, area };
}

/** The value axes with their gridlines, the names of the categories, and the titles of all. */
export function axes(drawing: Drawing): Plot {
  const { spec, data, f, bands } = drawing;
  const { svg } = f;
  const size = f.text;
  const lies = spec.type === 'horizontalBar';
  const second = seriesOn(spec, data.series.length, true);
  const { own, other, lower, names, table, under, sides, back, area } = roomOf(drawing, second);
  const { left, top, width, height } = area;
  const bottom = top + height;
  const count = bands.count;
  const band = (lies ? height : width) / count;
  const length = lies ? width : height;
  const place = (scale: AxisScale, isSecond: boolean): Scale => {
    const isTurned = valueAxisOf(spec, isSecond).reverse === true;
    const along = (v: number): number =>
      isTurned ? length - scale.along(v, length) : scale.along(v, length);
    return { ...scale, along: (v) => (lies ? left + along(v) : bottom - along(v)) };
  };
  const [first, next] = [place(own, false), other && place(other, true)];
  const behind = f.paint(spec.card?.plot ?? (spec.plotFill ? SURFACE : 'none'), spec.plotFill);
  if (behind !== 'none') svg.append(svgNode('rect', { x: left, y: top, width, height, fill: behind }));
  const places = lower && across(lower, left, width, spec.reverse === true);
  if (places) gridlines(f, places, { lies: true, isPlain: spec.xAxis?.noLines === true }, sides, size);
  gridlines(f, first, { lies, isPlain: spec.yAxis?.noLines === true }, sides, size);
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
  const cut = (): SVGElement => cutTo(f, area);
  const plot: Plot = { lies, band, size, back, at, within, shows, cut, lined: () => (isCut ? cut() : svg) };
  if (!places) {
    const isNameless = spec.xAxis?.hidden === true || (table !== null && !lies);
    if (table) drawTable(drawing, table, { left, top: lies ? bottom + under : bottom, width });
    if (bands.days) {
      dayNames(drawing, plot, sides, isNameless);
    } else {
      if (spec.xAxis?.lines) categoryLines(drawing, plot, sides);
      if (!isNameless) categoryNames(drawing, plot, sides, names);
    }
  }
  return plot;
}

/** The titles of the axes around the plot: beside it, at the end where a second axis is, and below or on top. */
function axisTitles(
  { svg, z, x: from, y, w, h }: Frame,
  { sideTitle, endTitle, lowTitle }: Titles,
  { left, right, top, bottom, isRight, isAbove }: Sides,
  size: number,
): void {
  const start = isAbove ? top : y;
  // In the middle of the plot, as far as a long one is still within the chart then.
  const middleOf = (lines: readonly string[], own: number, first: number, length: number): number => {
    const half = Math.min(length, Math.max(0, ...lines.map((line) => widthOf(line, size)))) / 2;
    return Math.min(first + length - half, Math.max(first + half, own));
  };
  const turned = (lines: readonly string[], x: number): void => {
    const middle = middleOf(lines, (start + bottom) / 2, y, h);
    lines.forEach((line, n) => {
      const across = x + titleStep(n, size);
      svg.append(label(line, across, middle, size, { transform: `rotate(-90 ${across} ${middle})` }));
    });
  };
  const atEnd = (lines: readonly string[]): number => from + w - 3 * z - titleStep(lines.length - 1, size);
  turned(sideTitle, isRight ? atEnd(sideTitle) : from + size);
  turned(endTitle, atEnd(endTitle));
  const middle = middleOf(lowTitle, (left + right) / 2, from, w);
  const first = isAbove ? y + size : y + h - titleStep(lowTitle.length - 1, size);
  lowTitle.forEach((line, n) => svg.append(label(line, middle, first + titleStep(n, size), size)));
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

/**
 * The lines of a value axis across the plot, each with its value; in a plain
 * chart only the one that bars stand on. Behind bodies they are on the wall
 * at the back, and go to the front beside it.
 */
function gridlines(
  { svg, z }: Frame,
  { from, to, lines, between, named, along }: Scale,
  { lies, isPlain }: { lies: boolean; isPlain: boolean },
  { left, right, top, bottom, back: [over, up], isRight, isAbove }: Sides,
  size: number,
): void {
  const base = Math.min(to, Math.max(from, 0));
  const draw = (v: number, stroke: string): void => {
    const at = along(v);
    const points = lies
      ? [`${at},${bottom}`, `${at + over},${bottom + up}`, `${at + over},${top + up}`]
      : [`${left},${at}`, `${left + over},${at + up}`, `${right + over},${at + up}`];
    const ends = lies ? { x1: at, x2: at, y1: top, y2: bottom } : { x1: left, x2: right, y1: at, y2: at };
    svg.append(
      over === 0
        ? svgNode('line', { ...ends, stroke, 'stroke-width': 1 })
        : svgNode('path', { d: `M${points.join(' L')}`, fill: 'none', stroke, 'stroke-width': 1 }),
    );
  };
  for (const v of isPlain ? [] : between) draw(v, THIN_GRID);
  for (const v of lines.includes(base) ? lines : [...lines, base]) {
    if (!isPlain || v === base) draw(v, v === base ? BASELINE : GRID);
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
        ? label(texts[i], at, isAbove ? top + up - 6 * z : bottom + size + 4 * z, size)
        : besidePlot(texts[i], at, { left, right, back: [over, up], isRight }, z, size),
    );
  });
}

/** The sides of the plot, how much room what stands beside it has, and at which sides the axes are. */
interface Sides extends Record<'left' | 'right' | 'top' | 'bottom' | 'room', number>, Pick<Plot, 'back'> {
  isRight: boolean;
  isAbove: boolean;
}

/** The number or name `text` of an axis beside the plot, at the height `y`. */
const besidePlot = (
  text: string,
  y: number,
  { left, right, back: [over], isRight }: Pick<Sides, 'left' | 'right' | 'back' | 'isRight'>,
  z: number,
  size: number,
): SVGElement =>
  label(text, isRight ? right + over + 6 * z : left - 6 * z, y + size * 0.35, size, {
    'text-anchor': isRight ? 'start' : 'end',
  });

/** The name `text` below the plot or on top of it, around `x`: one at its end does not go past it. */
const belowPlot = (text: string, x: number, sides: Sides, z: number, size: number): SVGElement =>
  label(text, x, sides.isAbove ? sides.top + sides.back[1] - 6 * z : sides.bottom + size + 4 * z, size, {
    'text-anchor': x <= sides.left + 1 ? 'start' : x >= sides.right - 1 ? 'end' : 'middle',
  });

/** A line across the plot at `place`, counted in bands. */
function lineAt(
  { f }: Drawing,
  { lies, at }: Plot,
  place: number,
  { left, right, top, bottom }: Sides,
): void {
  const [x, y] = at(0, place, 0);
  const ends = lies ? { x1: left, x2: right, y1: y, y2: y } : { x1: x, x2: x, y1: top, y2: bottom };
  f.svg.append(svgNode('line', { ...ends, stroke: GRID, 'stroke-width': 1 }));
}

/** The lines between the categories, or at each of them where areas go from edge to edge. */
function categoryLines(drawing: Drawing, plot: Plot, sides: Sides): void {
  const { spec, data, bands } = drawing;
  const isAt = reachesEdges(spec, data.series.length);
  if (plot.band < 3 * drawing.f.z) {
    return;
  }
  for (let n = 0; n <= bands.count - (isAt ? 1 : 0); n++) {
    lineAt(drawing, plot, isAt ? inBands(drawing, n) : n, sides);
  }
}

/** The names of the categories below the plot, or left of bars that lie, or at the other sides. */
function categoryNames(
  drawing: Drawing,
  { lies, band, size, at }: Plot,
  sides: Sides,
  { isTurned, every: ofTurned, height }: Names,
): void {
  const { svg, z, x: from, w } = drawing.f;
  const { top, bottom, room, isAbove } = sides;
  const every = lies ? Math.max(1, Math.ceil((size * 1.4) / band)) : ofTurned;
  drawing.data.categories.forEach((name, i) => {
    if (i % every !== 0) {
      return;
    }
    const [x, y] = at(0, placeOf(drawing, 0, i), 0);
    if (lies) {
      svg.append(besidePlot(fit(name, room - 6 * z, size), y, sides, z, size));
    } else if (isTurned) {
      // They end below their bands, or begin on top of them.
      const [ex, ey] = isAbove ? [x, top + sides.back[1] - 4 * z] : [x + size * 0.3, bottom + size * 0.9];
      const look = { 'text-anchor': isAbove ? 'start' : 'end', transform: `rotate(-45 ${ex} ${ey})` };
      // Nor may the outer ones go past the side of the chart.
      const beside = isAbove ? from + w - ex : ex - from;
      const own = Math.min(height / Math.SQRT1_2, beside / Math.SQRT1_2 + size);
      svg.append(label(fit(name, own, size), ex, ey, size, look));
    } else {
      svg.append(belowPlot(fit(name, Math.max(band, size) - 4 * z, size), x, sides, z, size));
    }
  });
}

/** Between how many days, months or years a date may be written. */
const DAY_STEPS = [1, 2, 3, 5, 7, 10, 14, 20, 30, 50, 60, 90, 100, 200, 365, 500, 730, 1000, 2000, 3650];

/** Days along the lower axis at even distances, whether something is there or not. */
function dayNames(drawing: Drawing, plot: Plot, sides: Sides, isNameless: boolean): void {
  const { data, bands, spec, words, f } = drawing;
  const { size, band, lies, at } = plot;
  const { unit, first } = bands.days!;
  const { z } = f;
  const start = data.dates!.find((day) => day !== null && unitAt(day, unit) === first) ?? 0;
  const nameOf = (n: number): string => {
    const day = dayAfter(start, n, unit);
    return day === null ? '' : formatNumber(day, data.dateFormat, words).trim();
  };
  const longest = Math.max(widthOf(nameOf(0), size), widthOf(nameOf(bands.count - 1), size));
  const room = lies ? size * 1.4 : longest + 8 * z;
  const needed = room / band;
  const step = DAY_STEPS.find((own) => own >= needed) ?? Math.ceil(needed);
  const isAt = reachesEdges(spec, data.series.length) && bands.count > 1;
  for (let n = 0; n < bands.count; n += step) {
    const place = inBands(drawing, n);
    if (spec.xAxis?.lines) lineAt(drawing, plot, isAt ? place : n, sides);
    if (isNameless) continue;
    const [x, y] = at(0, place, 0);
    f.svg.append(
      lies
        ? besidePlot(fit(nameOf(n), sides.room - 6 * z, size), y, sides, z, size)
        : belowPlot(nameOf(n), x, sides, z, size),
    );
  }
}

/** The room the labels next to the marks of a series need at the low and the high end of its value axis. */
function roomForLabels(drawing: Drawing, si: number, size: number): [low: number, high: number] {
  const { spec, marks, f } = drawing;
  const { z } = f;
  const type = seriesType(spec, si);
  const place = labelPlaceOf(spec, si);
  if ((stackOf(spec, type) && isBar(type)) || place === 'center' || place?.startsWith('inside')) {
    return [0, 0];
  }
  const texts = marks[si].flatMap((mark, i) => {
    const text = mark?.value == null ? '' : labelOf(drawing, si, i);
    return text === '' ? [] : [[mark!.value!, text] as const];
  });
  if (texts.length === 0) {
    return [0, 0];
  }
  const room =
    type === 'horizontalBar'
      ? Math.max(0, ...texts.map(([, text]) => widthOf(text, size))) + 6 * z
      : size + 2 * z;
  if (isBar(type)) {
    return [texts.some(([v]) => v < 0) ? room : 0, room];
  }
  // Below a line is where its values are lower, unless these run the other way.
  const isTurned = valueAxisOf(spec, seriesOn(spec, marks.length, true).includes(si)).reverse === true;
  return (['below', 'above'] as const).map((own) =>
    place === (isTurned ? { below: 'above', above: 'below' }[own] : own) ? room : 0,
  ) as [number, number];
}
