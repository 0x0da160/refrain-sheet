// SPDX-License-Identifier: MIT
/** The round charts (`view.ts`): a pie of the first series, or a doughnut with a ring for each, the first one inside. */
import { shaded } from '../../core/workbook/chart/looks';
import {
  type ChartData,
  type ChartSpec,
  isDeep,
  labelAt,
  labelPlaceOf,
  pointColor,
  pointFill,
} from '../../core/workbook/sheet/charts';
import {
  BASELINE,
  type ChartWords,
  fit,
  formatNumber,
  formatShare,
  type Frame,
  label,
  labelTexts,
  onMark,
  seriesName,
  SURFACE,
  titled,
  widthOf,
  wrapped,
} from './parts';
import { svgNode } from '../svg';

/** How far into a doughnut of one ring, and of more, its hole goes when that is not set, in percent. */
const HOLES = { one: 55, more: 30 };
/** How high a pie that is drawn as a body looks for its width, and how thick it is. */
const [TILT, THICK] = [0.55, 0.18];
/** How much of the room a pie has at least, however long the labels around it are. */
const LEAST = 0.6;

/** One part of a ring. */
interface Slice {
  i: number;
  share: number;
  /** Where it begins and ends, clockwise from the right. */
  from: number;
  to: number;
  /** How far it is moved out, as a part of the radius. */
  apart: number;
}

/** The parts of the series `si`. A value below zero is as large as one above it. */
function slicesOf({ slices }: ChartSpec, { series }: ChartData, si: number): Slice[] {
  const { values } = series[si];
  const total = values.reduce<number>((sum, v) => sum + Math.abs(v ?? 0), 0);
  let angle = (((slices?.start ?? 0) - 90) * Math.PI) / 180;
  return values.flatMap((v, i) => {
    if (!v) {
      return [];
    }
    const share = Math.abs(v) / total;
    const from = angle;
    angle += share * Math.PI * 2;
    return [{ i, share, from, to: angle, apart: (slices?.apart?.[i] ?? 0) / 100 }];
  });
}

/** Where a round chart is: its middle, how far it goes across, and how high it looks for that. */
interface Place {
  cx: number;
  cy: number;
  radius: number;
  tilt: number;
  /** How thick a body is, on the screen. */
  thick: number;
}

/** The point `far` from the middle in the direction `angle`. */
const pointOn = ({ cx, cy, tilt }: Place, angle: number, far: number): [x: number, y: number] => [
  cx + far * Math.cos(angle),
  cy + far * tilt * Math.sin(angle),
];

