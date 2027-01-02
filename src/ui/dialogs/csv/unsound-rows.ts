// SPDX-License-Identifier: MIT
/**
 * The problems found in the rows of a CSV file, as a table: before it is
 * opened, from the status bar, and when they keep its columns from being
 * changed, where each row can be gone to.
 */
import type { UnsoundRowsInput } from '../../../app/ports/ui-port';
import { t } from '../../../app/i18n';
import type { Diagnostic } from '../../../core/csv/byte-csv-parser';
import { VALIDATION_DISPLAY_LIMIT } from '../../../core/csv/validation';
import { linkButton } from '../../components/button';
import { el } from '../../dom';
import { tFormattedParagraph } from '../../formatted-text';
import { tooltipAttrs } from '../../tooltip';
import { dialogButton, openDialog } from '../shared';

function rowCell(row: number, goTo?: (row: number) => void): HTMLElement {
  if (!goTo) {
    return el('td', { text: String(row) });
  }
  const button = linkButton({ label: String(row), attrs: tooltipAttrs(t('csvChanges.goTo', { cell: row })) });
  button.addEventListener('click', () => goTo(row));
  return el('td', {}, [button]);
}

/** `problems`, the first of them when there are many, with where they are. `goTo` is given the number of a row, from 1. */
export function problemTable(problems: readonly Diagnostic[], goTo?: (row: number) => void): HTMLElement[] {
  const heading = (key: string): HTMLElement => el('th', { text: t(key), attrs: { scope: 'col' } });
  const shown = problems.slice(0, VALIDATION_DISPLAY_LIMIT);
  const table = el('table', { className: 'data-table' }, [
    el('thead', {}, [
      el('tr', {}, [
        heading('dialog.validation.row'),
        heading('dialog.validation.col'),
        heading('dialog.validation.problem'),
        heading('dialog.validation.description'),
      ]),
    ]),
    el(
      'tbody',
      {},
      shown.map(({ row, column, type, expected = 0, actual = 0, reference = 1 }) =>
        el('tr', {}, [
          rowCell(row, goTo),
          el('td', { text: String(column) }),
          el('td', { text: t(`diag.${type}`) }),
          el('td', { text: t(`diagDesc.${type}`, { expected, actual, reference }) }),
        ]),
      ),
    ),
  ]);
  const more = problems.length - shown.length;
  return more > 0
    ? [table, el('p', { className: 'dialog-note', text: t('dialog.validation.truncated', { n: more }) })]
    : [table];
}

/** What is wrong with the structure of a CSV file that is open. Gives the row to go to, counted from 0, or null. */
export function showStructureProblems(name: string, problems: readonly Diagnostic[]): Promise<number | null> {
  return openDialog<number | null>(
    t('structureProblems.title'),
    null,
    (body, buttons, close) => {
      body.append(
        tFormattedParagraph('structureProblems.message', { name }),
        ...problemTable(problems, (row) => close(row - 1)),
      );
      buttons.append(dialogButton(t('dialog.close'), true, true, () => close(null)));
    },
    'lg',
  );
}

/** Why the columns of a CSV file cannot be changed: the rows in which it is not certain where a column begins. */
export function showUnsoundRows({
  problems,
  canConvert,
}: UnsoundRowsInput): Promise<{ row: number } | 'convert' | null> {
  return openDialog<{ row: number } | 'convert' | null>(
    t('unsoundRows.title'),
    null,
    (body, buttons, close) => {
      body.append(
        el('p', { text: t('unsoundRows.message') }),
        el('p', { text: t(canConvert ? 'unsoundRows.nextConvert' : 'unsoundRows.next') }),
        ...problemTable(problems, (row) => close({ row: row - 1 })),
      );
      buttons.append(
        ...(canConvert ? [dialogButton(t('unsoundRows.convert'), false, false, () => close('convert'))] : []),
        dialogButton(t('dialog.close'), true, true, () => close(null)),
      );
    },
    'lg',
  );
}
