// SPDX-License-Identifier: MIT
/** Drawings of `.xlsx` files written part by part, and their objects as the app has them, for tests. */
import { expect } from 'vitest';
import { type ChartAxis, shareFormat, WHOLE_SHARES } from '../../src/core/workbook/chart/axes';
import { LINE_WIDTH, linesFor, lineOf } from '../../src/core/workbook/chart/lines';
import type { RsfDocument } from '../../src/core/rsf/document';
import { chartData } from '../../src/core/workbook/chart/data';
import {
  chartColor,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  colorsCategories,
  hasDates,
  clearness,
  isLined,
  paintOf,
  hasExtras,
  hasLegend,
  legendCount,
  usualClearness,
  hasLines,
  hasPlaces,
  hasTable,
  hasShares,
  isDeep,
  isFilled,
  isRound,
  labelAt,
  labelPartsOf,
  labelPlaceOf,
  mapSources,
  onSecondAxis,
  seriesOn,
  seriesType,
  sourcesOf,
  stackOf,
} from '../../src/core/workbook/sheet/charts';
import { handlesOf } from '../../src/core/workbook/shape';
import {
  charLooks,
  TEXT_LOOKS,
  withObjectText,
  withTextLook,
} from '../../src/core/workbook/sheet/object-text';
import { objectDefaults, type SheetObject } from '../../src/core/workbook/sheet/objects';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import { OpenXlsx, type SavedXlsx } from './xlsx-edits';
import { REL_NS, relsXml, rowsXml, type TestBook, TYPES, typesXml, xlsxFile } from './xlsx-files';

export const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006';
export const DRAWING = 'xl/drawings/drawing1.xml';
export const DRAWING_RELS = 'xl/drawings/_rels/drawing1.xml.rels';

/** The start of a PNG of this width: enough for its type and size, and another file for each width. */
export const png = (width: number): Uint8Array =>
  new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
    ...[0, 0, 0, width, 0, 0, 0, 20, 8, 6, 0, 0, 0],
  ]);

/** Pixels in the unit drawings use. */
export const px = (n: number): number => n * 9525;

const corner = (name: string, col: number, row: number, dx = 0, dy = 0): string =>
  `<xdr:${name}><xdr:col>${col}</xdr:col><xdr:colOff>${px(dx)}</xdr:colOff>` +
  `<xdr:row>${row}</xdr:row><xdr:rowOff>${px(dy)}</xdr:rowOff></xdr:${name}>`;

/** An anchor from the cell at `col` and `row`, 3 and 4 px into it, of this size. */
export const oneCell = (content: string, col = 1, row = 2, width = 100, height = 50): string =>
  `<xdr:oneCellAnchor>${corner('from', col, row, 3, 4)}` +
  `<xdr:ext cx="${px(width)}" cy="${px(height)}"/>${content}<xdr:clientData/></xdr:oneCellAnchor>`;

export const twoCell = (
  content: string,
  from: [col: number, row: number],
  to: [col: number, row: number],
  as = '',
): string =>
  `<xdr:twoCellAnchor${as}>${corner('from', ...from)}${corner('to', ...to)}${content}<xdr:clientData/></xdr:twoCellAnchor>`;

/** The place of what is in a group, or with `rot` and the like of any shape. */
export const xfrm = (x: number, y: number, w: number, h: number, more = ''): string =>
  `<a:xfrm${more}><a:off x="${px(x)}" y="${px(y)}"/><a:ext cx="${px(w)}" cy="${px(h)}"/></a:xfrm>`;

