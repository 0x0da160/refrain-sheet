// SPDX-License-Identifier: MIT
/**
 * What a chart part draws beside the values of its series: trend lines, error
 * bars, and what is between the lines (`src/core/workbook/chart/analysis.ts`).
 * Read from it, and written for a chart that has other ones now.
 */
import {
  type ChartErrors,
  type ChartLinks,
  type ChartTrend,
  DOWN_COLOR,
  type ErrorKind,
  type ErrorNumbers,
  MAX_TREND_ORDER,
  MAX_TREND_PERIOD,
  MIN_TREND_ORDER,
  type TrendKind,
  UP_COLOR,
} from '../../../workbook/chart/analysis';
import { MAX_LINE_WIDTH, MIN_LINE_WIDTH } from '../../../workbook/chart/lines';
import {
  chartColor,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  hasPlaces,
  isSource,
  MAX_CHART_TEXT,
  seriesType,
} from '../../../workbook/sheet/charts';
import { drawingColor, type Palette } from '../color';
import { child, childrenOf, escapeXml, numAttr, tag, type XmlNode } from '../xml';
import { DASHES, dashOf, isSet, LINE_UNITS } from './lines';

/** What extras are read with. */
export interface ReadingExtras {
  palette: Palette;
  isLater: boolean;
  /** The cells that a reference names, or the numbers there are in place of them. */
  cellsIn(node: XmlNode | undefined): ChartSource | number[];
}

const TRENDS: Readonly<Record<TrendKind, string>> = {
  linear: 'linear',
  exponential: 'exp',
  logarithmic: 'log',
  power: 'power',
  polynomial: 'poly',
  average: 'movingAvg',
};
const ERRORS: Readonly<Record<ErrorKind, string>> = {
  fixed: 'fixedVal',
  percent: 'percentage',
  deviation: 'stdDev',
  error: 'stdErr',
  own: 'cust',
};
/** The kinds of errors whose size is said by a number. */
const SIZED: readonly ErrorKind[] = ['fixed', 'percent', 'deviation'];

const keyOf = <K extends string>(
  names: Readonly<Record<K, string>>,
  name: string | undefined,
): K | undefined => (Object.keys(names) as K[]).find((key) => names[key] === name);

const val = (name: string, value: string | number | boolean): string =>
  tag(`c:${name}`, { val: typeof value === 'boolean' ? Number(value) : value });

const paint = (color: string): string =>
  `<a:solidFill>${tag('a:srgbClr', { val: color.slice(1).toUpperCase() })}</a:solidFill>`;

// ----- Reading -----

/** The color of the line of `node`; without one it is black. */
const lineColor = (node: XmlNode, palette: Palette): string =>
  drawingColor(child(child(child(node, 'spPr'), 'ln'), 'solidFill'), palette) ?? '#000000';

export function readTrends(series: XmlNode, { palette, isLater }: ReadingExtras): ChartTrend[] {
  return childrenOf(series, 'trendline').flatMap((node): ChartTrend[] => {
    const kind = keyOf(TRENDS, child(node, 'trendlineType')?.attrs.val ?? 'linear');
    if (!kind) {
      return [];
    }
    const line = child(child(node, 'spPr'), 'ln');
    const units = numAttr(line?.attrs.w);
    const at = (name: string): number | null => numAttr(child(node, name)?.attrs.val);
    const [order, period, start] = [at('order'), at('period'), at('intercept')];
    const beyond = (name: 'forward' | 'backward'): Pick<ChartTrend, 'forward' | 'backward'> => {
      const far = at(name);
      return far !== null && far > 0 ? { [name]: far } : {};
    };
    const name = child(node, 'name')?.text;
    const dash = dashOf(line);
    const limited = (n: number, low: number, high: number): number =>
      Math.round(Math.min(high, Math.max(low, n)));
    return [
      {
        kind,
        ...(kind === 'polynomial' ? { order: limited(order ?? 2, MIN_TREND_ORDER, MAX_TREND_ORDER) } : {}),
        ...(kind === 'average' ? { period: limited(period ?? 2, 2, MAX_TREND_PERIOD) } : {}),
        ...beyond('forward'),
        ...beyond('backward'),
        ...(start === null ? {} : { start }),
        ...(name ? { name: name.slice(0, MAX_CHART_TEXT) } : {}),
        ...(isSet(node, 'dispEq', isLater) ? { equation: true } : {}),
        ...(isSet(node, 'dispRSqr', isLater) ? { fit: true } : {}),
        color: lineColor(node, palette),
        ...(dash ? { dash } : {}),
        width:
          units === null
            ? 0.75
            : Math.min(
                MAX_LINE_WIDTH,
                Math.max(MIN_LINE_WIDTH, Math.round((units / LINE_UNITS) * 100) / 100),
              ),
      },
    ];
  });
}

export function readErrors(series: XmlNode, { palette, isLater, cellsIn }: ReadingExtras): ChartErrors[] {
  return childrenOf(series, 'errBars').flatMap((node): ChartErrors[] => {
    const kind = keyOf(ERRORS, child(node, 'errValType')?.attrs.val ?? 'fixedVal');
    const side = child(node, 'errBarType')?.attrs.val;
    const amount = numAttr(child(node, 'val')?.attrs.val);
    const isDrawn = child(child(child(node, 'spPr'), 'ln'), 'noFill') === undefined;
    if (!kind || !isDrawn) {
      return [];
    }
    return [
      {
        ...(child(node, 'errDir')?.attrs.val === 'x' ? { along: 'x' as const } : {}),
        ...(side === 'plus' || side === 'minus' ? { side } : {}),
        kind,
        ...(SIZED.includes(kind) ? { amount: Math.abs(amount ?? 1) } : {}),
        ...(kind === 'own'
          ? { plus: cellsIn(child(node, 'plus')), minus: cellsIn(child(node, 'minus')) }
          : {}),
        ...(isSet(node, 'noEndCap', isLater) ? { noCaps: true } : {}),
        color: lineColor(node, palette),
      },
    ];
  });
}