export function round(spec: ChartSpec, data: ChartData, f: Frame, words: ChartWords): void {
  const count = spec.type === 'pie' ? 1 : data.series.length;
  const rings = Array.from({ length: count }, (_, si) => slicesOf(spec, data, si));
  const most = Math.max(0, ...rings[count - 1].map(({ apart }) => apart));
  const isBody = isDeep(spec, data.series.length);
  const tilt = isBody ? TILT : 1;
  const size = f.text;
  // How large the chart is with so much room around it.
  const placeWith = (beside: number, above: number): Place => {
    const [w, h] = [f.w / 2 - 2 * f.z - beside, f.h / 2 - 2 * f.z - above];
    const far = Math.max(0, Math.min(w, h / (tilt + (isBody ? THICK / 2 : 0))));
    const thick = isBody ? far * THICK : 0;
    return { cx: f.x + f.w / 2, cy: f.y + (f.h - thick) / 2, radius: far / (1 + most), tilt, thick };
  };
  const texts = rings.map((all, si) =>
    all.map(({ i, share }) => {
      const own = labelAt(spec, si, i);
      const all = typeof own === 'string' ? [own] : labelTexts(spec, data, si, i, share, own, words);
      return spec.type === 'pie' ? all.flatMap((text) => wrapped(text, f.w * 0.25, size, 3)) : all;
    }),
  );
  const whole = placeWith(0, 0);
  const isOut = (place: Place): boolean[] =>
    spec.type === 'pie' ? rings[0].map((slice, n) => goesOut(spec, place, slice, texts[0][n], size)) : [];
  const out = isOut(whole);
  const widest = Math.max(
    0,
    ...texts[0].flatMap((own, n) => (out[n] ? own.map((text) => widthOf(text, size)) : [])),
  );
  const lines = Math.max(0, ...texts[0].map((own, n) => (out[n] ? own.length : 0)));
  const around = placeWith(widest + 12 * f.z, (lines * 1.2 * size) / 2 + 12 * f.z);
  const least = whole.radius * LEAST;
  const place = lines === 0 ? whole : { ...around, radius: Math.max(around.radius, least) };
  const hole =
    spec.type === 'pie'
      ? 0
      : (place.radius * (spec.slices?.hole ?? (count > 1 ? HOLES.more : HOLES.one))) / 100;
  const labels = svgNode('g', { 'pointer-events': 'none' });
  rings.forEach((all, si) => {
    const [inner, outer] = [si, si + 1].map((n) => hole + ((place.radius - hole) * n) / count);
    const named = count > 1 ? `${seriesName(data, si, words)}: ` : '';
    // What is further back is behind the others.
    const order = isBody
      ? [...all].sort((a, b) => Math.sin((a.from + a.to) / 2) - Math.sin((b.from + b.to) / 2))
      : all;
    for (const slice of order) {
      const { i, share } = slice;
      const color = pointColor(spec, data.series.length, si, i);
      const own = moved(place, slice, si === count - 1);
      const paint = f.paint(color, pointFill(spec, data.series.length, si, i));
      const node = isBody ? body(own, slice, color, paint) : flat(own, slice, inner, outer, paint, f.z);
      const value = formatNumber(data.series[si].values[i]!, data.series[si].format, words).trim();
      f.svg.append(titled(node, `${named}${data.categories[i]} = ${value} (${formatShare(share)})`));
    }
    if (spec.type !== 'pie') {
      all.forEach((slice, n) => {
        const own = moved(place, slice, si === count - 1);
        const far = (inner + outer) / 2;
        const room = Math.max((slice.to - slice.from) * far, (outer - inner) * 0.7, size * 3);
        const cut = texts[si][n].map((text) => fit(text, room, size));
        const isWide = slice.to - slice.from > 0.25 && outer - inner > size * 1.5;
        if (isWide) labels.append(...inside(own, slice, cut, far, size, f.z));
      });
    }
  });
  if (spec.type === 'pie') pieLabels(spec, f, place, rings[0], texts[0], out, labels);
  f.svg.append(labels);
}

/** `place` for a slice that is moved out: only those of the outer ring are. */
function moved(place: Place, { from, to, apart }: Slice, isOuter: boolean): Place {
  if (!isOuter || apart === 0) {
    return place;
  }
  const [cx, cy] = pointOn(place, (from + to) / 2, apart * place.radius);
  return { ...place, cx, cy };
}

/** The path around a slice between two distances from the middle. */
function slicePath(place: Place, { share, from, to }: Slice, inner: number, outer: number): string {
  const { cx, cy, tilt } = place;
  const point = (angle: number, far: number): string => pointOn(place, angle, far).join(',');
  const arc = (far: number, end: number, sweep: 0 | 1): string =>
    `A${far},${far * tilt} 0 ${share > 0.5 ? 1 : 0} ${sweep} ${point(end, far)}`;
  const circle = (far: number): string =>
    `M${cx - far},${cy} A${far},${far * tilt} 0 1 1 ${cx + far},${cy} A${far},${far * tilt} 0 1 1 ${cx - far},${cy} Z`;
  if (share >= 1 - 1e-9) {
    return circle(outer) + (inner > 0 ? ` ${circle(inner)}` : '');
  }
  return inner > 0
    ? `M${point(from, inner)} L${point(from, outer)} ${arc(outer, to, 1)} L${point(to, inner)} ${arc(inner, from, 0)} Z`
    : `M${cx},${cy} L${point(from, outer)} ${arc(outer, to, 1)} Z`;
}