export const picture = (name: string, rel = 'rId1', more = ''): string =>
  `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="${name}" descr="what is on it"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
  `<xdr:blipFill><a:blip r:embed="${rel}"/>${more}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
  `<xdr:spPr>${xfrm(0, 0, 100, 50)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;

export const RED = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
export const SHADOW = '<a:effectLst><a:outerShdw blurRad="50800" dist="38100" dir="2700000"/></a:effectLst>';

/** A shape with this look after its geometry, and `text` of paragraphs. */
export const shape = (name: string, look = RED, text = '', place = xfrm(0, 0, 100, 50)): string =>
  `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="3" name="${name}"/><xdr:cNvSpPr/></xdr:nvSpPr>` +
  `<xdr:spPr>${place}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${look}</xdr:spPr>` +
  `${text === '' ? '' : `<xdr:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>${text}</xdr:txBody>`}</xdr:sp>`;

export const group = (
  members: string,
  space: [x: number, y: number, w: number, h: number],
  frame = space,
): string => {
  const inside = xfrm(...space)
    .replace('a:off', 'a:chOff')
    .replace('a:ext', 'a:chExt')
    .replace(/<\/?a:xfrm>/g, '');
  return (
    `<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="4" name="Group"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr>` +
    `<xdr:grpSpPr>${xfrm(...frame).replace('</a:xfrm>', `${inside}</a:xfrm>`)}</xdr:grpSpPr>${members}</xdr:grpSp>`
  );
};

/** What stands in for something the app cannot read. */
export const standIn = (content: string): string =>
  '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
  '<mc:Choice xmlns:cx1="http://schemas.microsoft.com/office/drawing/2015/9/8/chartex" Requires="cx1">' +
  '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="9" name="New"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr></xdr:graphicFrame></mc:Choice>' +
  `<mc:Fallback>${content}</mc:Fallback></mc:AlternateContent>`;

export const chartFrame = (name: string, rel: string): string =>
  `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="5" name="${name}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
  '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic>' +
  `<a:graphicData uri="${DRAWING_NS}/chart"><c:chart xmlns:c="${DRAWING_NS}/chart" r:id="${rel}"/></a:graphicData></a:graphic></xdr:graphicFrame>`;

/** A reference to cells of the test file with what they have. */
const cache = (kind: 'str' | 'num', range: string, list: ReadonlyArray<string | number>): string =>
  `<c:${kind}Ref><c:f>S!${range}</c:f><c:${kind}Cache>${kind === 'num' ? '<c:formatCode>General</c:formatCode>' : ''}` +
  `<c:ptCount val="${list.length}"/>${list.map((v, at) => `<c:pt idx="${at}"><c:v>${v}</c:v></c:pt>`).join('')}` +
  `</c:${kind}Cache></c:${kind}Ref>`;
const COLUMNS = [
  ['B', 'First', [10, 20, 30, 40]],
  ['C', 'Second', [45, 40, 35, 30]],
] as const;

/** What a series of a chart says of the cells it shows, those of the test file: its name, then the rest. */
function cellsOf(i: number): [name: string, rest: string] {
  const [column, title, values] = COLUMNS[i === 0 ? 0 : 1];
  return [
    `<c:tx>${cache('str', `$${column}$1`, [title])}</c:tx>`,
    `<c:cat>${cache('str', '$A$2:$A$5', ['n1', 'n2', 'n3', 'n4'])}</c:cat>` +
      `<c:val>${cache('num', `$${column}$2:$${column}$5`, values)}</c:val>`,
  ];
}

/** The series number `i` of a chart of the test file, with `look` between its name and its cells. */
export const series = (i: number, look = '', after = ''): string => {
  const [name, rest] = cellsOf(i);
  return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${name}${look}${rest}${after}</c:ser>`;
};

/** The series number `i` of a scatter chart: the numbers of one column of the test file over those of the other. */
export const pointSeries = (i: number, look = '', after = ''): string => {
  const [[x, , places], [y, title, values]] = i === 0 ? COLUMNS : [COLUMNS[1], COLUMNS[0]];
  return (
    `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${cache('str', `$${y}$1`, [title])}</c:tx>${look}` +
    `<c:xVal>${cache('num', `$${x}$2:$${x}$5`, places)}</c:xVal>` +
    `<c:yVal>${cache('num', `$${y}$2:$${y}$5`, values)}</c:yVal>${after}</c:ser>`
  );
};

/** Two axes, with `x` in the one of the categories and `y` in the one of the values. */
export const axes = (x = '', y = ''): string => {
  const start = (id: number, position: string): string =>
    `<c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${position}"/>`;
  const end = '<c:numFmt formatCode="General" sourceLinked="1"/>';
  return (
    `<c:catAx>${start(1, 'b')}${x}${end}<c:crossAx val="2"/><c:crosses val="autoZero"/></c:catAx>` +
    `<c:valAx>${start(2, 'l')}<c:majorGridlines/>${y}${end}<c:crossAx val="1"/></c:valAx>`
  );
};

/** The second axes: the names of the categories hidden, and the values at the other side, with `y`. */
export const secondAxes = (y = ''): string =>
  axes('', y)
    .replace(/(axId|crossAx) val="(\d)"/g, (_, name: string, id: string) => `${name} val="${Number(id) + 2}"`)
    .replace('<c:delete val="0"/>', '<c:delete val="1"/>')
    .replace('axPos val="l"', 'axPos val="r"')
    .replace('<c:majorGridlines/>', '')
    .replace('<c:crossAx val="3"/>', '$&<c:crosses val="max"/>');