/** What is between the lines of the plots `nodes`. */
export function readLinks(nodes: readonly XmlNode[], palette: Palette): ChartLinks | undefined {
  const all = nodes.flatMap(({ children }) => children);
  const has = (name: string): XmlNode | undefined => all.find((own) => own.name === name);
  const bars = has('upDownBars');
  const colorOf = (name: string, usual: string): string | null => {
    const color = drawingColor(child(child(child(bars, name), 'spPr'), 'solidFill'), palette);
    return color === usual ? null : color;
  };
  const [up, down] = [colorOf('upBars', UP_COLOR), colorOf('downBars', DOWN_COLOR)];
  const links: ChartLinks = {
    ...(has('hiLowLines') ? { highLow: true } : {}),
    ...(bars ? { upDown: true } : {}),
    ...(up ? { up } : {}),
    ...(down ? { down } : {}),
    ...(has('dropLines') ? { drop: true } : {}),
  };
  return Object.keys(links).length > 0 ? links : undefined;
}

// ----- Writing -----

const thinLine = (color: string, width = 0.75, dash?: ChartTrend['dash']): string =>
  `<c:spPr><a:ln w="${Math.round(width * LINE_UNITS)}" cap="rnd">${dash === 'none' ? '<a:noFill/>' : paint(color)}` +
  `${dash && dash !== 'none' ? tag('a:prstDash', { val: DASHES[dash] }) : ''}</a:ln></c:spPr>`;

/** The trend lines of the series number `i`, as the chart has them. */
export const trendsXml = (spec: ChartSpec, i: number): string[] =>
  (spec.trends?.[i] ?? []).map(
    ({ kind, order, period, forward, backward, start, name, equation, fit, color, dash, width }) =>
      `<c:trendline>${name ? `<c:name>${escapeXml(name)}</c:name>` : ''}` +
      thinLine(color ?? chartColor(spec, i), width ?? 1.5, dash) +
      val('trendlineType', TRENDS[kind]) +
      (kind === 'polynomial' ? val('order', order ?? 2) : '') +
      (kind === 'average' ? val('period', period ?? 2) : '') +
      (forward === undefined || kind === 'average' ? '' : val('forward', forward)) +
      (backward === undefined || kind === 'average' ? '' : val('backward', backward)) +
      (start === undefined || !['linear', 'exponential', 'polynomial'].includes(kind)
        ? ''
        : val('intercept', start)) +
      `${val('dispRSqr', fit === true)}${val('dispEq', equation === true)}</c:trendline>`,
  );

/** The error bars of the series number `i`; `refs` gives the text of a reference, and `numbers` what these say now. */
export function errorsXml(
  spec: ChartSpec,
  i: number,
  numbers: ReadonlyArray<ErrorNumbers | undefined>,
  reference: (source: ChartSource) => string | null,
): string[] {
  const isPlaced = hasPlaces(seriesType(spec, i));
  return (spec.errors?.[i] ?? []).map((own, n) => {
    const side = (name: 'plus' | 'minus'): string => {
      const listed = numbers[n]?.[name] ?? [];
      const points = listed
        .map((v, at) => (v === null ? '' : tag('c:pt', { idx: at }, `<c:v>${v}</c:v>`)))
        .join('');
      const cells = own[name];
      const formula = isSource(cells) ? reference(cells) : null;
      const stored = `<c:formatCode>General</c:formatCode>${val('ptCount', listed.length)}${points}`;
      return formula === null
        ? `<c:${name}><c:numLit>${stored}</c:numLit></c:${name}>`
        : `<c:${name}><c:numRef><c:f>${escapeXml(formula)}</c:f><c:numCache>${stored}</c:numCache></c:numRef></c:${name}>`;
    };
    return (
      `<c:errBars>${isPlaced ? val('errDir', own.along ?? 'y') : ''}` +
      val('errBarType', own.side ?? 'both') +
      val('errValType', ERRORS[own.kind]) +
      val('noEndCap', own.noCaps === true) +
      (own.kind === 'own' ? side('plus') + side('minus') : '') +
      (SIZED.includes(own.kind) ? val('val', own.amount ?? 1) : '') +
      `${thinLine(own.color ?? '#595959')}</c:errBars>`
    );
  });
}

/** What is between the lines in a plot of `type`, by the names of its elements. */
export function linksXml({ links = {} }: ChartSpec, type: ChartType): Record<string, string | null> {
  const isLine = type === 'line';
  const filled = (name: string, color: string): string =>
    `<c:${name}><c:spPr>${paint(color)}<a:ln w="9525">${paint('#404040')}</a:ln></c:spPr></c:${name}>`;
  return {
    dropLines:
      links.drop && (isLine || type === 'area') ? `<c:dropLines>${thinLine('#7f7f7f')}</c:dropLines>` : null,
    hiLowLines: links.highLow && isLine ? `<c:hiLowLines>${thinLine('#404040')}</c:hiLowLines>` : null,
    upDownBars:
      links.upDown && isLine
        ? `<c:upDownBars>${val('gapWidth', 150)}${filled('upBars', links.up ?? UP_COLOR)}` +
          `${filled('downBars', links.down ?? DOWN_COLOR)}</c:upDownBars>`
        : null,
  };
}
