// SPDX-License-Identifier: MIT
/** The labels at the values of a chart, of all series or of one that has its own, in the objects panel (`index.ts`). */
import { t } from '../../../app/i18n';
import {
  type ChartLabels,
  LABEL_PARTS,
  type LabelLook,
  type LabelPart,
  labelPlaces,
  WHOLE_SHARES,
} from '../../../core/workbook/chart/axes';
import { LABEL_PLACES, type LabelPlace } from '../../../core/workbook/chart/looks';
import {
  type ChartType,
  hasPlaces,
  isRound,
  labelLookOf,
  labelPartsIn,
  labelPartsOf,
  labelPlaceOf,
  MAX_CHART_SERIES,
  seriesType,
  stackOf,
} from '../../../core/workbook/sheet/charts';
import { formField, formSection } from '../../dialogs/form-layout';
import { el } from '../../dom';
import {
  applyIn,
  type ChartPanelContext,
  checkField,
  formatField,
  redrawn,
  select,
  seriesNames,
  someOf,
  tidied,
  withOne,
  withSetting,
} from './fields';

/** The series whose labels are set here, null for all of them; the panel is drawn again after each change. */
const chosen: { series: number | null } = { series: null };

/** What a part of a label is called: a point has two numbers. */
const partLabel = (type: ChartType, part: LabelPart): string =>
  hasPlaces(type) && part !== 'series'
    ? `labelParts.${part === 'category' ? 'x' : 'y'}`
    : `labelParts.${part}`;

const lookIn = ({ parts, format, place }: LabelLook): LabelLook => tidied({ parts, format, place }) ?? {};

/** Apply `change` to the labels of the series `one`, or to those of all when that is null. */
function applyLook(ctx: ChartPanelContext, one: number | null, change: LabelLook): void {
  const { labels = {} } = ctx.spec;
  if (one === null) {
    // What is set for all is not set for one any more.
    applyIn(ctx, 'labels', { ...change, own: undefined });
    return;
  }
  const next = lookIn({ ...lookIn(labelLookOf(ctx.spec, one)), ...change });
  const isAsAll = JSON.stringify(next) === JSON.stringify(lookIn(labels));
  applyIn(ctx, 'labels', { own: withOne(labels.own, one, isAsAll ? null : next) });
}

/** Whether the chart has labels at its values, at which, and what they say. */
export function labelsSection(ctx: ChartPanelContext): HTMLElement {
  const { spec, disabled } = ctx;
  const isShown = checkField(
    'dataLabels',
    t('panel.objects.chart.dataLabels'),
    spec.dataLabels === true,
    disabled,
    (isOn) => ctx.apply(withSetting(spec, 'dataLabels', isOn ? true : undefined)),
  );
  const all = el('div', { className: 'form-section' });
  if (spec.dataLabels) redrawn(all, (redraw) => fields(ctx, redraw));
  return formSection(t('panel.objects.chart.labels'), [isShown, ...(spec.dataLabels ? [all] : [])]);
}

function fields(ctx: ChartPanelContext, redraw: () => void): HTMLElement[] {
  const { spec, disabled } = ctx;
  const names = seriesNames(ctx).slice(0, spec.type === 'pie' ? 1 : MAX_CHART_SERIES);
  const shown = names.flatMap((_, i) => (labelPartsOf(spec, i).length > 0 ? [i] : []));
  const one =
    shown.length > 1 && chosen.series !== null && shown.includes(chosen.series) ? chosen.series : null;
  const out: HTMLElement[] = [];
  if (names.length > 1) {
    const series = names.map((name, i): [number, string] => [i, name]);
    out.push(
      someOf('labels:series', t('panel.objects.chart.labelSeries'), series, shown, disabled, (now) =>
        applyIn(ctx, 'labels', { series: now.length === names.length ? undefined : now }),
      ),
    );
  }
  if (shown.length > 1) {
    const which = select(
      'chart:labels:for',
      [
        ['', t('panel.objects.chart.labelsFor.all')],
        ...shown.map((i): [string, string] => [String(i), names[i]]),
      ],
      one === null ? '' : String(one),
      false,
      (value) => {
        chosen.series = value === '' ? null : Number(value);
        redraw();
      },
    );
    out.push(formField(t('panel.objects.chart.labelsFor'), which));
  }
  return [...out, ...lookFields(ctx, one, one === null ? shown : [one])];
}

/** What the labels of the series `one`, or of all, say, where they are, and how their numbers are written. */
function lookFields(ctx: ChartPanelContext, one: number | null, shown: readonly number[]): HTMLElement[] {
  const { spec, data, disabled } = ctx;
  const all = { ...spec, labels: { ...spec.labels, own: undefined } };
  const [own, at] = one === null ? [all, 0] : [spec, one];
  const parts = labelPartsIn(own, at);
  const usual = labelPartsIn({ type: spec.type }, 0);
  const known = LABEL_PARTS.filter((part) => part !== 'percent' || isRound(spec.type));
  const isShare = parts.includes('percent') && !parts.includes('value');
  const sample = data?.series[shown[0] ?? 0]?.values.find((value) => value !== null) ?? 1000;
  return [
    someOf(
      'labels:parts',
      t('panel.objects.chart.labelParts'),
      known.map((part): [LabelPart, string] => [
        part,
        t(`panel.objects.chart.${partLabel(spec.type, part)}`),
      ]),
      parts,
      disabled,
      (now) => applyLook(ctx, one, { parts: now.join() === usual.join() ? undefined : now }),
    ),
    ...placeField({ ...ctx, spec: own }, shown, (place) => applyLook(ctx, one, { place })),
    ...(isShare || parts.includes('value')
      ? [
          formatField(
            ctx,
            'labels:format',
            formatShown(labelLookOf(own, at), isShare),
            isShare ? 0.125 : sample,
            (format) => applyLook(ctx, one, { format }),
          ),
        ]
      : []),
  ];
}

/** Where the labels of the series `shown` are, when there is more than one place for them. */
function placeField(
  { spec, disabled }: ChartPanelContext,
  shown: readonly number[],
  apply: (place: LabelPlace | undefined) => void,
): HTMLElement[] {
  const all = shown.map((i) => {
    const type = seriesType(spec, i);
    return labelPlaces(type, stackOf(spec, type) !== undefined);
  });
  const places = LABEL_PLACES.filter((place) => all.some((own) => own.includes(place)));
  if (places.length < 2) {
    return [];
  }
  const usual = all.every(([first]) => first === all[0][0]) ? all[0][0] : undefined;
  const now = usual === undefined ? (spec.labels?.place ?? '') : (labelPlaceOf(spec, shown[0]) ?? '');
  const choice = select(
    'chart:labels:place',
    [
      // Bars and lines have their own usual places.
      ...(usual === undefined ? [['', t('panel.objects.chart.auto')] as [string, string]] : []),
      ...places.map((place): [string, string] => [place, t(`panel.objects.chart.labelPlace.${place}`)]),
    ],
    now,
    disabled,
    (value) => apply(value === '' || value === usual ? undefined : (value as LabelPlace)),
  );
  return [formField(t('panel.objects.chart.labelPlace'), choice)];
}

/** The format of labels as the field for it shows it: shares have one of their own, never that of the cells. */
const formatShown = ({ format }: LabelLook, isShare: boolean): ChartLabels['format'] =>
  isShare && format === undefined ? { ...WHOLE_SHARES, decimals: 1 } : format;
