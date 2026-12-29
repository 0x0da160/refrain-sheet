// SPDX-License-Identifier: MIT
/**
 * The bars of a chart (`plot.ts`): side by side in the band of each category,
 * in stacks, or drawn as bodies. They are thin with a rounded data end and
 * thin gaps between them, unless their widths are set.
 */
import { shaded } from '../../core/workbook/chart/looks';
import {
  type ChartSpec,
  isBar,
  isDeep,
  labelLookOf,
  labelPlaceOf,
  overlapOf,
  pointColor,
  seriesOn,
  seriesType,
  stackOf,
} from '../../core/workbook/sheet/charts';
import type { Plot } from './axes';
import { label, onMark, titled, widthOf } from './parts';
import { type Drawing, labelOf, type Mark, placeOf, pointPaint, tip } from './values';
import { svgNode } from '../svg';

/** Bars next to those of other lanes in one band. */
interface Lane {
  /** The series that have bars in it, one on the other. */
  series: readonly number[];
  /** How wide the bars are, on the screen. */
  thick: number;
  /** Where their middle is, in bands from that of the category's. */
  middle: number;
}

/** What is free between the bars of two categories when only the rest is set, in percent. */
const USUAL_GAP = 150;

const typeOfBars = (spec: ChartSpec): 'bar' | 'horizontalBar' =>
  spec.type === 'horizontalBar' ? 'horizontalBar' : 'bar';

/**
 * How the bars of a chart stand in bands that are `band` wide. Each value
 * axis has a stack of its own. The bars of both are beside each other, but
 * where their widths are set those of the second axis are before the others.
 */
export function lanesOf({ spec, data, f: { z } }: Drawing, { band }: Pick<Plot, 'band'>): Lane[] {
  const count = data.series.length;
  const sides = [false, true]
    .map((isSecond) => seriesOn(spec, count, isSecond).filter((si) => isBar(seriesType(spec, si))))
    .filter((own) => own.length > 0);
  const type = typeOfBars(spec);
  const isTogether = stackOf(spec, type) !== undefined && overlapOf(spec, type) === 100;
  const apart = (all: number[]): number[][] => (isTogether ? [all] : all.map((si) => [si]));
  const inBand = (series: number[][], thick: number, step: number): Lane[] =>
    series.map((own, at) => ({
      series: own,
      thick,
      middle: ((at - (series.length - 1) / 2) * step) / band,
    }));
  if (spec.bars || isDeep(spec, count)) {
    const overlap = isTogether ? 0 : overlapOf(spec, type) / 100;
    return sides.flatMap((own) => {
      const series = apart(own);
      const n = series.length;
      const thick = Math.max(1, band / (n - (n - 1) * overlap + (spec.bars?.gap ?? USUAL_GAP) / 100));
      return inBand(series, thick, thick * (1 - overlap));
    });
  }
  const series = sides.flatMap(apart).sort(([a], [b]) => a - b);
  const gap = 2 * z;
  const thick = Math.max(1, Math.min(24 * z, (band * 0.8 - gap * (series.length - 1)) / series.length));
  return inBand(series, thick, thick + gap);
}

/** A bar on the screen. */
interface Bar {
  si: number;
  i: number;
  mark: Mark;
  /** The middle of its base, and of its end. */
  from: readonly [number, number];
  to: readonly [number, number];
  thick: number;
}

/** The bars of a lane, but those that are not where the axis goes. */
function barsIn(drawing: Drawing, { at, within }: Plot, { series, thick, middle }: Lane): Bar[] {
  return series.flatMap((si) =>
    drawing.marks[si].flatMap((mark, i): Bar[] => {
      if (mark?.value == null) {
        return [];
      }
      const place = placeOf(drawing, si, i) + middle;
      const [from, to] = [mark.from, mark.to].map((v) => at(si, place, within(si, v)));
      const isGone = from[0] === to[0] && from[1] === to[1] && mark.from !== mark.to;
      return isGone ? [] : [{ si, i, mark, from, to, thick }];
    }),
  );
}