/** A plot by the second axes. */
export const bySecond = (own: string): string =>
  own.replace('axId val="1"', 'axId val="3"').replace('axId val="2"', 'axId val="4"');

/** The axes `own` for points, both with numbers. */
export const pointAxes = (own = axes()): string => own.replace(/(<\/?c:)catAx>/g, '$1valAx>');

/** A plot of points with these series. */
export const points = (own = pointSeries(0)): string =>
  '<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>' +
  `${own}<c:axId val="1"/><c:axId val="2"/></c:scatterChart>`;

/** A plot of bars with these series. */
export const bars = (own = series(0) + series(1)): string =>
  '<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>' +
  `${own}<c:gapWidth val="150"/><c:axId val="1"/><c:axId val="2"/></c:barChart>`;

/** A chart part with this in its plot area, and `before` and `after` around that. */
export const chartPart = (plot = bars() + axes(), { before = '', after = '' } = {}): string =>
  `<c:chartSpace xmlns:c="${DRAWING_NS}/chart" xmlns:a="${DRAWING_NS}/main" xmlns:r="${REL_NS}"><c:roundedCorners val="0"/>` +
  `<c:chart>${before}<c:plotArea><c:layout/>${plot}</c:plotArea>${after}<c:plotVisOnly val="1"/></c:chart>` +
  '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>';

export const drawingXml = (anchors: string): string =>
  `<xdr:wsDr xmlns:xdr="${DRAWING_NS}/spreadsheetDrawing" xmlns:a="${DRAWING_NS}/main" xmlns:r="${REL_NS}">${anchors}</xdr:wsDr>`;

const n = (value: number): string => `<c><v>${value}</v></c>`;
const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
/** A header and four rows: names, and two columns of numbers. */
export const CELLS = rowsXml([
  [text('Name'), text('First'), text('Second')],
  ...[1, 2, 3, 4].map((i) => [text(`n${i}`), n(i * 10), n(50 - i * 5)]),
]);

/** A file whose worksheet `S` has the drawing with these anchors; `images` are its pictures, `rId1` and on. */
export function drawingFile(
  anchors: string,
  parts: NonNullable<TestBook['parts']> = {},
  rels: Array<[id: string, type: string, target: string]> = [],
): Promise<Uint8Array> {
  return xlsxFile({
    sheets: [
      {
        name: 'S',
        xml: `${CELLS}<drawing r:id="rId1"/>`,
        rels: [['rId1', 'drawing', '../drawings/drawing1.xml']],
      },
      { name: 'T', xml: CELLS },
    ],
    parts: {
      [TYPES]: typesXml(2, {
        [`/${DRAWING}`]: 'application/vnd.openxmlformats-officedocument.drawing+xml',
      }).replace('<Default', '<Default Extension="png" ContentType="image/png"/><Default'),
      [DRAWING]: drawingXml(anchors),
      [DRAWING_RELS]: relsXml([['rId1', 'image', '../media/image1.png'], ...rels]),
      'xl/media/image1.png': png(40),
      ...parts,
    },
  });
}

export const openDrawing = async (...file: Parameters<typeof drawingFile>): Promise<OpenXlsx> =>
  OpenXlsx.open(await drawingFile(...file));

/** Have the worksheet shown hold `next` in place of its objects. */
export function setObjects(
  { state, tab, doc }: OpenXlsx,
  change: (objects: readonly SheetObject[]) => readonly SheetObject[],
): void {
  const before = doc.objects;
  state.pushEntry(tab, {
    label: 'x',
    sheetId: doc.activeSheetId,
    ops: [{ type: 'objects', before, after: change(before), sheetId: doc.activeSheetId }],
  });
}

/** `object` with `change`, its text and the looks of it changed as the app does that. */
export function withChange(object: SheetObject, { text, ...change }: Partial<SheetObject>): SheetObject {
  const next = TEXT_LOOKS.reduce((own, key) => (key in change ? withTextLook(own, key, change[key]) : own), {
    ...object,
    ...change,
  });
  return text === undefined || text === object.text ? next : withObjectText(next, text);
}

/** Change the object called `name`. */
export const setObject = (book: OpenXlsx, name: string, change: Partial<SheetObject>): void =>
  setObjects(book, (all) => all.map((own) => (own.name === name ? withChange(own, change) : own)));

