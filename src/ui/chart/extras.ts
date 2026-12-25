// SPDX-License-Identifier: MIT
/** What a chart draws around the values of a series: how far they may be off, and the lines they follow (`plot.ts`). */
import { errorsAt } from '../../core/workbook/chart/analysis';
import { type FittedTrend, equationOf, fitTrend, movingAverage } from '../../core/workbook/chart/trend';
import { chartColor, hasExtras, hasPlaces, trendsOf } from '../../core/workbook/sheet/charts';
import type { Plot } from './axes';
import { lanesOf } from './bars';
import { lineNode, pathThrough, type Point } from './marks';
import { type Frame, INK_SOFT, label, onMark } from './parts';
import { type Drawing, inBands, placeOf } from './values';
import { svgNode } from '../svg';

/** Half the length of the lines at the ends of an error. */
const CAP = 3;

/** How far the values may be off, as lines around them. */
export function errors(drawing: Drawing, plot: Plot): void {
  const { spec, data, marks, f } = drawing;
  const lanes = lanesOf(drawing, plot);
  let into: SVGElement | undefined;
  data.series.forEach(({ x, off }, si) => {
    const all = hasExtras(spec, data.series.length, si) ? (spec.errors?.[si] ?? []) : [];
    const beside = lanes.find(({ series }) => series.includes(si))?.middle ?? 0;
    all.forEach((own, n) => {
      const isAcross = own.along === 'x';
      const known = marks[si].map((mark, i) => (mark ? ((isAcross ? x?.[i] : mark.value) ?? null) : null));
      let d = '';
      errorsAt(own, known, off?.[n]).forEach((far, i) => {
        if (!far || (far[0] === 0 && far[1] === 0)) {
          return;
        }
        const place = placeOf(drawing, si, i) + beside;
        const value = marks[si][i]!.to;
        const ends = [-far[0], far[1]].map((v) =>
          isAcross ? plot.at(si, place + v, value) : plot.at(si, place, value + v),
        );
        d += errorPath(ends[0], ends[1], far, own.noCaps ? 0 : CAP * f.z);
      });
      if (d !== '') {
        into ??= plot.cut();
        into.append(
          svgNode('path', {
            d,
            fill: 'none',
            stroke: own.color ?? INK_SOFT,
            'stroke-width': f.z,
            'pointer-events': 'none',
          }),
        );
      }
    });
  });
}

/** A line between two points along one of the axes, with a short one across it where the value may be `off`. */
function errorPath([x1, y1]: Point, [x2, y2]: Point, off: readonly [number, number], cap: number): string {
  const across = Math.abs(x1 - x2) > Math.abs(y1 - y2);
  const end = ([x, y]: Point): string =>
    across ? `M${x},${y - cap} V${y + cap}` : `M${x - cap},${y} H${x + cap}`;
  const caps = cap === 0 ? [] : [off[0] > 0 ? end([x1, y1]) : '', off[1] > 0 ? end([x2, y2]) : ''];
  return [`M${x1},${y1} L${x2},${y2}`, ...caps].join('');
}

/** Days of a month on average: what a line that goes on for months is long. */
const DAYS_IN_UNIT = { days: 1, months: 365.25 / 12, years: 365.25 };

/** Where the values of a line are: numbers of the lower axis, days, or 1 for the first category and so on. */
interface Along {
  /** The number of the value `i` of a series. */
  xOf(si: number, i: number): number;
  /** Its place for {@link Plot.at}. */
  place(x: number): number;
  /** What a line goes on for when it does so by one. */
  unit: number;
}

function alongOf(drawing: Drawing): Along {
  const { spec, data, bands } = drawing;
  if (hasPlaces(spec.type)) {
    return { xOf: (si, i) => data.series[si].x?.[i] ?? 0, place: (x) => x, unit: 1 };
  }
  if (!bands.days) {
    return { xOf: (_, i) => i + 1, place: (x) => inBands(drawing, bands.lead + x - 1), unit: 1 };
  }
  const { unit, first } = bands.days;
  // The first of the dates stands in the middle of its month or year, and a day further on is a part of these.
  const start =
    unit === 'days'
      ? first
      : data.dates!.reduce<number>((least, day) => (day === null ? least : Math.min(least, day)), Infinity);
  const long = DAYS_IN_UNIT[unit];
  return {
    xOf: (_, i) => data.dates![i] ?? 0,
    place: (x) => inBands(drawing, (x - start) / long),
    unit: long,
  };
}

