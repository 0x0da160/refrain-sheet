// SPDX-License-Identifier: MIT
/**
 * The figures the status bar shows for a selected range (design system
 * D-55): one of them on the bar's figure button, and all of them in the
 * popover it opens on a right-click or a long press.
 */
import { t } from '../../app/i18n';
import type { StatusAggregate } from '../../app/prefs/status-bar';
import type { SelectionStats } from '../../core/stats';

function formatStat(n: number): string {
  if (Number.isInteger(n)) {
    return n.toLocaleString('en-US');
  }
  return Number(n.toFixed(10)).toLocaleString('en-US', { maximumFractionDigits: 10 });
}

/** Decimal places a value shows once floating-point noise is stripped, as {@link formatStat} shows it. */
function fractionDigits(n: number): number {
  const fixed = Math.abs(n).toFixed(10);
  const dot = fixed.indexOf('.');
  return dot < 0 ? 0 : fixed.slice(dot + 1).replace(/0+$/, '').length;
}

/**
 * The average, rounded to two decimal places more than the selected values
 * show (at most 10): whole numbers average to `1,241.61`, not
 * `1,241.6111111111`. The values' places are read from the minimum, the
 * maximum and the sum, which together carry the most precise value in all but
 * contrived cases. The sum, minimum and maximum are shown as they are.
 */
function formatAverage(average: number, min: number, max: number, sum: number): string {
  const places = Math.min(10, Math.max(fractionDigits(min), fractionDigits(max), fractionDigits(sum)) + 2);
  return Number(average.toFixed(places)).toLocaleString('en-US', { maximumFractionDigits: places });
}

/**
 * The figures a click steps through for this range: all five when it holds
 * a number, else only the count of cells that are not blank.
 */
export function aggregatesFor(stats: SelectionStats): readonly StatusAggregate[] {
  return stats.numeric > 0 && stats.average !== null ? ['sum', 'average', 'count', 'min', 'max'] : ['count'];
}

/** One figure as the bar shows it, such as "Sum 22,349". */
export function aggregateText(stats: SelectionStats, kind: StatusAggregate): string {
  switch (kind) {
    case 'sum':
      return t('status.sel.sum', { v: formatStat(stats.sum) });
    case 'average':
      return stats.average === null || stats.min === null || stats.max === null
        ? t('status.sel.nonEmpty', { n: stats.nonEmpty })
        : t('status.sel.avg', { v: formatAverage(stats.average, stats.min, stats.max, stats.sum) });
    case 'min':
      return stats.min === null
        ? t('status.sel.nonEmpty', { n: stats.nonEmpty })
        : t('status.sel.min', { v: formatStat(stats.min) });
    case 'max':
      return stats.max === null
        ? t('status.sel.nonEmpty', { n: stats.nonEmpty })
        : t('status.sel.max', { v: formatStat(stats.max) });
    case 'count':
      return t('status.sel.nonEmpty', { n: stats.nonEmpty });
  }
}

/** Every figure for the range, by name: the cells, those not blank, the numbers, and their sum, average, minimum and maximum. */
export function allFigures(stats: SelectionStats): Array<readonly [string, string]> {
  const { sum, average, min, max } = stats;
  const rows: Array<readonly [string, string]> = [
    [t('status.figure.count'), formatStat(stats.count)],
    [t('status.figure.nonEmpty'), formatStat(stats.nonEmpty)],
    [t('status.figure.numeric'), formatStat(stats.numeric)],
  ];
  if (stats.numeric > 0) {
    rows.push([t('status.figure.sum'), formatStat(sum)]);
  }
  if (stats.numeric > 0 && average !== null && min !== null && max !== null) {
    rows.push(
      [t('status.figure.average'), formatAverage(average, min, max, sum)],
      [t('status.figure.min'), formatStat(min)],
      [t('status.figure.max'), formatStat(max)],
    );
  }
  return rows;
}
