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
  type LabelPart,
  shareFormat,
  WHOLE_SHARES,
} from '../../../workbook/chart/axes';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { type ChartSpec, type ChartType, isRound } from '../../../workbook/sheet/charts';
import { isSet } from './lines';
import { numberFormatCode, readNumberFormat } from '../number-format';
import { boolAttr, child, childrenOf, numAttr, tag, type XmlNode } from '../xml';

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

/** The format of the numbers in labels that say `parts`, or nothing when they are written as in the cells. */
export function labelFormat(
  { labels }: ChartSpec,
  parts: readonly LabelPart[],
  language: DisplayLanguageId,
): string {
  const format = isShareOnly(parts) ? shareFormat(parts, labels?.format) : labels?.format;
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
  };
}

export const isBackwards = (axis: XmlNode | undefined): boolean =>
  child(child(axis, 'scaling'), 'orientation')?.attrs.val === 'maxMin';

const hasLines = (axis: XmlNode): boolean => {
  const lines = child(axis, 'majorGridlines');
  return lines !== undefined && !child(child(child(lines, 'spPr'), 'ln'), 'noFill');
};

/** The value axis `axis`, the second one or not, and whether it says all the file does. */
export function readValueAxis(
  axis: XmlNode | undefined,
  isSecond: boolean,
  hasShares: boolean,
  { language, isLater }: ReadingChart,
): { own: ChartAxis; exact: boolean } {
  if (!axis) {
    return { own: {}, exact: true };
  }
  const scaling = child(axis, 'scaling');
  const at = (name: string, from = scaling): number | null => numAttr(child(from, name)?.attrs.val);
  const [min, max, step] = [at('min'), at('max'), at('majorUnit', axis)];
  const isRange = min === null || max === null || min < max;
  const format = formatOf(axis, language);
  const own: ChartAxis = {
    ...(min !== null && isRange ? { min } : {}),
    ...(max !== null && isRange ? { max } : {}),
    ...(step !== null && step > 0 ? { step } : {}),
    ...(format === undefined || (hasShares && isSame(format, WHOLE_SHARES)) ? {} : { format }),
    ...(isHidden(axis, isLater) ? { hidden: true } : {}),
    // The app has no lines for the second axis.
    ...(isSecond || hasLines(axis) ? {} : { noLines: true }),
  };
  return { own, exact: !child(scaling, 'logBase') && !child(axis, 'dispUnits') };
}

// ----- Labels -----

/** What labels say; nothing when there are none. */
function partsOf(labels: XmlNode | undefined, isRoundChart: boolean): LabelPart[] {
  return isOn(labels, 'delete')
    ? []
    : LABEL_PARTS.filter((part) => isOn(labels, LABEL_FLAGS[part]) && (part !== 'percent' || isRoundChart));
}

/** The labels of the series `all`, each with its plot, and whether they say all the file does. */
export function readLabels(
  all: ReadonlyArray<{ node: XmlNode; plot: XmlNode }>,
  type: ChartType,
  language: DisplayLanguageId,
): { own: Pick<ChartSpec, 'dataLabels' | 'labels'>; exact: boolean } {
  const read = all.map(({ node, plot }) => {
    const labels = child(node, 'dLbls') ?? child(plot, 'dLbls');
    const parts = partsOf(labels, isRound(type));
    const exact = childrenOf(labels, 'dLbl').every((own) => !isOn(own, 'delete') && !child(own, 'tx'));
    const own = formatOf(labels, language);
    if (!isShareOnly(parts)) {
      return { parts, format: own, exact };
    }
    // Linked to the cells, shares are written without decimals.
    return { parts, format: shareFormat(parts, own ?? null), exact };
  });
  const series = read.flatMap(({ parts }, i) => (parts.length > 0 ? [i] : []));
  const first = read[series[0]];
  if (!first) {
    return { own: {}, exact: true };
  }
  const usual: LabelPart[] = [isRound(type) ? 'percent' : 'value'];
  const labels: ChartLabels = {
    ...(series.length < all.length ? { series } : {}),
    ...(isSame(first.parts, usual) ? {} : { parts: first.parts }),
    ...(first.format === undefined ? {} : { format: first.format }),
  };
  const exact = series.every(
    (i) => read[i].exact && isSame([read[i].parts, read[i].format], [first.parts, first.format]),
  );
  return { own: { dataLabels: true, ...(Object.keys(labels).length > 0 ? { labels } : {}) }, exact };
}
