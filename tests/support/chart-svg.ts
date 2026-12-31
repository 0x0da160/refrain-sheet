// SPDX-License-Identifier: MIT
/** What the picture of a chart has, and where, for tests. */
import type { ChartData, ChartSpec } from '../../src/core/workbook/sheet/charts';
import type { ChartWords } from '../../src/ui/chart/parts';
import { buildChartSvg } from '../../src/ui/chart/view';

const WORDS: ChartWords = {
  series: (n) => `Series ${n}`,
  noData: 'Nothing',
  trend: (kind, name) => `${kind} ${name}`,
  unit: String,
  note: (text, note) => `${text} (${note})`,
};

/** The chart `spec` of `data`, 480 × 300 pixels large. */
export const drawChart = (spec: Partial<ChartSpec>, data: ChartData): SVGElement =>
  buildChartSvg({ type: 'bar', data, ...spec }, data, 480, 300, 1, WORDS);

export const textsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('text')].map((own) => own.textContent);

/** What the marks say when they are pointed at, in the order they are drawn. */
export const tipsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('[data-tooltip]')].map((own) => own.getAttribute('data-tooltip')!);

export const markOf = (svg: SVGElement, tip: string): Element =>
  svg.querySelector(`[data-tooltip="${tip}"]`)!;

export const numberOf = (own: Element, name: string): number => Number(own.getAttribute(name));

/** Where the text `text` is. */
export function textAt(svg: SVGElement, text: string): { x: number; y: number; own: Element } {
  const own = [...svg.querySelectorAll('text')].find((each) => each.textContent === text)!;
  return { x: numberOf(own, 'x'), y: numberOf(own, 'y'), own };
}

/** The box around the points of a path. */
export function boxOf(path: Element): { left: number; right: number; top: number; bottom: number } {
  const d = path.getAttribute('d')!;
  const points = [...d.matchAll(/(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)(?= |$)/g)];
  // The radii of an arc are not a point.
  const own = points.filter(({ index }) => d[index - 1] !== 'A');
  const [xs, ys] = [own.map(([, x]) => Number(x)), own.map(([, , y]) => Number(y))];
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}