const flat = (
  place: Place,
  slice: Slice,
  inner: number,
  outer: number,
  fill: string,
  z: number,
): SVGElement =>
  svgNode('path', {
    d: slicePath(place, slice, inner, outer),
    fill,
    'fill-rule': 'evenodd',
    stroke: fill === 'none' ? 'none' : SURFACE,
    'stroke-width': 2 * z,
    'stroke-linejoin': 'round',
  });

/** A slice as a body: its upper side, and under it what is seen of its rim and of where it is cut. */
function body(place: Place, slice: Slice, color: string, paint: string): SVGElement {
  const { cx, cy, radius, tilt, thick } = place;
  const own = svgNode('g');
  const { from, to, share } = slice;
  const wall = (points: string, fill: string): void => {
    own.append(svgNode('path', { d: points, fill }));
  };
  if (color === 'none') {
    return own;
  }
  if (slice.apart > 0 && share < 1) {
    for (const [angle, isSeen] of [
      [from, Math.cos(from) < 0],
      [to, Math.cos(to) > 0],
    ] as const) {
      const [x, y] = pointOn(place, angle, radius);
      if (isSeen) wall(`M${cx},${cy} L${x},${y} V${y + thick} L${cx},${cy + thick} Z`, shaded(color, -0.4));
    }
  }
  // The rim is seen from the right side over the front to the left, which may be two parts of one slice.
  for (const turn of [-1, 0, 1]) {
    const [first, last] = [Math.max(from, turn * 2 * Math.PI), Math.min(to, (turn * 2 + 1) * Math.PI)];
    if (last - first > 1e-9) {
      const [[x1, y1], [x2, y2]] = [first, last].map((angle) => pointOn(place, angle, radius));
      const arc = `A${radius},${radius * tilt} 0 0`;
      wall(
        `M${x1},${y1} ${arc} 1 ${x2},${y2} V${y2 + thick} ${arc} 0 ${x1},${y1 + thick} Z`,
        shaded(color, -0.25),
      );
    }
  }
  own.append(svgNode('path', { d: slicePath(place, slice, 0, radius), fill: paint }));
  return own;
}

/** How far from the middle labels inside a slice are, as parts of the radius. */
const DEPTHS = { fit: 0.65, center: 0.5, insideEnd: 0.8 } as const;

/** Whether the label of a slice goes beside it: where it says so, or where it has no room in it. */
function goesOut(
  spec: ChartSpec,
  place: Place,
  slice: Slice,
  texts: readonly string[],
  size: number,
): boolean {
  const own = labelPlaceOf(spec, 0);
  if (texts.length === 0 || (own !== 'fit' && own !== undefined)) {
    return texts.length > 0 && own === 'outsideEnd';
  }
  const middle = (slice.from + slice.to) / 2;
  const [x, y] = pointOn({ ...place, cx: 0, cy: 0 }, middle, place.radius * DEPTHS.fit);
  const [w, h] = [Math.max(...texts.map((text) => widthOf(text, size))) / 2, (texts.length * size * 1.2) / 2];
  const isIn = ([px, py]: readonly [number, number]): boolean => {
    const angle = Math.atan2(py / place.tilt, px);
    // The turn nearest to the middle of the slice.
    const off = Math.abs(((angle - middle + Math.PI * 5) % (Math.PI * 2)) - Math.PI);
    return Math.hypot(px, py / place.tilt) <= place.radius && off <= (slice.to - slice.from) / 2;
  };
  return ![
    [x - w, y - h],
    [x + w, y - h],
    [x - w, y + h],
    [x + w, y + h],
  ].every((corner) => isIn(corner as [number, number]));
}

