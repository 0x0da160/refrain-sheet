// SPDX-License-Identifier: MIT
/** The lines and areas of a chart, and what joins its lines at each category (`plot.ts`). */
import { DOWN_COLOR, UP_COLOR } from '../../core/workbook/chart/analysis';
import { type LineLook, lineOf } from '../../core/workbook/chart/lines';
import {
  chartColor,
  type ChartSpec,
  clearness,
  fillOf,
  labelPlaceOf,
  paintOf,
  pointColor,
  pointOf,
  seriesOn,
  seriesType,
} from '../../core/workbook/sheet/charts';
import type { Plot } from './axes';
import { lineNode, markNode, pathThrough, type Point } from './marks';
import { besideMark, titled } from './parts';
import { type Drawing, labelOf, placeOf, tip } from './values';
import { svgNode } from '../svg';

const isArea = (spec: ChartSpec, si: number): boolean => seriesType(spec, si) === 'area';

/** The numbers of the values of the series `si`, from the first place of the lower axis to the last. */
function inOrder(drawing: Drawing, si: number): number[] {
  const { marks, bands, data } = drawing;
  const all = marks[si].map((_, i) => i);
  return bands.days
    ? all
        .filter((i) => data.dates![i] !== null)
        .sort((a, b) => placeOf(drawing, si, a) - placeOf(drawing, si, b))
    : all;
}

const pointAt = (drawing: Drawing, plot: Plot, si: number, i: number): Point =>
  plot.at(si, placeOf(drawing, si, i), drawing.marks[si][i]!.to);

/** The values that one line goes through without a gap, by their numbers. */
export function runsOf({ spec, marks }: Drawing, si: number, order: readonly number[]): number[][] {
  const runs: number[][] = [[]];
  for (const i of order) {
    if (marks[si][i]) runs[runs.length - 1].push(i);
    else if (spec.blanks !== 'span') runs.push([]);
  }
  return runs.filter((run) => run.length > 0);
}

/** A line for each of `series`, with a gap where a value is missing; for areas, over what it is the edge of. */
export function lines(drawing: Drawing, plot: Plot, series: readonly number[]): void {
  const { spec, data, marks, f, labels } = drawing;
  const { svg, z } = f;
  if (series.length === 0) {
    return;
  }
  const lined = plot.lined();
  // An area has its values where the pointer finds them, without a marker.
  const lookOf = (si: number): LineLook => (isArea(spec, si) ? { marker: 'none' } : lineOf(spec, si));
  for (const si of series) {
    const color = chartColor(spec, si);
    const order = inOrder(drawing, si);
    if (isArea(spec, si)) {
      area(drawing, plot, si, order, lined);
      if (spec.clear !== undefined || spec.unpainted?.includes(si)) continue;
    }
    const look = lookOf(si);
    const points = (run: readonly number[]): Point[] => run.map((i) => pointAt(drawing, plot, si, i));
    const runs = runsOf(drawing, si, order);
    const d = runs.map((run) => pathThrough(points(run), look.smooth)).join(' ');
    lined.append(...lineNode(d, look, color, z));
    // Without a marker, the color of a value is that of the line to it.
    if (look.marker === 'none' && !look.smooth && spec.points?.[si]) {
      for (const run of runs) {
        run.slice(1).forEach((i, n) => {
          const own = pointOf(spec, si, i)?.color;
          if (own) lined.append(...lineNode(pathThrough(points([run[n], i])), look, own, z));
        });
      }
    }
  }
  for (const si of series) {
    const { marker } = lookOf(si);
    marks[si].forEach((mark, i) => {
      if (mark?.value == null || !plot.shows(si, placeOf(drawing, si, i), mark.to)) {
        return;
      }
      const at = pointAt(drawing, plot, si, i);
      const node = markNode(marker, at, pointColor(spec, data.series.length, si, i), z);
      svg.append(titled(node, tip(drawing, si, i, mark)));
      const text = labelOf(drawing, si, i);
      if (text !== '') {
        const place = labelPlaceOf(spec, si) ?? 'above';
        labels.append(besideMark(place, text, at, (marker === 'none' ? 4 : 7) * z, plot.size, z));
      }
    });
  }
}

/** What an area of the series `si` covers: of a stack all of it, otherwise so that others show through. */
function area(drawing: Drawing, plot: Plot, si: number, order: readonly number[], lined: SVGElement): void {
  const { spec, marks } = drawing;
  const own = order.filter((i) => marks[si][i]);
  if (own.length === 0) {
    return;
  }
  const upper = own.map((i) => pointAt(drawing, plot, si, i));
  const lower = own.map((i) => plot.at(si, placeOf(drawing, si, i), marks[si][i]!.from)).reverse();
  const d = `M${[...upper, ...lower].map((point) => point.join(',')).join(' L')} Z`;
  const opacity = 1 - clearness(spec, 'area') / 100;
  lined.append(
    svgNode('path', {
      d,
      fill: drawing.f.paint(paintOf(spec, drawing.data.series.length, si), fillOf(spec, si)),
      'fill-opacity': opacity,
      stroke: 'none',
    }),
  );
}

/** The lines and bars between the lines of each value axis: from the highest value to the lowest, or to the axis. */
export function links(drawing: Drawing, plot: Plot): void {
  const { spec, data, marks, f } = drawing;
  const { highLow, upDown, drop, up = UP_COLOR, down = DOWN_COLOR } = spec.links ?? {};
  const lined = plot.lined();
  const line = ([x1, y1]: Point, [x2, y2]: Point): void => {
    lined.append(svgNode('line', { x1, y1, x2, y2, stroke: DOWN_COLOR, 'stroke-width': f.z }));
  };
  const wide = plot.band / 2.5;
  for (const isSecond of [false, true]) {
    const own = seriesOn(spec, data.series.length, isSecond);
    const [inLines, inAreas] = ['line', 'area'].map((type) =>
      own.filter((si) => seriesType(spec, si) === type),
    );
    data.categories.forEach((_, i) => {
      const heights = (all: readonly number[]): number[] =>
        all.flatMap((si) => (marks[si][i]?.value == null ? [] : [marks[si][i]!.to]));
      const known = heights(inLines);
      const at = (v: number): Point => plot.at(own[0], placeOf(drawing, own[0], i), v);
      const dropped = drop ? heights(inLines.length > 0 ? inLines : inAreas) : [];
      if (dropped.length > 0) line(at(Math.max(...dropped)), at(plot.within(own[0], 0)));
      if (highLow && known.length > 1) line(at(Math.max(...known)), at(Math.min(...known)));
      const [first, last] = [inLines[0], inLines[inLines.length - 1]].map((si) => marks[si]?.[i]);
      if (upDown && inLines.length > 1 && first?.value != null && last?.value != null) {
        const [[x, y1], [, y2]] = [at(first.to), at(last.to)];
        const box = {
          x: x - wide / 2,
          y: Math.min(y1, y2),
          width: wide,
          height: Math.max(1, Math.abs(y1 - y2)),
        };
        const fill = last.to >= first.to ? up : down;
        lined.append(svgNode('rect', { ...box, fill, stroke: DOWN_COLOR, 'stroke-width': f.z }));
      }
    });
  }
}
