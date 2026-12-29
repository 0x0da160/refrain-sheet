// SPDX-License-Identifier: MIT
/**
 * The numbers a chart part shows: how its axes run and are written, and what
 * the labels at its values say, as the app's {@link ChartAxis} and
 * {@link ChartLabels}; and the format codes for these.
 */
import type { NumberFormat } from '../../../workbook/cell/style';
import {
  type ChartAxis,
  type ChartLabels,
  type ChartNames,
  LABEL_PARTS,
  type LabelLook,
  type LabelPart,
  labelPlaces,
  MAX_LOG_BASE,
  shareFormat,
  WHOLE_SHARES,
} from '../../../workbook/chart/axes';
import { LABEL_PLACES, type LabelPlace } from '../../../workbook/chart/looks';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { type ChartSpec, type ChartType, isRound } from '../../../workbook/sheet/charts';
import { isSet } from './lines';
import { numberFormatCode, readNumberFormat } from '../number-format';
import { boolAttr, child, childrenOf, numAttr, tag, type XmlNode } from '../xml';

/** What a chart has of its axes and labels. */
export type ChartNumbers = Pick<ChartSpec, 'dataLabels' | 'labels' | 'xAxis' | 'yAxis' | 'y2Axis'>;

/** What the format calls the places of labels. */
export const PLACES: Readonly<Record<LabelPlace, string>> = {
  center: 'ctr',
  insideEnd: 'inEnd',
  insideBase: 'inBase',
  outsideEnd: 'outEnd',
  above: 't',
  below: 'b',
  left: 'l',
  right: 'r',
  fit: 'bestFit',
};

/** Where labels are when the format does not say. */
export const impliedPlace = (type: ChartType, isStacked: boolean): LabelPlace | undefined =>
  ['line', 'scatter', 'bubble'].includes(type) ? 'right' : labelPlaces(type, isStacked)[0];

/** What so many of a number are called that the numbers of an axis are written in. */
export const UNIT_NAMES: Readonly<Record<string, number>> = {
  hundreds: 1e2,
  thousands: 1e3,
  tenThousands: 1e4,
  hundredThousands: 1e5,
  millions: 1e6,
  tenMillions: 1e7,
  hundredMillions: 1e8,
  billions: 1e9,
  trillions: 1e12,
};

/** What the format calls each part of a label. */
export const LABEL_FLAGS: Readonly<Record<LabelPart, string>> = {
  series: 'showSerName',
  category: 'showCatName',
  value: 'showVal',
  percent: 'showPercent',
};

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether the numbers in labels of `parts` are shares only. Beside values, shares have no format of their own. */
const isShareOnly = (parts: readonly LabelPart[]): boolean =>
  parts.includes('percent') && !parts.includes('value');

// ----- Number formats -----

/** The format `node` (an axis or labels) has for its numbers; undefined when they are written as in the cells. */
function formatOf(node: XmlNode | undefined, language: DisplayLanguageId): NumberFormat | null | undefined {
  const format = child(node, 'numFmt');
  return !format || boolAttr(format.attrs.sourceLinked, false)
    ? undefined
    : readNumberFormat(format.attrs.formatCode ?? 'General', language).format;
}

/** The format of numbers, or of the cells they are linked to. */
const numFmt = (
  format: NumberFormat | null | undefined,
  linked: NumberFormat | undefined,
  language: DisplayLanguageId,
): string =>
  tag('c:numFmt', {
    formatCode: codeOf(format === undefined ? linked : format, language),
    sourceLinked: format === undefined ? '1' : '0',
  });

export const codeOf = (format: NumberFormat | null | undefined, language: DisplayLanguageId): string =>
  format ? numberFormatCode(format, language) : 'General';

/** The format of an axis: its own, or that of the `linked` cells; shares have one too. */
export const axisFormat = (
  { format }: ChartAxis,
  hasShares: boolean,
  linked: NumberFormat | undefined,
  language: DisplayLanguageId,
): string => numFmt(format === undefined && hasShares ? WHOLE_SHARES : format, linked, language);

