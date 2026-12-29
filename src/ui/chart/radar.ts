// SPDX-License-Identifier: MIT
/** A radar chart (`view.ts`): the categories around a middle, and the values along lines from it. */
import {
  chartColor,
  type ChartData,
  type ChartSpec,
  clearness,
  fillOf,
  isFilled,
  paintOf,
  pointColor,
} from '../../core/workbook/sheet/charts';
import { lineOf } from '../../core/workbook/chart/lines';
import { scaleOf } from './axes';
import { runsOf } from './lines';
import { lineNode, markNode, pathThrough, type Point } from './marks';
import {
  besideMark,
  type ChartWords,
  fit,
  type Frame,
  GRID,
  label,
  THIN_GRID,
  titled,
  widthOf,
} from './parts';
import { type Drawing, labelOf, marksOf, tip } from './values';
import { svgNode } from '../svg';

export function radar(spec: ChartSpec, data: ChartData, f: Frame, words: ChartWords): void {
  const { svg, z } = f;
  const size = f.text;
  const labels = svgNode('g', { 'pointer-events': 'none' });
  const bands = { count: Math.max(1, data.categories.length), lead: 0 };
  const drawing: Drawing = { spec, data, marks: marksOf(spec, data), bands, f, labels, words };
  const scale = scaleOf(drawing, false, size);
  const isNameless = spec.xAxis?.hidden === true;
  const names = isNameless ? [] : data.categories.map((name) => fit(name, f.w * 0.25, size));
  const nameW = Math.max(0, ...names.map((name) => widthOf(name, size)));
  const beside = isNameless ? 0 : size * 1.6;
  const radius = Math.max(1, Math.min(f.w / 2 - nameW - 6 * z, f.h / 2 - beside));
  const [cx, cy] = [f.x + f.w / 2, f.y + f.h / 2];
  const count = Math.max(1, data.categories.length);
  const angleOf = (i: number): number => ((spec.reverse ? -i : i) / count) * 2 * Math.PI - Math.PI / 2;
  const at = (i: number, far: number): Point => [
    cx + far * Math.cos(angleOf(i)),
    cy + far * Math.sin(angleOf(i)),
  ];
  const farOf = (v: number): number =>
    Math.max(0, scale.along(Math.min(scale.to, Math.max(scale.from, v)), radius));
  const around = data.categories.map((_, i) => i);
  const closed = (points: readonly Point[]): string => (points.length < 2 ? '' : `${pathThrough(points)} Z`);
  const thin = { fill: 'none', stroke: GRID, 'stroke-width': 1 };
  const ring = (v: number, stroke: string): void => {
    svg.append(svgNode('path', { d: closed(around.map((i) => at(i, farOf(v)))), ...thin, stroke }));
  };
  scale.between.forEach((v) => ring(v, THIN_GRID));
  if (!spec.yAxis?.noLines) scale.lines.forEach((v) => ring(v, GRID));
  svg.append(
    svgNode('path', { d: around.map((i) => pathThrough([[cx, cy], at(i, radius)])).join(' '), ...thin }),
  );
  names.forEach((name, i) => {
    const [x, y] = at(i, radius + 6 * z);
    const side = Math.cos(angleOf(i));
    const anchor = side > 0.01 ? 'start' : side < -0.01 ? 'end' : 'middle';
    const down = (Math.sin(angleOf(i)) + 1) / 2;
    svg.append(label(name, x, y + size * 0.8 * down, size, { 'text-anchor': anchor }));
  });
  data.series.forEach((_, si) => {
    const color = chartColor(spec, si);
    const point = (i: number): Point => at(i, farOf(drawing.marks[si][i]!.to));
    const runs = runsOf(drawing, si, around);
    const isWhole = runs.length === 1 && (runs[0].length === count || spec.blanks === 'span');
    if (isFilled(spec)) {
      const known = runs.flat().map(point);
      const opacity = 1 - clearness(spec, 'radar') / 100;
      svg.append(
        svgNode('path', {
          d: closed(known),
          fill: f.paint(paintOf(spec, data.series.length, si), fillOf(spec, si)),
          'fill-opacity': opacity,
        }),
      );
    }
    const [first, last] = [runs[0], runs[runs.length - 1]];
    // A line that is not whole goes on from the last category to the first all the same.
    const isJoined = runs.length > 1 && first[0] === 0 && last[last.length - 1] === count - 1;
    const joined = isJoined ? [[...last, ...first], ...runs.slice(1, -1)] : runs;
    const look = lineOf(spec, si);
    const d = isWhole
      ? closed(runs[0].map(point))
      : joined.map((run) => pathThrough(run.map(point))).join(' ');
    if (!isFilled(spec)) svg.append(...lineNode(d, look, color, z));
    drawing.marks[si].forEach((mark, i) => {
      if (mark?.value == null) {
        return;
      }
      const marker = isFilled(spec) ? 'none' : look.marker;
      const node = markNode(marker, point(i), pointColor(spec, data.series.length, si, i), z);
      svg.append(titled(node, tip(drawing, si, i, mark)));
      const text = labelOf(drawing, si, i);
      if (text !== '') labels.append(besideMark('above', text, point(i), 7 * z, size, z));
    });
  });
  // The numbers of the axis stand over the lines, beside the one that goes up.
  for (const v of scale.lines) {
    const look = { 'text-anchor': 'end', stroke: '#ffffff', 'stroke-width': 3 * z, 'paint-order': 'stroke' };
    labels.append(label(scale.named(v), cx - 4 * z, cy - farOf(v) + size * 0.35, size, look));
  }
  svg.append(labels);
}
