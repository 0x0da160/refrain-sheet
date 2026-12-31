// SPDX-License-Identifier: MIT
/**
 * Choosing columns of a table in a dialog: one of them in a select, or any
 * number of them with a checkbox each. The columns are named by their letter
 * and, while the first row is taken for the headings, by what is in it.
 * Headings are shown as text, never as HTML.
 */
import { t } from '../../../app/i18n';
import type { TableColumn } from '../../../app/ports/ui-port';
import { columnName } from '../../column-name';
import { textButton } from '../../components/button';
import { el } from '../../dom';
import { choiceOf } from '../form-layout';

/** The names of `columns`, with their headings when `hasHeadings`. */
const namesOf = (columns: readonly TableColumn[], hasHeadings: boolean): string[] =>
  columns.map((column) => (hasHeadings ? columnName(column) : column.letter));

export interface ColumnSelect {
  select: HTMLSelectElement;
  /** The column that is selected, from 0. */
  column(): number;
  /** Name the columns by their headings, or by their letters alone. */
  relabel(hasHeadings: boolean): void;
}

/** A select of `columns`, `column` chosen at first. */
export function columnSelect(id: string, columns: readonly TableColumn[], column: number): ColumnSelect {
  const names = namesOf(columns, true);
  const values = columns.map((_, col) => String(col));
  const select = choiceOf(id, values, (value) => names[Number(value)]);
  select.value = String(column);
  return {
    select,
    column: () => Number(select.value),
    relabel: (hasHeadings) =>
      namesOf(columns, hasHeadings).forEach((name, col) => {
        select.options[col].text = name;
      }),
  };
}

export interface ColumnChecks {
  nodes: HTMLElement[];
  boxes: HTMLInputElement[];
  /** The columns that are checked, from 0. */
  checked(): number[];
  relabel(hasHeadings: boolean): void;
}

/**
 * One checkbox for each of `columns`, checked where `isChecked` says, with
 * buttons to check all or none. `onChange` is told of what the user changes.
 */
export function columnChecks(
  label: string,
  columns: readonly TableColumn[],
  isChecked: (col: number) => boolean,
  onChange: () => void,
): ColumnChecks {
  const boxes = columns.map((_, col) => {
    const box = el('input', { attrs: { type: 'checkbox' } });
    box.checked = isChecked(col);
    box.addEventListener('change', onChange);
    return box;
  });
  const labels = columns.map(() => el('span', { className: 'check-row-text' }));
  const relabel = (hasHeadings: boolean): void =>
    namesOf(columns, hasHeadings).forEach((name, col) => {
      labels[col].textContent = name;
    });
  relabel(true);
  const list = el(
    'div',
    { className: 'check-list', attrs: { role: 'group', 'aria-label': label } },
    boxes.map((box, col) => el('label', { className: 'check-row' }, [box, labels[col]])),
  );
  const setAll = (key: string, checked: boolean): HTMLButtonElement =>
    textButton({
      label: t(key),
      small: true,
      onClick: () => {
        for (const box of boxes) box.checked = checked;
        onChange();
      },
    });
  const buttons = [setAll('removeDuplicates.selectAll', true), setAll('removeDuplicates.selectNone', false)];
  return {
    nodes: [el('div', { className: 'form-inline' }, buttons), list],
    boxes,
    checked: () => boxes.flatMap((box, col) => (box.checked ? [col] : [])),
    relabel,
  };
}