/** `objects` with those of a group next to each other, as a file has them. */
const stacked = (objects: readonly SheetObject[]): SheetObject[] =>
  objects.flatMap((own, i) =>
    own.group === undefined
      ? [own]
      : objects.findIndex(({ group: other }) => other === own.group) === i
        ? objects.filter(({ group: other }) => other === own.group)
        : [],
  );

/** The settings of a chart as they look, without those that say nothing about such a chart. */
function chartLooks(chart: ChartSpec, doc: RsfDocument): object {
  const data = chartData(doc, chart);
  const isPie = isRound(chart.type);
  const entries = (isPie ? data?.categories : data?.series) ?? [];
  const listed = legendCount(chart, data?.series.length ?? 0, data?.categories.length ?? 0);
  // The worksheets by their number, and the names of the categories at every series.
  const at = ({ sheetId, ...cells }: ChartSource): ChartSource => ({
    ...cells,
    sheetId: String(doc.sheets.findIndex((other) => other.id === sheetId)),
  });
  const { series, ...ranges } = mapSources(chart, at);
  const names = series?.find((ser) => ser.categories)?.categories;
  const second = entries.flatMap((_, i) => (onSecondAxis(chart, entries.length, i) ? [i] : []));
  const types = isPie ? [] : entries.map((_, i) => seriesType(chart, i));
  // Only the series of its own type are in stacks, and only then the type of a chart of several says something.
  const isStack = stackOf(chart, chart.type) !== undefined && types.includes(chart.type);
  const shown = data?.series.slice(0, chart.type === 'pie' ? 1 : undefined) ?? [];
  const labels = shown.map((_, i) => labelPartsOf(chart, i));
  const first = labels.find((parts) => parts.length > 0);
  const isShare = first?.includes('percent') && !first.includes('value');
  const format = chart.labels?.format;
  // What is said of an axis that the chart does not have, or of labels it does not show.
  const without = [
    ...(isPie ? ['xTitle', 'yTitle', 'reverse', 'xAxis', 'yAxis'] : []),
    ...(isPie || second.length === 0 ? ['y2Title', 'y2Axis'] : []),
  ];
  // Nothing set is as good as no settings, and the app has no lines for the second axis.
  const { xAxis = {}, yAxis = {}, y2Axis = {} } = chart;
  // The names of categories have no limits and lines, and text has no format of numbers.
  const isText = JSON.stringify(chartData(doc, { ...chart, xAxis: undefined })) === JSON.stringify(data);
  // Shares are in whole percents without a format too.
  const written = (axis: ChartAxis, isSecond: boolean): ChartAxis => {
    const isUsual = JSON.stringify(axis.format) === JSON.stringify(WHOLE_SHARES);
    return isUsual && hasShares(chart, seriesOn(chart, entries.length, isSecond))
      ? { ...axis, format: undefined }
      : axis;
  };
  const has = (...own: ChartType[]): boolean => types.some((type) => own.includes(type));
  const isBars = has('bar', 'horizontalBar');
  const usualOverlap = isStack && (chart.type === 'bar' || chart.type === 'horizontalBar') ? 100 : 0;
  const { gap = 60, overlap = usualOverlap } = chart.bars ?? {};
  const isBody = isDeep(chart, entries.length);
  const isUsual = gap === 60 && (overlap === usualOverlap || isBody);
  const { start, hole, apart } = chart.slices ?? {};
  /** Whether the series number `i` shows its color: a line may have neither marks nor what is between these. */
  const isDrawn = (i: number): boolean => {
    const { marker, dash } = lineOf(chart, i);
    return !isLined(types[i]) || isFilled(chart) || marker !== 'none' || dash !== 'none';
  };
  const isVaried = colorsCategories(chart, entries.length);
  const hasAnyLine = hasLines(chart, isPie ? 0 : entries.length);
  // Nothing at all is as good as no settings.
  const some = (own: object): object | undefined =>
    Object.values(own).some((value) => value !== undefined) ? own : undefined;
  const extras = <T>(all: ReadonlyArray<T[] | null> | undefined, usual: (i: number) => Partial<T>): unknown =>
    types.map((_, i) =>
      hasExtras(chart, entries.length, i)
        ? (all?.[i]?.map((own) => ({ ...usual(i), ...own })) ?? null)
        : null,
    );
  // What is not filled does not say how clear it would be.
  const seenThrough = types.find(
    (type, i) => usualClearness(chart, type) > 0 && paintOf(chart, entries.length, i) !== 'none',
  );
  return {
    ...ranges,
    varied: isPie || !isVaried ? undefined : true,
    // Without a title it does not matter how large it is.
    card: some({ ...chart.card, heading: chart.title ? chart.card?.heading : undefined }),
    blanks: hasAnyLine ? chart.blanks : undefined,
    bars: isBars && !isUsual ? { gap, overlap: isBody ? undefined : overlap } : undefined,
    slices: isPie
      ? some({
          start,
          apart: apart?.slice(0, entries.length).some((far) => far > 0)
            ? apart.slice(0, entries.length)
            : undefined,
          hole: chart.type === 'doughnut' ? hole : undefined,
        })
      : undefined,
    bubbles: chart.type === 'bubble' ? chart.bubbles : undefined,
    filled: chart.type === 'radar' ? chart.filled : undefined,
    table: hasTable(chart) ? chart.table : undefined,
    depth: isBody || undefined,
    links: has('line') ? chart.links : has('area') ? some({ drop: chart.links?.drop }) : undefined,
    trends: extras(chart.trends, (i) => ({ color: chartColor(chart, i), width: LINE_WIDTH })),
    errors: extras(chart.errors, () => ({ color: '#595959' })),
    points: shown.map((_, i) =>
      (chart.points?.[i] ?? [])
        .map(({ at: n, color }) => {
          const label = labelAt(chart, i, n);
          const isOwn = JSON.stringify(label) !== JSON.stringify(labels[i]);
          return {
            at: n,
            color: isVaried || !isDrawn(i) ? undefined : color,
            label: isOwn ? label : undefined,
          };
        })
        .filter((own) => own.color !== undefined || own.label !== undefined),
    ),
    // It is as good as any other color that is not seen, and one of a category that is not there.
    unpainted: (isVaried ? (data?.categories ?? []) : shown).flatMap((_, i) =>
      paintOf(chart, entries.length, i) === 'none' ? [i] : [],
    ),
    unlisted: hasLegend(chart, listed) ? (chart.unlisted ?? []).filter((n) => n < listed) : [],
    xAxis: hasPlaces(chart.type)
      ? { ...xAxis, dates: undefined, lines: undefined }
      : {
          hidden: xAxis.hidden,
          lines: chart.type === 'radar' ? undefined : xAxis.lines,
          dates: hasDates(chart) || undefined,
          format: isText ? undefined : xAxis.format,
        },
    yAxis: written(yAxis, false),
    y2Axis: { ...written(y2Axis, true), noLines: undefined, minorLines: undefined },
    ...(series
      ? { data: undefined, series: series.map((ser) => ({ ...(names && { categories: names }), ...ser })) }
      : {}),
    // It has the first series only.
    ...(series && chart.type === 'pie' ? { series: series.slice(0, 1) } : {}),
    legend: hasLegend(chart, listed) ? chart.legend : listed > 1 || isPie ? 'none' : undefined,
    legendAlways: listed === 1 && hasLegend(chart, 1) ? true : undefined,
    clear: seenThrough === undefined ? undefined : clearness(chart, seenThrough),
    ...Object.fromEntries(without.map((key) => [key, undefined])),
    dataLabels: undefined,
    labels: first && {
      parts: labels,
      format: isShare ? shareFormat(first, format) : format,
      places: labels.map((parts, i) =>
        parts.length > 0 && !(isBody && !isPie) ? labelPlaceOf(chart, i) : undefined,
      ),
    },
    ...(isPie || isStack ? {} : { type: types[0] ?? chart.type }),
    ...(isStack ? {} : { stacked: undefined }),
    secondAxis: isPie ? [] : second,
    seriesTypes: types,
    colors: entries.map((_, i) => (isVaried || isDrawn(i) ? paintOf(chart, entries.length, i) : null)),
    lines: linesFor(
      chart.type,
      types.map((type, i) =>
        isLined(type) && !isFilled(chart)
          ? { ...lineOf(chart, i), ...(type === 'radar' ? { smooth: undefined } : {}) }
          : null,
      ),
    ),
    // Without cells there is nothing to leave out.
    shownOnly: sourcesOf(chart).length > 0 ? chart.shownOnly : undefined,
  };
}

