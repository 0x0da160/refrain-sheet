// SPDX-License-Identifier: MIT
/**
 * Join CSV Files…: the files in the order they are joined in, how many rows
 * each brings, and what keeps one from being joined. The command layer reads
 * and joins them (`src/app/commands/csv/join-files.ts`). File names and
 * headings are user data, shown as text, never as HTML.
 */
import { t } from '../../../app/i18n';
import type { FileJoinDialogInput } from '../../../app/ports/ui-port';
import type { JoinProblem } from '../../../core/csv/join-files';
import { columnLabel } from '../../../core/formula';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { delimiterKey } from '../../status-bar/format';
import { checkBox, formCheck } from '../form-layout';
import { dialogButton, helpDetails, openDialog } from '../shared';
import { countNote } from './live-count';
import { scrollTable } from './scroll-table';

const number = (n: number): string => n.toLocaleString('en-US');

/** Why a file cannot be joined, in words. */
function problemText(problem: JoinProblem): string {
  const key = `joinFiles.problem.${problem.kind}`;
  switch (problem.kind) {
    case 'unsafeEncoding':
      return t(key, { encoding: problem.encoding });
    case 'quotes':
      return t(key, { row: number(problem.row) });
    case 'encoding':
      return t(key, {
        own: t(`encoding.${problem.encoding}`),
        expected: t(`encoding.${problem.expected}`),
      });
    case 'delimiter':
      return t(key, {
        own: t(delimiterKey(problem.delimiter)),
        expected: t(delimiterKey(problem.expected)),
      });
    case 'notes':
      return t(key, { n: number(problem.rows) });
    case 'columns':
      return t(key, { n: number(problem.columns), expected: number(problem.expected) });
    case 'heading':
      return t(key, {
        column: columnLabel(problem.column),
        own: problem.heading,
        expected: problem.expected,
      });
  }
}

/** Join CSV Files…. Resolves with whether the files have headings, or null when it is closed. */
export function confirmFileJoin(input: FileJoinDialogInput): Promise<{ headerRow: boolean } | null> {
  return openDialog<{ headerRow: boolean } | null>(
    t('joinFiles.title'),
    null,
    (body, buttons, close) => {
      const headerRow = checkBox('join-files-header-row');
      headerRow.checked = true;
      const list = el('div');
      const status = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
      const join = dialogButton(t('joinFiles.apply'), true, false, () => {
        close({ headerRow: headerRow.checked });
      });

      const show = (): void => {
        const { files, rows, mixesLineEndings } = input.outline(headerRow.checked);
        const problems = files.filter(({ problem }) => problem !== null).length;
        list.replaceChildren(
          scrollTable(
            t('joinFiles.files'),
            [t('joinFiles.file'), t('joinFiles.rowsIn'), t('joinFiles.check')],
            files.map((file) => [
              file.name,
              number(file.rows),
              file.problem ? problemText(file.problem) : t('joinFiles.fits'),
            ]),
          ),
          ...(mixesLineEndings ? [countNote(t('joinFiles.lineEndings'))] : []),
        );
        status.className = problems > 0 ? 'dialog-error' : '';
        status.textContent =
          problems > 0
            ? t('joinFiles.problems', { n: number(problems) })
            : t('joinFiles.summary', { n: number(files.length), rows: number(rows) });
        join.disabled = problems > 0;
      };

      body.append(
        el('p', { text: t('joinFiles.intro') }),
        formCheck(headerRow, t('joinFiles.headerRow')),
        list,
        status,
        helpDetails(tFormatted('joinFiles.help')),
      );
      headerRow.addEventListener('change', show);
      headerRow.setAttribute('data-autofocus', 'true');
      buttons.append(
        dialogButton(t('removeDuplicates.cancel'), false, false, () => close(null)),
        join,
      );
      show();
    },
    'lg',
  );
}
