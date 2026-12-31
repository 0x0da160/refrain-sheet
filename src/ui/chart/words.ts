// SPDX-License-Identifier: MIT
/** The words in a chart that come from the application. */
import { t } from '../../app/i18n';
import { withNote } from '../../app/list-text';
import type { ChartWords } from './parts';

/** The numbers that have a name when an axis is in so many of them. */
export const UNIT_NAMES: Readonly<Record<number, string>> = {
  1e2: 'hundreds',
  1e3: 'thousands',
  1e4: 'tenThousands',
  1e5: 'hundredThousands',
  1e6: 'millions',
  1e7: 'tenMillions',
  1e8: 'hundredMillions',
  1e9: 'billions',
  1e12: 'trillions',
};

export const CHART_WORDS: ChartWords = {
  series: (n) => t('chart.series', { n }),
  get noData() {
    return t('chart.noData');
  },
  trend: (kind, name) => t(`chart.trend.${kind}`, { name }),
  unit: (n) => t(`chart.unit.${UNIT_NAMES[n] ?? 'other'}`, { n: n.toLocaleString() }),
  note: withNote,
};