/** Texts one under the other in the middle of a slice, `far` from the middle of the chart. */
function inside(
  place: Place,
  { from, to }: Slice,
  texts: readonly string[],
  far: number,
  size: number,
  z: number,
): SVGElement[] {
  const [x, y] = pointOn(place, (from + to) / 2, far);
  return stacked(texts, x, y, size, { 'font-weight': 600, ...onMark(z) });
}

/** Texts one under the other around the point `x`, `y`. */
const stacked = (
  texts: readonly string[],
  x: number,
  y: number,
  size: number,
  look: Record<string, string | number>,
): SVGElement[] =>
  texts.map((text, line) =>
    label(text, x, y + size * 0.35 + (line - (texts.length - 1) / 2) * size * 1.2, size, look),
  );

/** The labels of a pie: in its slices, or beside them, where none is over another. */
function pieLabels(
  spec: ChartSpec,
  f: Frame,
  place: Place,
  slices: readonly Slice[],
  texts: ReadonlyArray<readonly string[]>,
  out: readonly boolean[],
  labels: SVGElement,
): void {
  const { z } = f;
  const size = f.text;
  const own = labelPlaceOf(spec, 0) as keyof typeof DEPTHS;
  const beside: Array<{ n: number; isRight: boolean; y: number; high: number }> = [];
  slices.forEach((slice, n) => {
    const { from, to } = slice;
    if (texts[n].length === 0) {
      return;
    }
    if (!out[n]) {
      const far = place.radius * (DEPTHS[own] ?? DEPTHS.fit);
      labels.append(...inside(moved(place, slice, true), slice, texts[n], far, size, z));
      return;
    }
    const middle = (from + to) / 2;
    const [, y] = pointOn(moved(place, slice, true), middle, place.radius + 6 * z);
    const under = Math.sin(middle) > 0 ? place.thick : 0;
    beside.push({ n, isRight: Math.cos(middle) >= 0, y: y + under, high: texts[n].length * size * 1.2 });
  });
  for (const isRight of [false, true]) {
    const all = beside.filter((one) => one.isRight === isRight).sort((a, b) => a.y - b.y);
    const heights = spread(all, f.y, f.y + f.h);
    all.forEach(({ n }, at) => {
      const slice = slices[n];
      const from = moved(place, slice, true);
      const middle = (slice.from + slice.to) / 2;
      const [ex, ey] = pointOn(from, middle, place.radius);
      const under = Math.sin(middle) > 0 ? place.thick : 0;
      const y = heights[at];
      const side = isRight ? 1 : -1;
      const near = pointOn(from, middle, place.radius + 6 * z)[0];
      const x = isRight ? Math.max(near, ex + 5 * z) : Math.min(near, ex - 5 * z);
      // A label that is not next to its slice any more has a line to it.
      if (Math.abs(y - all[at].y) > size / 2) {
        const line = { fill: 'none', stroke: BASELINE, 'stroke-width': z };
        labels.append(svgNode('path', { d: `M${ex},${ey + under} L${x - 2 * z * side},${y}`, ...line }));
      }
      const room = isRight ? f.x + f.w - x : x - f.x;
      const look = { 'text-anchor': isRight ? 'start' : 'end' };
      labels.append(
        ...stacked(
          texts[n].map((text) => fit(text, room, size)),
          x,
          y,
          size,
          look,
        ),
      );
    });
  }
}

/** The heights of `all`, from the highest one down, moved as little as needed for none to be over the next. */
function spread(all: ReadonlyArray<{ y: number; high: number }>, top: number, bottom: number): number[] {
  const own = all.map(({ y }) => y);
  let from = top;
  all.forEach(({ high }, n) => {
    own[n] = Math.max(own[n], from + high / 2);
    from = own[n] + high / 2;
  });
  let to = bottom;
  for (let n = all.length - 1; n >= 0; n--) {
    own[n] = Math.min(own[n], to - all[n].high / 2);
    to = own[n] - all[n].high / 2;
  }
  return own;
}