/** How many parts a line is drawn in. */
const PARTS = 120;

/** The lines that the values follow, each with its equation when that is asked for. */
export function trends(drawing: Drawing, plot: Plot): void {
  const { spec, data, marks, f } = drawing;
  const all = trendsOf(spec, data.series.length);
  if (all.length === 0) {
    return;
  }
  const into = plot.cut();
  into.setAttribute('pointer-events', 'none');
  const along = alongOf(drawing);
  const texts: Array<readonly [text: string, at: Point]> = [];
  for (const { trend, index: si } of all) {
    const pairs = marks[si]
      .flatMap((mark, i) => (mark?.value == null ? [] : [[along.xOf(si, i), mark.value] as const]))
      .sort(([a], [b]) => a - b);
    const [lowest, highest] = [-Infinity, Infinity].map((v) => plot.within(si, v));
    // Far outside the axis it does not matter how far.
    const far = 3 * (highest - lowest);
    const at = (x: number, y: number): Point =>
      plot.at(si, along.place(x), Math.min(highest + far, Math.max(lowest - far, y)));
    const fitted = pairs.length > 1 ? fitTrend(trend, pairs) : null;
    const points =
      trend.kind === 'average'
        ? movingAverage(pairs, trend.period).map(([x, y]) => at(x, y))
        : fitted
          ? sampled(fitted, [
              pairs[0][0] - (trend.backward ?? 0) * along.unit,
              pairs[pairs.length - 1][0] + (trend.forward ?? 0) * along.unit,
            ]).map(([x, y]) => at(x, y))
          : [];
    const { dash, width } = trend;
    into.append(
      ...lineNode(
        pathThrough(points),
        { dash, width, marker: 'none' },
        trend.color ?? chartColor(spec, si),
        f.z,
      ),
    );
    if (fitted && points.length > 0) {
      const written = (n: number): string => String(Number(n.toPrecision(5)));
      const own = [
        ...(trend.equation ? [equationOf(trend.kind, fitted, written)] : []),
        ...(trend.fit ? [`R² = ${written(fitted.fit)}`] : []),
      ];
      const [low, high] = [lowest, highest].map((v) => plot.at(si, along.place(pairs[0][0]), v)[1]);
      const shown = points.filter(([, y]) => y <= Math.max(low, high) && y >= Math.min(low, high));
      const [x, y] = shown[shown.length - 1] ?? points[points.length - 1];
      own.forEach((text, n) => texts.push([text, [x, y - (own.length - 1 - n) * plot.size * 1.2]]));
    }
  }
  equations(f, plot.size, texts, drawing.labels);
}

/** The points of a line between two ends, without those it has none at. */
function sampled({ at }: FittedTrend, [from, to]: readonly [number, number]): Array<[number, number]> {
  return Array.from({ length: PARTS + 1 }, (_, n) => from + ((to - from) * n) / PARTS).flatMap((x) => {
    const y = at(x);
    return y === null || !Number.isFinite(y) ? [] : [[x, y] as [number, number]];
  });
}

/** `texts` before the ends of their lines, none over another. */
function equations(
  { z }: Frame,
  size: number,
  texts: ReadonlyArray<readonly [text: string, at: Point]>,
  labels: SVGElement,
): void {
  const taken: number[] = [];
  for (const [text, [x, y]] of texts) {
    let own = y - 6 * z;
    while (taken.some((other) => Math.abs(other - own) < size * 1.2)) own += size * 1.2;
    taken.push(own);
    labels.append(label(text, x, own, size, { ...onMark(z), 'text-anchor': 'end' }));
  }
}
