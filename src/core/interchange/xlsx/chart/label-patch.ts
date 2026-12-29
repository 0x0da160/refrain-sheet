// SPDX-License-Identifier: MIT
/** Changes to the labels of a series in a chart part (`src/core/interchange/xlsx/chart/patch.ts`). */
import { type ChartSpec, labelLookOf, labelPartsOf, pointOf } from '../../../workbook/sheet/charts';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { LABEL_FLAGS, labelFormat } from './numbers';
import { numberIn } from './plots';
import { labelsXml } from './write';
import { mapElements } from '../move/xml';
import type { Fitting } from '../patch/fitting';
import { onChild, pieceOf, putTogether, takeApart } from '../raw-xml';

const LABELS_ORDER = [
  ...['dLbl', 'delete', 'numFmt', 'spPr', 'txPr', 'dLblPos', 'showLegendKey', 'showVal', 'showCatName'],
  ...[
    'showSerName',
    'showPercent',
    'showBubbleSize',
    'separator',
    'showLeaderLines',
    'leaderLines',
    'extLst',
  ],
];

/** A chart that was changed. */
interface Changed {
  before: ChartSpec;
  now: ChartSpec;
  /** How many series it has now. */
  count: number;
  language: DisplayLanguageId;
  fitting: Fitting;
}

/** What is other than before about the labels of a series: what they say or how, and where they are. */
interface OtherLabels {
  isOther: boolean;
  isMoved: boolean;
}

/**
 * The series `xml`, number `i` of the chart, with the labels it has now, or
 * none. Those it has, or else the ones `ofPlot` that count for all series of
 * its plot, stay in their looks. A value that has none of its own any more,
 * or none that says something else where all are `isOther`, has the ones of
 * the series.
 */
export function withLabels(
  xml: string,
  order: readonly string[],
  i: number,
  ofPlot: string | undefined,
  { isOther, isMoved }: OtherLabels,
  chart: Changed,
): string {
  const { before, now, count, language, fitting } = chart;
  const made = labelsXml(now, count, i, language);
  return onChild(xml, order, 'dLbls', (own) => {
    const known = own ?? ofPlot;
    if (made === '') {
      return null;
    }
    if (known === undefined || takeApart(known).children.some(({ name }) => name === 'delete')) {
      return fitting.child(made);
    }
    const labelOf = (spec: ChartSpec, at: number): string | boolean | undefined =>
      pointOf(spec, i, at)?.label;
    const isKept = (label: string): boolean => {
      const at = numberIn(label, 'idx') ?? -1;
      return labelOf(before, at) === labelOf(now, at) && !(isOther && labelOf(now, at) === undefined);
    };
    const { tag, children } = takeApart(known);
    const kept = children.filter(({ name, xml: label }) => name !== 'dLbl' || isKept(label));
    const there = kept.flatMap(({ name, xml: label }) => (name === 'dLbl' ? [numberIn(label, 'idx')] : []));
    const points = takeApart(made).children.filter(
      ({ name, xml: label }) => name === 'dLbl' && !there.includes(numberIn(label, 'idx')),
    );
    const all = [
      ...kept.filter(({ name }) => name === 'dLbl'),
      ...points.map(({ xml: label }) => fitting.child(label)),
    ].sort((a, b) => (numberIn(a.xml, 'idx') ?? 0) - (numberIn(b.xml, 'idx') ?? 0));
    const pointed = putTogether({ tag, children: [...all, ...kept.filter(({ name }) => name !== 'dLbl')] });
    if (!isOther) {
      return { name: 'dLbls', xml: pointed };
    }
    const place = pieceOf(made, 'dLblPos');
    const atPlace = (labels: string): string =>
      onChild(labels, LABELS_ORDER, 'dLblPos', () => (place === null ? null : fitting.child(place)));
    const placed =
      isMoved || labelPartsOf(before, i).length === 0
        ? atPlace(
            mapElements(
              pointed,
              new Map([['dLbl', (label) => (pieceOf(label, 'delete') === null ? atPlace(label) : label)]]),
            ),
          )
        : pointed;
    const flags = Object.values(LABEL_FLAGS).reduce(
      (own, name) => onChild(own, LABELS_ORDER, name, () => fitting.child(pieceOf(made, name)!)),
      placed,
    );
    const format = pieceOf(made, 'numFmt');
    const old = labelPartsOf(before, i);
    // The app does not know the format of labels that were not shown.
    const isWritten =
      old.length === 0 || labelFormat(labelLookOf(before, i), old, language) !== (format ?? '');
    return {
      name: 'dLbls',
      xml: isWritten
        ? onChild(flags, LABELS_ORDER, 'numFmt', () => (format === null ? null : fitting.child(format)))
        : flags,
    };
  });
}