/** The settings of a shape's text, which say nothing without one. */
const OF_TEXT = [
  ...(['text', 'runs', ...TEXT_LOOKS] as const),
  ...(['align', 'valign', 'textDirection', 'noWrap', 'textInsets'] as const),
];

/** How the text of a shape looks, for each character; a line break has no look. */
const textLooks = (object: SheetObject): unknown[] =>
  charLooks(object).flatMap(({ script, doubleUnderline, ...look }, i) =>
    object.text![i] === '\n'
      ? []
      : [
          {
            ...{ bold: !!look.bold, italic: !!look.italic, strike: !!look.strike },
            ...{ underline: look.underline ? (doubleUnderline ? 2 : 1) : 0 },
            ...{ color: look.textColor ?? '#000000', size: look.fontSize ?? 10, font: look.fontFamily },
            script: script === 'baseline' ? undefined : script,
          },
        ],
  );

/** A straight arrow with a head at its start alone as the one that starts at its other end, which looks the same. */
function facingOnward<T extends Partial<SheetObject>>(object: T): T {
  const { kind, shape: form, startHead, endHead, flipH, flipV } = object;
  if (kind !== 'arrow' || form || !startHead || endHead !== 'none') {
    return endHead === 'triangle' ? { ...object, endHead: undefined } : object;
  }
  return {
    ...object,
    startHead: undefined,
    endHead: startHead === 'triangle' ? undefined : startHead,
    flipH: flipH ? undefined : true,
    flipV: flipV ? undefined : true,
  };
}