/** The format of the numbers in labels that look like `labels` and say `parts`, or nothing when they are written as in the cells. */
export function labelFormat(
  labels: LabelLook,
  parts: readonly LabelPart[],
  language: DisplayLanguageId,
): string {
  const format = isShareOnly(parts) ? shareFormat(parts, labels.format) : labels.format;
  return format === undefined ? '' : numFmt(format, undefined, language);
}

// ----- Axes -----

/** What a chart part is read with. */
export interface ReadingChart {
  language: DisplayLanguageId;
  /** What a file means that does not say yes or no: Excel 2007 means no, and what came after it yes. */
  isLater: boolean;
}

const isOn = (node: XmlNode | undefined, name: string): boolean => isSet(node, name, false);

/** Whether the numbers or names along an axis are not shown. */
export const isHidden = (axis: XmlNode, isLater: boolean): boolean =>
  isSet(axis, 'delete', isLater) || child(axis, 'tickLblPos')?.attrs.val === 'none';

export function readNames(axis: XmlNode | undefined, { language, isLater }: ReadingChart): ChartNames {
  const format = formatOf(axis, language);
  return {
    ...(axis && isHidden(axis, isLater) ? { hidden: true } : {}),
    ...(format === undefined ? {} : { format }),
    ...(axis?.name === 'dateAx' ? { dates: true } : {}),
    ...(axis && hasLines(axis) ? { lines: true } : {}),
  };
}

export const isBackwards = (axis: XmlNode | undefined): boolean =>
  child(child(axis, 'scaling'), 'orientation')?.attrs.val === 'maxMin';

/**
 * Whether what stands along `axis` is at the other side than the left or the
 * bottom. It is where the axis it `crosses` begins, unless it says otherwise,
 * and that axis may run the other way.
 */
export function isOpposite(axis: XmlNode | undefined, crossed: XmlNode | undefined): boolean {
  const labels = child(axis, 'tickLblPos')?.attrs.val;
  const isAtEnd = labels === 'high' || (labels !== 'low' && child(axis, 'crosses')?.attrs.val === 'max');
  return isAtEnd !== isBackwards(crossed);
}

/** Whether `axis` crosses the values elsewhere than at zero, where bars and areas begin in the app. */
export function crossesElsewhere(axis: XmlNode | undefined): boolean {
  const at = numAttr(child(axis, 'crossesAt')?.attrs.val);
  return child(axis, 'crosses')?.attrs.val === 'max' || (at !== null && at !== 0);
}

const hasLines = (axis: XmlNode, name = 'majorGridlines'): boolean => {
  const lines = child(axis, name);
  return lines !== undefined && !child(child(child(lines, 'spPr'), 'ln'), 'noFill');
};

/** The number that the numbers of `axis` are written as so many of, or null. */
function unitOf(axis: XmlNode): number | null {
  const units = child(axis, 'dispUnits');
  const unit =
    UNIT_NAMES[child(units, 'builtInUnit')?.attrs.val ?? ''] ??
    numAttr(child(units, 'custUnit')?.attrs.val) ??
    (units && !child(units, 'custUnit') ? UNIT_NAMES.thousands : null);
  return unit !== null && unit > 1 ? unit : null;
}

/** The value axis `axis`, the second one or not. */
export function readValueAxis(
  axis: XmlNode | undefined,
  isSecond: boolean,
  hasShares: boolean,
  { language, isLater }: ReadingChart,
): ChartAxis {
  if (!axis) {
    return {};
  }
  const scaling = child(axis, 'scaling');
  const at = (name: string, from = scaling): number | null => numAttr(child(from, name)?.attrs.val);
  const [min, max, step] = [at('min'), at('max'), at('majorUnit', axis)];
  const isRange = min === null || max === null || min < max;
  const format = formatOf(axis, language);
  const [log, unit] = [at('logBase'), unitOf(axis)];
  const isLog = log !== null && log >= 2 && log <= MAX_LOG_BASE;
  return {
    ...(min !== null && isRange ? { min } : {}),
    ...(max !== null && isRange ? { max } : {}),
    ...(step !== null && step > 0 ? { step } : {}),
    ...(format === undefined || (hasShares && isSame(format, WHOLE_SHARES)) ? {} : { format }),
    ...(isHidden(axis, isLater) ? { hidden: true } : {}),
    ...(isBackwards(axis) ? { reverse: true } : {}),
    // The app has no lines for the second axis.
    ...(isSecond || hasLines(axis) ? {} : { noLines: true }),
    ...(!isSecond && hasLines(axis, 'minorGridlines') ? { minorLines: true } : {}),
    ...(isLog ? { log } : {}),
    ...(unit === null ? {} : { unit }),
  };
}

