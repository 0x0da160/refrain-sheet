// SPDX-License-Identifier: MIT
/**
 * Add Columns from Another CSV…: which column of each file holds the keys and
 * which columns to add, with a live count of the rows that find their values
 * and the first ones that do not. The command layer reads the other file,
 * counts and adds (`src/app/commands/csv/add-columns.ts`). File names,
 * headings and keys are user data, shown as text, never as HTML.
 */
import { Undo2 } from 'lucide';
import { t } from '../../../app/i18n';
import type { AddColumnsDialogInput } from '../../../app/ports/ui-port';
import type { KeyInRow, LookupOptions, LookupOutline } from '../../../core/csv/column-lookup';
import { callout } from '../../callout';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { checkBox, formCheck, formField, formGrid, formSection } from '../form-layout';
import { dialogButton, helpDetails, openDialog } from '../shared';
import { columnChecks, columnSelect } from './column-choice';
import { countNote, liveCount } from './live-count';

const number = (n: number): string => n.toLocaleString('en-US');

/** A key longer than this shows its start and an ellipsis. */
const KEY_CHARS = 40;

/** Rows with their keys, as a list. */
function keyList(label: string, rows: readonly KeyInRow[]): HTMLElement {
  return el(
    'ul',
    { attrs: { 'aria-label': label } },
    rows.map(({ row, key }) => {
      const chars = Array.from(key);
      const shown = chars.length > KEY_CHARS ? `${chars.slice(0, KEY_CHARS).join('')}…` : key;
      return el('li', { text: t('addColumns.keyInRow', { row: number(row + 1), key: shown }) });
    }),
  );
}

/** What adding the columns would do, in words, with the first rows that need a look. */
function outlineView(
  outline: LookupOutline,
  { columns }: LookupOptions,
  name: string,
): { status: string; details: HTMLElement[]; apply: string | null } {
  const { rows, matched, withoutKey, repeated } = outline;
  const details: HTMLElement[] = [];
  const unmatched = rows - matched - withoutKey;
  if (matched > 0 && unmatched > 0) {
    const text = t('addColumns.unmatched', { n: number(unmatched), name });
    details.push(countNote(text), keyList(text, outline.unmatched));
  }
  if (withoutKey > 0) details.push(countNote(t('addColumns.withoutKey', { n: number(withoutKey) })));
  if (repeated > 0) {
    const text = t('addColumns.repeated', { n: number(repeated), name });
    details.push(countNote(text), keyList(text, outline.repeats));
  }
  if (outline.undecodable > 0)
    details.push(countNote(t('addColumns.undecodable', { n: number(outline.undecodable) })));
  return {
    status:
      matched > 0
        ? t('addColumns.summary', { n: number(matched), rows: number(rows) })
        : t('addColumns.none', { name }),
    details,
    apply: matched > 0 ? t('addColumns.apply', { n: columns.length }) : null,
  };
}

/** Add Columns from Another CSV…. Resolves with the options, or null when it is closed. */
export function chooseAddColumns(input: AddColumnsDialogInput): Promise<LookupOptions | null> {
  const { name } = input;
  return openDialog<LookupOptions | null>(
    t('addColumns.title'),
    null,
    (body, buttons, close) => {
      const key = columnSelect('add-columns-key', input.columns, input.key);
      const otherKey = columnSelect('add-columns-other-key', input.otherColumns, input.otherKey);
      const headerRow = checkBox('add-columns-header-row');
      headerRow.checked = true;
      const added = columnChecks(
        t('addColumns.columns'),
        input.otherColumns,
        (col) => col !== input.otherKey,
        () => count.refresh(),
      );
      const count = liveCount<LookupOptions, LookupOutline>({
        idleLabel: t('addColumns.applyIdle'),
        options: () => {
          const columns = added.checked();
          return columns.length === 0
            ? t('addColumns.noColumns')
            : { key: key.column(), otherKey: otherKey.column(), columns, headerRow: headerRow.checked };
        },
        preview: input.preview,
        view: (outline, options) => outlineView(outline, options, name),
        onApply: close,
      });

      body.append(
        el('p', { text: t('addColumns.intro', { name }) }),
        formGrid([
          formField(t('addColumns.key'), key.select),
          formField(t('addColumns.otherKey', { name }), otherKey.select),
        ]),
        formCheck(headerRow, t('addColumns.headerRow')),
        formSection(t('addColumns.columns'), added.nodes),
        ...count.nodes,
        callout('tip', tFormatted('splitColumn.undoNote'), Undo2),
        helpDetails(tFormatted('addColumns.help')),
      );

      // The keys are in the table already: the column that holds them is left out, and the one that did is back.
      let last = input.otherKey;
      otherKey.select.addEventListener('change', () => {
        const next = otherKey.column();
        added.boxes[last].checked = true;
        added.boxes[next].checked = false;
        last = next;
        count.refresh();
      });
      key.select.addEventListener('change', () => count.refresh());
      headerRow.addEventListener('change', () => {
        for (const choice of [key, otherKey, added]) choice.relabel(headerRow.checked);
        count.refresh();
      });
      key.select.setAttribute('data-autofocus', 'true');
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
