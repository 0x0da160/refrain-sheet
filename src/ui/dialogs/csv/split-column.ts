// SPDX-License-Identifier: MIT
/**
 * Split Column…: which column of a CSV file to divide, at what, and into how
 * many columns at most, with the first values as they would become. The
 * command layer counts and splits (`src/app/commands/csv/split-column.ts`).
 * Values are user data, shown as text, never as HTML.
 */
import { Undo2 } from 'lucide';
import { t } from '../../../app/i18n';
import type { SplitColumnDialogInput } from '../../../app/ports/ui-port';
import {
  LINE_BREAK,
  MAX_SPLIT_COLUMNS,
  SEPARATORS,
  type SplitOptions,
  type SplitOutline,
} from '../../../core/csv/split-column';
import { callout } from '../../callout';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { checkBox, choiceOf, formCheck, formField, formGrid, textInput } from '../form-layout';
import { dialogButton, helpDetails, openDialog, submitOnEnter } from '../shared';
import { valueCell } from './changes';
import { columnSelect } from './column-choice';
import { countNote, liveCount } from './live-count';
import { scrollTable } from './scroll-table';

const number = (n: number): string => n.toLocaleString('en-US');

/** The choice that takes the separator from the text field. */
const OTHER = 'other';

/** The names of the separators in the catalogs. */
const SEPARATOR_KEYS: Readonly<Record<string, string>> = {
  ',': 'comma',
  ';': 'semicolon',
  [LINE_BREAK]: 'lineBreak',
  '\t': 'tab',
  '|': 'bar',
  '、': 'ideographicComma',
  '/': 'slash',
  ':': 'colon',
  '-': 'hyphen',
  '\u3000': 'fullWidthSpace',
  ' ': 'space',
};

/** The first values that divide, and what they become. */
const sampleTable = ({ samples, columns }: SplitOutline): HTMLElement =>
  scrollTable(
    t('splitColumn.sample', { n: samples.length }),
    [
      t('dialog.validation.row'),
      t('splitColumn.value'),
      ...Array.from({ length: columns }, (_, n) => t('splitColumn.part', { n: n + 1 })),
    ],
    samples.map(({ row, value, parts }) => [
      String(row + 1),
      valueCell(value),
      ...Array.from({ length: columns }, (_, n) => (n < parts.length ? valueCell(parts[n]) : '')),
    ]),
  );

/** What a split would do, in words, with the first values that divide. */
function outlineView(
  outline: SplitOutline,
  { most }: SplitOptions,
  hiddenRows: number,
): { status: string; details: HTMLElement[]; apply: string | null } {
  const details: HTMLElement[] = [];
  const splits = outline.rows > 0;
  if (splits) {
    details.push(sampleTable(outline));
    if (outline.columns === most) details.push(countNote(t('splitColumn.atMost', { n: most })));
  }
  if (hiddenRows > 0) details.push(countNote(t('splitColumn.hiddenRows', { n: number(hiddenRows) })));
  if (outline.undecodable > 0)
    details.push(countNote(t('splitColumn.undecodable', { n: number(outline.undecodable) })));
  return {
    status: splits
      ? t('splitColumn.summary', { n: number(outline.rows), columns: outline.columns })
      : t('splitColumn.none'),
    details,
    apply: splits ? t('splitColumn.apply', { n: outline.columns }) : null,
  };
}

/** Split Column…. Resolves with the options, or null when it is closed. */
export function chooseSplitColumn(input: SplitColumnDialogInput): Promise<SplitOptions | null> {
  return openDialog<SplitOptions | null>(
    t('splitColumn.title'),
    null,
    (body, buttons, close) => {
      const columns = columnSelect('split-column', input.columns, input.column);
      const separator = choiceOf('split-separator', [...SEPARATORS, OTHER], (value) =>
        t(`splitColumn.separator.${SEPARATOR_KEYS[value] ?? OTHER}`),
      );
      separator.value = input.likelySeparator(input.column);
      const other = textInput('split-separator-other', { spellcheck: 'false', autocomplete: 'off' });
      const otherField = formField(t('splitColumn.otherText'), other);
      otherField.hidden = true;
      const mergeRuns = checkBox('split-merge-runs');
      const most = el('input', {
        attrs: {
          type: 'number',
          id: 'split-most',
          min: '2',
          max: String(MAX_SPLIT_COLUMNS),
          step: '1',
          value: String(MAX_SPLIT_COLUMNS),
          inputmode: 'numeric',
        },
      });
      const headerRow = checkBox('split-header-row');
      headerRow.checked = true;

      const options = (): SplitOptions | string => {
        const text = separator.value === OTHER ? other.value : separator.value;
        const limit = Number(most.value);
        if (text === '') {
          return t('splitColumn.noSeparator');
        }
        if (!Number.isInteger(limit) || limit < 2 || limit > MAX_SPLIT_COLUMNS) {
          return t('splitColumn.badMost', { max: MAX_SPLIT_COLUMNS });
        }
        return {
          column: columns.column(),
          separator: text,
          mergeRuns: mergeRuns.checked,
          most: limit,
          headerRow: headerRow.checked,
        };
      };
      const count = liveCount<SplitOptions, SplitOutline>({
        idleLabel: t('splitColumn.applyIdle'),
        options,
        preview: input.preview,
        view: (outline, chosen) => outlineView(outline, chosen, input.hiddenRows),
        onApply: close,
      });

      body.append(
        el('p', { text: t('splitColumn.intro') }),
        formGrid([
          formField(t('splitColumn.column'), columns.select),
          formField(t('splitColumn.separator'), separator),
          otherField,
          formField(t('splitColumn.most'), most, t('splitColumn.mostHint')),
        ]),
        formCheck(mergeRuns, t('splitColumn.mergeRuns')),
        formCheck(headerRow, t('splitColumn.headerRow')),
        ...count.nodes,
        callout('tip', tFormatted('splitColumn.undoNote'), Undo2),
        helpDetails(tFormatted('splitColumn.help')),
      );

      columns.select.addEventListener('change', () => {
        if (separator.value !== OTHER) {
          separator.value = input.likelySeparator(columns.column());
        }
        count.refresh();
      });
      separator.addEventListener('change', () => {
        otherField.hidden = separator.value !== OTHER;
        if (!otherField.hidden) other.focus();
        count.refresh();
      });
      headerRow.addEventListener('change', () => {
        columns.relabel(headerRow.checked);
        count.refresh();
      });
      mergeRuns.addEventListener('change', () => count.refresh());
      for (const field of [other, most]) {
        field.addEventListener('input', () => count.refresh(true));
        submitOnEnter(field, count.commit);
      }
      columns.select.setAttribute('data-autofocus', 'true');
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
