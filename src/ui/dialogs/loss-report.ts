// SPDX-License-Identifier: MIT
/**
 * What a conversion between file formats changed or left out, as a table of
 * what, how many, and where the first one is. Shown after the file is open
 * or written, and only when there is something to tell.
 */
import type { LossReport } from '../../app/ui-port';
import { t } from '../../app/i18n';
import { el } from '../dom';
import { formattedParagraph } from '../formatted-text';
import { dialogButton, openDialog } from './shared';

export function showLossReport({ title, message, rows }: LossReport): Promise<void> {
  return openDialog<void>(
    title,
    undefined,
    (body, buttons, close) => {
      body.append(...message.split('\n').map((line) => formattedParagraph(line)));
      const table = el('table', { className: 'diag-table loss-report-table' }, [
        el('caption', { className: 'visually-hidden', text: title }),
        el('thead', {}, [
          el('tr', {}, [
            el('th', { text: t('lossReport.what'), attrs: { scope: 'col' } }),
            el('th', {
              className: 'loss-report-count',
              text: t('lossReport.count'),
              attrs: { scope: 'col' },
            }),
            el('th', { text: t('lossReport.where'), attrs: { scope: 'col' } }),
          ]),
        ]),
        el(
          'tbody',
          {},
          rows.map(({ what, count, where }) =>
            el('tr', {}, [
              el('th', { text: what, attrs: { scope: 'row' } }),
              el('td', { className: 'loss-report-count', text: count.toLocaleString('en-US') }),
              el('td', { className: 'loss-report-where', text: where }),
            ]),
          ),
        ),
      ]);
      body.append(
        el(
          'div',
          {
            className: 'csv-changes-list',
            attrs: { tabindex: '0', role: 'region', 'aria-label': title },
          },
          [table],
        ),
      );
      buttons.append(dialogButton(t('lossReport.close'), true, true, () => close(undefined)));
    },
    'lg',
  );
}
