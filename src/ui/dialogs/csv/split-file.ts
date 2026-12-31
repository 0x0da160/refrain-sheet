// SPDX-License-Identifier: MIT
/**
 * Split CSV File…: by how many rows, or by the values of which column, with
 * the names of the files as they would become. The command layer splits and
 * writes them (`src/app/commands/csv/split-file.ts`). Names come from the
 * user's data and are shown as text, never as HTML.
 */
import { t } from '../../../app/i18n';
import type { FileSplitDialogInput, FileSplitOutline } from '../../../app/ports/ui-port';
import { MAX_FILE_PARTS, type FileSplit } from '../../../core/csv/split-file';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { checkBox, choiceOf, formCheck, formField, formGrid } from '../form-layout';
import { dialogButton, helpDetails, openDialog, submitOnEnter } from '../shared';
import { columnSelect } from './column-choice';
import { countNote, liveCount } from './live-count';
import { scrollTable } from './scroll-table';

const number = (n: number): string => n.toLocaleString('en-US');

const WAYS = ['rows', 'column'] as const;

/** How many rows a file has at first: a round number that gives a few files. */
function likelyRows(rows: number): number {
  return rows > 2 ? 10 ** Math.floor(Math.log10(rows - 1)) : 1;
}

/** What a split would give, in words, with the first files. */
function outlineView(
  { count, files }: FileSplitOutline,
  toFolder: boolean,
): { status: string; details: HTMLElement[]; apply: string | null } {
  if (count === null) {
    return { status: t('splitFile.tooMany', { max: number(MAX_FILE_PARTS) }), details: [], apply: null };
  }
  if (count < 2) {
    return { status: t('splitFile.one'), details: [], apply: null };
  }
  const details = [
    scrollTable(
      t('splitFile.files'),
      [t('splitFile.file'), t('splitFile.rowsIn')],
      files.map(({ name, rows }) => [name, number(rows)]),
    ),
  ];
  if (count > files.length) {
    details.push(countNote(t('splitFile.more', { n: number(count - files.length) })));
  }
  return {
    status: t('splitFile.summary', { n: number(count) }),
    details,
    apply: t(toFolder ? 'splitFile.apply' : 'splitFile.applyZip', { n: number(count) }),
  };
}

/** Split CSV File…. Resolves with how to split it, or null when it is closed. */
export function chooseFileSplit(input: FileSplitDialogInput): Promise<FileSplit | null> {
  return openDialog<FileSplit | null>(
    t('splitFile.title'),
    null,
    (body, buttons, close) => {
      const way = choiceOf('split-file-by', WAYS, (value) => t(`splitFile.by.${value}`));
      const rows = el('input', {
        attrs: {
          type: 'number',
          id: 'split-file-rows',
          min: '1',
          step: '1',
          value: String(likelyRows(input.rows)),
          inputmode: 'numeric',
        },
      });
      const column = columnSelect('split-file-column', input.columns, input.column);
      const rowsField = formField(t('splitFile.rows'), rows);
      const columnField = formField(t('splitFile.column'), column.select);
      const headerRow = checkBox('split-file-header-row');
      headerRow.checked = true;
      const showWay = (): void => {
        rowsField.hidden = way.value !== 'rows';
        columnField.hidden = way.value !== 'column';
      };
      showWay();

      const count = liveCount<FileSplit, FileSplitOutline>({
        idleLabel: t('splitFile.applyIdle'),
        options: () => {
          const shared = { headerRow: headerRow.checked };
          if (way.value === 'column') {
            return { ...shared, by: 'column', column: column.column() };
          }
          const size = Number(rows.value);
          return Number.isInteger(size) && size > 0
            ? { ...shared, by: 'rows', rows: size }
            : t('splitFile.badRows');
        },
        preview: input.preview,
        view: (outline) => outlineView(outline, input.toFolder),
        onApply: close,
      });

      body.append(
        el('p', { text: t('splitFile.intro') }),
        formGrid([formField(t('splitFile.by'), way), rowsField, columnField]),
        formCheck(headerRow, t('splitFile.headerRow')),
        ...count.nodes,
        el('p', {
          className: 'dialog-note',
          text: t(input.toFolder ? 'splitFile.toFolder' : 'splitFile.toZip'),
        }),
        helpDetails(tFormatted('splitFile.help')),
      );

      way.addEventListener('change', () => {
        showWay();
        count.refresh();
      });
      column.select.addEventListener('change', () => count.refresh());
      rows.addEventListener('input', () => count.refresh(true));
      submitOnEnter(rows, count.commit);
      headerRow.addEventListener('change', () => {
        column.relabel(headerRow.checked);
        count.refresh();
      });
      way.setAttribute('data-autofocus', 'true');
      buttons.append(
        dialogButton(t('removeDuplicates.cancel'), false, false, () => {
          count.stop();
          close(null);
        }),
        count.apply,
      );
      count.refresh();
    },
    'lg',
  );
}
