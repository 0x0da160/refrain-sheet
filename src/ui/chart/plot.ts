// SPDX-License-Identifier: MIT
/**
 * The charts with two axes: bars, lines and areas, each series from zero or
 * on top of the one before, and points and bubbles, which are placed by an
 * axis of numbers in place of the names of categories. One chart may have
 * bars, lines and areas, and a second value axis at the right for some of
 * them. Lines are 2px with ringed markers, areas a wash under such a line,
 * and gridlines hairlines, unless the chart says how they look.
 */
import { type ChartData, type ChartSpec, type ChartType, seriesType } from '../../core/workbook/sheet/charts';
import { axes } from './axes';
import { bars } from './bars';
import { bubbles } from './bubbles';
import { errors, trends } from './extras';
import { lines, links } from './lines';
import type { ChartWords, Frame } from './parts';
import { bandsOf, type Drawing, marksOf } from './values';
import { svgNode } from '../svg';

/** What goes between a value axis, or two, and the names of the categories. */
export function cartesian(spec: ChartSpec, data: ChartData, f: Frame, words: ChartWords): void {
  const labels = svgNode('g', { 'pointer-events': 'none' });
  const bands = bandsOf(spec, data);
  const drawing: Drawing = { spec, data, marks: marksOf(spec, data), bands, f, labels, words };
  const plot = axes(drawing);
  const all = data.series.map((_, si) => si);
  const of = (type: ChartType): number[] => all.filter((si) => seriesType(spec, si) === type);
  // Areas are behind the bars, and lines before them.
  lines(drawing, plot, of('area'));
  bars(drawing, plot);
  if (spec.links) links(drawing, plot);
  if (spec.type === 'bubble') bubbles(drawing, plot);
  if (spec.errors) errors(drawing, plot);
  lines(drawing, plot, [...of('line'), ...of('scatter')]);
  if (spec.trends) trends(drawing, plot);
  f.svg.append(labels);
}