// ----- Labels -----

/** What labels say; nothing when there are none. */
export function partsOf(labels: XmlNode | undefined, isRoundChart: boolean): LabelPart[] {
  return isOn(labels, 'delete')
    ? []
    : LABEL_PARTS.filter((part) => isOn(labels, LABEL_FLAGS[part]) && (part !== 'percent' || isRoundChart));
}

/** The labels of the series `all`, each with its plot. */
export function readLabels(
  all: ReadonlyArray<{ node: XmlNode; plot: XmlNode; kind: ChartType; isStacked: boolean }>,
  type: ChartType,
  language: DisplayLanguageId,
): Pick<ChartSpec, 'dataLabels' | 'labels'> {
  const read = all.map(({ node, plot, kind, isStacked }) => {
    const ofSeries = child(node, 'dLbls') ?? child(plot, 'dLbls');
    const own = partsOf(ofSeries, isRound(type));
    // Labels of single values only say what those of the chart would.
    const single = childrenOf(ofSeries, 'dLbl').find((label) => partsOf(label, isRound(type)).length > 0);
    const labels = own.length > 0 ? ofSeries : (single ?? ofSeries);
    const parts = partsOf(labels, isRound(type));
    const [usual] = labelPlaces(kind, isStacked);
    const code = child(labels, 'dLblPos')?.attrs.val;
    const said = LABEL_PLACES.find((own) => PLACES[own] === code);
    const at = usual && (said ?? impliedPlace(kind, isStacked));
    const place = at === usual ? undefined : at;
    const known = formatOf(labels, language);
    // Linked to the cells, shares are written without decimals.
    return {
      isShown: own.length > 0,
      parts,
      place,
      places: labelPlaces(kind, isStacked),
      at,
      format: isShareOnly(parts) ? shareFormat(parts, known ?? null) : known,
    };
  });
  const numbers = (test: (own: (typeof read)[number]) => boolean): number[] =>
    read.flatMap((own, i) => (test(own) ? [i] : []));
  const shown = numbers(({ isShown }) => isShown);
  const series = shown.length > 0 ? shown : numbers(({ parts }) => parts.length > 0);
  const first = read[series[0]];
  if (!first) {
    return {};
  }
  /** Where labels are that are to be at `place`: at the usual one where a type has no such place. */
  const placeWith = (
    { places }: (typeof read)[number],
    place: LabelPlace | undefined,
  ): LabelPlace | undefined => places.find((own) => own === place) ?? places[0];
  const othersAt = (place: LabelPlace | undefined): number =>
    series.filter((i) => read[i].at !== placeWith(read[i], place)).length;
  const place = [undefined, ...series.map((i) => read[i].place)].reduce((best, own) =>
    othersAt(own) < othersAt(best) ? own : best,
  );
  const usual: LabelPart[] = [isRound(type) ? 'percent' : 'value'];
  const lookOf = ({ parts, format }: (typeof read)[number], place: LabelPlace | undefined): LabelLook => ({
    ...(isSame(parts, usual) ? {} : { parts }),
    ...(format === undefined ? {} : { format }),
    ...(place === undefined ? {} : { place }),
  });
  const look = lookOf(first, place);
  // Those of a series that are not like the others.
  const own = read.map((labels, i) =>
    series.includes(i) &&
    (labels.at !== placeWith(labels, place) || !isSame(lookOf(labels, undefined), lookOf(first, undefined)))
      ? lookOf(labels, labels.place)
      : null,
  );
  while (own.length > 0 && own[own.length - 1] === null) own.pop();
  const labels: ChartLabels = {
    ...(shown.length > 0 && shown.length < all.length ? { series } : {}),
    ...look,
    ...(own.length > 0 ? { own } : {}),
  };
  return {
    ...(shown.length > 0 ? { dataLabels: true } : {}),
    ...(Object.keys(labels).length > 0 ? { labels } : {}),
  };
}