/** The bars of a chart, each with its value. */
export function bars(drawing: Drawing, plot: Plot): void {
  const { spec, data, f, labels } = drawing;
  const all = lanesOf(drawing, plot).map((lane) => barsIn(drawing, plot, lane));
  const add = (bar: Bar, node: SVGElement): void => {
    f.svg.append(titled(node, tip(drawing, bar.si, bar.i, bar.mark)));
    const text = labelOf(drawing, bar.si, bar.i);
    if (text !== '') labels.append(...barLabel(drawing, plot, bar, text));
  };
  if (isDeep(spec, data.series.length)) {
    // What is further left or lower down is behind the next one.
    const order = ({ from, to }: Bar): [number, number] => [
      Math.min(from[0], to[0]),
      -Math.max(from[1], to[1]),
    ];
    const first = plot.lies ? 1 : 0;
    all
      .flat()
      .map((bar): [Bar, [number, number]] => [bar, order(bar)])
      .sort(([, a], [, b]) => a[first] - b[first] || a[1 - first] - b[1 - first])
      .forEach(([bar]) => add(bar, body(drawing, plot, bar)));
    return;
  }
  for (const own of all) {
    const isEnd = endsIn(own);
    own.forEach((bar) => add(bar, flat(drawing, plot, bar, isEnd(bar))));
  }
}

/** Whether a bar is the end of its stack, or of the one below zero; every one is when there are no stacks. */
function endsIn(all: readonly Bar[]): (bar: Bar) => boolean {
  const ends = new Map<string, Bar>();
  for (const bar of all) {
    if (bar.mark.value) ends.set(`${bar.i} ${bar.mark.value > 0}`, bar);
  }
  return (bar) => ends.get(`${bar.i} ${bar.mark.value! > 0}`) === bar;
}

/** A bar as a flat shape. */
function flat(drawing: Drawing, { lies }: Plot, bar: Bar, isEnd: boolean): SVGElement {
  const { spec, f } = drawing;
  const { z } = f;
  const { si, i, mark, from, to, thick } = bar;
  const [along, across] = lies ? [0, 1] : [1, 0];
  const [start, end] = [from[along], to[along]];
  // A thin gap to the part of the stack before it.
  const parted = mark.from === 0 || spec.bars ? 0 : Math.min(2 * z, Math.abs(end - start) / 2);
  const base = start + (end < start ? -parted : parted);
  const d = barPath(lies, to[across] - thick / 2, thick, base, end, isEnd && !spec.bars ? 4 * z : 0);
  return svgNode('path', { d, fill: pointPaint(drawing, si, i) });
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

/** A bar as a body: its front, its upper side and the one at the right. */
function body(drawing: Drawing, { lies, back }: Plot, { si, i, from, to, thick }: Bar): SVGElement {
  const { spec, data } = drawing;
  const [w, h] = lies ? [0, thick / 2] : [thick / 2, 0];
  const [x1, x2] = [Math.min(from[0], to[0]) - w, Math.max(from[0], to[0]) + w];
  const [y1, y2] = [Math.min(from[1], to[1]) - h, Math.max(from[1], to[1]) + h];
  const [dx, dy] = back.map((far) => far * 0.8);
  const color = pointColor(spec, data.series.length, si, i);
  const face = (fill: string, ...points: Array<readonly [number, number]>): SVGElement =>
    svgNode('path', { d: `M${points.map((point) => point.join(',')).join(' L')} Z`, fill });
  const own = svgNode('g');
  if (color === 'none') {
    return own;
  }
  own.append(
    face(pointPaint(drawing, si, i), [x1, y1], [x2, y1], [x2, y2], [x1, y2]),
    face(shaded(color, 0.25), [x1, y1], [x1 + dx, y1 + dy], [x2 + dx, y1 + dy], [x2, y1]),
    face(shaded(color, -0.25), [x2, y1], [x2 + dx, y1 + dy], [x2 + dx, y2 + dy], [x2, y2]),
  );
  return own;
}

/** The label of a bar, where the chart has these; nothing when that is in the middle of one that is too short. */
function barLabel({ spec, f: { z } }: Drawing, { lies, size }: Plot, bar: Bar, text: string): SVGElement[] {
  const { si, mark, from, to } = bar;
  const place = labelPlaceOf(spec, si);
  const along = lies ? 0 : 1;
  const way =
    to[along] === from[along] ? (mark.value! < 0 !== lies ? 1 : -1) : Math.sign(to[along] - from[along]);
  const room = lies ? widthOf(text, size) : size;
  if (
    place === 'center' &&
    !labelLookOf(spec, si).place &&
    Math.abs(to[along] - from[along]) < room + 2 * z
  ) {
    return [];
  }
  const beside = room / 2 + 4 * z;
  const middle =
    place === 'center'
      ? (from[along] + to[along]) / 2
      : place === 'insideEnd'
        ? to[along] - way * beside
        : place === 'insideBase'
          ? from[along] + way * beside
          : to[along] + way * beside;
  const [x, y] = lies ? [middle, to[1]] : [to[0], middle];
  return [label(text, x, y + size * 0.35, size, onMark(z))];
}