/** The objects of a worksheet as they look, whatever their ids are. */
export function looksOf(sheet: Worksheet, doc: RsfDocument): unknown[] {
  const { images } = doc;
  const groups = new Map<string, number>();
  return stacked(sheet.objects).map(({ id: _, group: own, image, chart, ...object }) => {
    if (own !== undefined && !groups.has(own)) groups.set(own, groups.size + 1);
    const { fill: paint = 'none', stroke = 'none' } = object;
    // A text box with a fill or a line is read as a rectangle, which looks the same.
    const isBox = object.kind === 'text' && (paint !== 'none' || stroke !== 'none');
    const kind = isBox ? 'rect' : object.kind;
    const isDrawn = kind !== 'image' && kind !== 'chart';
    const { fill, ...line } = objectDefaults(object.kind);
    const text = { align: line.align, valign: line.valign };
    const defaults = {
      ...(isDrawn ? { stroke: line.stroke, strokeWidth: line.strokeWidth } : {}),
      ...(isDrawn && kind !== 'line' && kind !== 'arrow' ? { fill, ...(object.text ? text : {}) } : {}),
    };
    const { shape: form, handles, fillGradient } = object;
    const shown = {
      ...facingOnward(object),
      kind,
      aspectFree: undefined,
      handles: form && handlesOf(form, handles),
      fillGradient: paint === 'none' ? undefined : fillGradient,
    };
    const { id = '' } = object as Partial<SheetObject>;
    const looks = shown.text ? textLooks({ ...object, id }) : undefined;
    for (const key of shown.text ? (['runs', ...TEXT_LOOKS] as const) : OF_TEXT) {
      delete shown[key];
    }
    return {
      ...(looks ? { looks } : {}),
      ...defaults,
      ...Object.fromEntries(Object.entries(shown).filter(([, value]) => value !== undefined)),
      ...(own === undefined ? {} : { group: groups.get(own) }),
      ...(image === undefined ? {} : { image: images.get(image)?.bytes }),
      ...(chart === undefined ? {} : { chart: chartLooks(chart, doc) }),
    };
  });
}

/** Expect the file opened again to have the objects the app has. */
export async function sameObjects(book: OpenXlsx, file: SavedXlsx): Promise<void> {
  const { doc } = await file.back();
  const [own, now] = [book.doc, doc].map((all) => all.sheets.map((sheet) => looksOf(sheet, all)));
  // Slices that came with new cells are in the app's next colors, and in the file's next ones there.
  book.doc.sheets.forEach((sheet, s) =>
    stacked(sheet.objects).forEach(({ chart }, i) => {
      const known = chart && isRound(chart.type) ? chart.colors?.length : undefined;
      for (const looks of known === undefined ? [] : [own, now]) {
        const { colors } = (looks[s][i] as { chart?: { colors?: string[] } } | undefined)?.chart ?? {};
        colors?.fill('', known);
      }
      // Cells of each series that make up one range are read as that.
      const [mine, read] = [own, now].map(
        (looks) => (looks[s][i] as { chart?: ChartSpec } | undefined)?.chart,
      );
      if (mine?.series && read?.source) {
        expect(chartData(doc, stacked(doc.sheets[s].objects)[i].chart!)).toEqual(chartData(book.doc, chart!));
        delete mine.series;
        delete read.source;
        delete read.seriesInRows;
      }
    }),
  );
  expect(now).toEqual(own);
}
