// SPDX-License-Identifier: MIT
/** What the plots of a chart part say together: the order of their series, and the value axis each goes by. */
import { type ChartType, hasPlaces } from '../../../workbook/sheet/charts';
import type { Area } from '../area';

/** The app's chart type for each plot of the format, bars that stand and lie alike, and whether it looks the same. */
export const PLOTS: Readonly<Record<string, readonly [ChartType, boolean]>> = {
  barChart: ['bar', true],
  bar3DChart: ['bar', true],
  lineChart: ['line', true],
  stockChart: ['line', true],
  line3DChart: ['line', false],
  areaChart: ['area', true],
  area3DChart: ['area', false],
  pieChart: ['pie', true],
  pie3DChart: ['pie', true],
  ofPieChart: ['pie', false],
  doughnutChart: ['doughnut', true],
  scatterChart: ['scatter', true],
  bubbleChart: ['bubble', true],
  radarChart: ['radar', true],
};

const typeOf = (name: string): ChartType | undefined => PLOTS[name]?.[0];
const isPoints = (name: string): boolean => PLOTS[name] !== undefined && hasPlaces(PLOTS[name][0]);

/** Those of the plots called `names` that the app reads together: points and radars have no other plots beside them. */
export const readPlots = (names: readonly string[]): boolean[] => {
  const first = typeOf(names.find((name) => PLOTS[name]) ?? '');
  const isAlone = (type: ChartType | undefined): boolean =>
    type !== undefined && (hasPlaces(type) || type === 'radar');
  return names
    .map(typeOf)
    .map((own) => own !== undefined && (own === first || !(isAlone(own) || isAlone(first))));
};

/** What a series of points calls its places and its values, which others call its categories and values. */
export const POINT_PARTS: Readonly<Record<string, string>> = { cat: 'xVal', val: 'yVal' };
/** The sizes of bubbles. */
export const SIZES = 'bubbleSize';

/** `series`, as they stand in the file, in the order the chart has them. `orderOf` gives the number the file has. */
export function inOrder<T>(series: readonly T[], orderOf: (series: T) => number | null): T[] {
  const orders = series.map(orderOf);
  return orders.includes(null)
    ? series.slice()
    : series
        .map((own, i) => ({ own, order: orders[i]! }))
        .sort((a, b) => a.order - b.order)
        .map(({ own }) => own);
}

interface PlotAxes {
  name: string;
  /** The ids of its axes: that of the categories or of the places of points, and that of the values. */
  ids: readonly string[];
  /** How many series it has. */
  count: number;
}

/**
 * The value axes that `plots` go by, in order: that of the first plot that
 * has series, which is the chart's own, and then the second one. `all` are
 * the ids of the axes that show numbers, one of which has the places of points.
 */
export function valueAxes(plots: readonly PlotAxes[], all: readonly string[]): string[] {
  const own = [...plots.filter(({ count }) => count > 0), ...plots];
  const isValues = ({ name, ids }: PlotAxes, id: string): boolean =>
    all.includes(id) && !(isPoints(name) && id === ids[0]);
  return [...new Set(own.flatMap((plot) => plot.ids.filter((id) => isValues(plot, id))))];
}

/** The number, in the order of `valueAxes`, of the one that a plot with the axes `ids` goes by. */
export const axisNumber = (ids: readonly string[], axes: readonly string[]): number =>
  Math.max(
    0,
    axes.findIndex((id) => ids.includes(id)),
  );

/** The id of the axis of the categories: that of the first plot, those with series first, by the first of the axes `values`. */
export function namesAxis(plots: readonly PlotAxes[], values: readonly string[]): string | undefined {
  const own = [...plots.filter(({ count }) => count > 0), ...plots];
  const first = own.find(({ ids }) => axisNumber(ids, values) === 0);
  return first?.ids.find((id) => !values.includes(id));
}

/** Whether `area` is more than a part of one row or column. */
export const isTable = ({ top, left, bottom, right }: Area): boolean => top !== bottom && left !== right;

/**
 * The cells of the categories themselves among those of `area`, which has the
 * groups they are in before them; `values` are the cells of their values.
 */
export function innermost<T extends Area>(area: T, values: Area | null): T {
  if (!isTable(area)) {
    return area;
  }
  const isRow = values !== null && values.top === values.bottom && values.left !== values.right;
  return isRow ? { ...area, top: area.bottom } : { ...area, left: area.right };
}
