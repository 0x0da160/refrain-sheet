// SPDX-License-Identifier: MIT
/**
 * The column-filter side panel: text, number, date and rank conditions and
 * their AND/OR combination, whether text ignores case and width, and a
 * searchable checklist of the column's values with how many rows hold each,
 * applied live while the panel stays open.
 */
import type { ApplyHandler, FilterDialogInput, FilterDialogResult } from '../../app/commands';
import { getLocale, t } from '../../app/i18n';
import {
  FILTER_DATE_OPS,
  FILTER_NUMBER_OPS,
  FILTER_RANK_OPS,
  FILTER_TEXT_OPS,
  MAX_FILTER_CONDITIONS,
  MAX_FILTER_DAYS,
  MAX_FILTER_ROWS,
  foldFilterText,
  parseFilterDate,
  parseFilterNumber,
  type ColumnFilter,
  type FilterCondition,
  type FilterDateOp,
  type FilterNumberOp,
  type FilterRankOp,
  type FilterTextOp,
} from '../../core/workbook/filter';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { Filter } from 'lucide';
import { dialogButton, helpDetails } from './shared';
import { formCheck, formSection } from './form-layout';
import { openSidePanel } from './side-panel';

export class FilterDialog {
  /**
   * The accessible column-filter popover, anchored beside the triggering
   * column's header. Presents the filtered range and the header-row
   * assumption (editable only when creating the filter — an active filter's
   * range/header are fixed until all filters are cleared), an AND/OR-combined
   * list of comparison conditions, and a searchable, bounded checkbox list of
   * the column's distinct displayed values with select-all/deselect-all
   * (acting on the currently search-narrowed values, like the individual
   * checkboxes). All content is text-only. Resolves with the chosen action
   * or null (cancel).
   */
  chooseFilter(
    input: FilterDialogInput,
    onApply?: ApplyHandler<FilterDialogResult>,
  ): Promise<FilterDialogResult | null> {
    return openSidePanel<FilterDialogResult | null>(
      { title: t('dialog.filter.title'), icon: Filter, fallback: null, onApply },
      (body, buttons, apply) => {
        const headerCheck = buildIntro(input, body);
        // Reassigned once the Apply button exists; the condition rows call it
        // through this closure so field wiring can stay top-to-bottom.
        let refresh: () => void = () => {};
        const conditions = buildConditions(input, body, () => refresh());
        const values = buildValueList(input, body);
        body.append(
          formSection(null, [
            helpDetails(
              tFormatted('dialog.filter.combineNote'),
              tFormatted('dialog.filter.crossNote', { n: input.otherColumns }),
              tFormatted('dialog.filter.kindsNote'),
            ),
          ]),
        );
        const error = el('p', {
          className: 'dialog-error',
          attrs: { role: 'status', 'aria-live': 'polite' },
        });
        body.append(error);
        const buildColumn = (): ColumnFilter | null => {
          const chosen = conditions.conditions();
          const selected = values.selected();
          if (chosen.length === 0 && selected === null) {
            return null; // no criteria: clears this column
          }
          return {
            col: input.col,
            join: conditions.join(),
            conditions: chosen,
            values: selected,
            // Only text conditions compare loosely; without one the choice means nothing.
            ...(conditions.fold() && chosen.some((cond) => cond.kind === 'text') ? { fold: true } : {}),
          };
        };
        const applyBtn = dialogButton(t('dialog.filter.apply'), true, false, () =>
          apply({ action: 'apply', headerRow: headerCheck.checked, column: buildColumn() }),
        );
        refresh = (): void => {
          const hasIncomplete = conditions.hasIncomplete();
          error.textContent = hasIncomplete ? t('dialog.filter.conditionIncomplete') : '';
          applyBtn.disabled = hasIncomplete;
        };
        refresh();
        if (input.existing) {
          buttons.append(
            dialogButton(t('dialog.filter.clearColumn'), false, false, () =>
              apply({ action: 'clearColumn' }),
            ),
          );
        }
        if (input.hasActiveFilter) {
          buttons.append(
            dialogButton(t('dialog.filter.clearAll'), false, false, () => apply({ action: 'clearAll' })),
          );
        }
        buttons.append(applyBtn);
      },
    );
  }
}

/** The range description and the header-row assumption (editable only while creating the filter). */
function buildIntro(input: FilterDialogInput, body: HTMLElement): HTMLInputElement {
  const intro: Node[] = [
    el('p', {
      className: 'form-lead',
      text: t('dialog.filter.range', { range: input.rangeLabel, col: input.colLetter }),
    }),
  ];
  if (input.header) {
    intro.push(
      el('p', { className: 'dialog-note', text: t('dialog.filter.header', { header: input.header }) }),
    );
  }
  const headerCheck = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
  headerCheck.checked = input.headerRow;
  headerCheck.disabled = input.hasActiveFilter;
  intro.push(formCheck(headerCheck, t('dialog.filter.headerRow')));
  if (input.hasActiveFilter) {
    intro.push(el('p', { className: 'dialog-note', text: t('dialog.filter.headerLocked') }));
  }
  body.append(formSection(null, intro));
  return headerCheck;
}

/** What a condition row reads its operands from, by the kind of its operator. */
type OpKind = 'text' | 'number' | 'date' | 'rank';

/** The operator list, grouped by kind (one `<optgroup>` each). */
const OP_GROUPS: ReadonlyArray<{ kind: OpKind; labelKey: string; ops: readonly string[] }> = [
  { kind: 'text', labelKey: 'dialog.filter.group.text', ops: FILTER_TEXT_OPS },
  { kind: 'number', labelKey: 'dialog.filter.group.number', ops: FILTER_NUMBER_OPS },
  { kind: 'date', labelKey: 'dialog.filter.group.date', ops: FILTER_DATE_OPS },
  { kind: 'rank', labelKey: 'dialog.filter.group.rank', ops: FILTER_RANK_OPS },
];

function kindOf(op: string): OpKind {
  return OP_GROUPS.find((group) => group.ops.includes(op))?.kind ?? 'text';
}

/** The operand fields each operator shows. */
function fieldsOf(op: string): { value: boolean; value2: boolean; count: boolean; unit: boolean } {
  const none = { value: false, value2: false, count: false, unit: false };
  switch (kindOf(op)) {
    case 'text':
      return { ...none, value: op !== 'blank' && op !== 'notBlank' };
    case 'number':
      return { ...none, value: true, value2: op === 'numBetween' };
    case 'date':
      if (op === 'lastDays') {
        return { ...none, count: true };
      }
      return op.startsWith('date') ? { ...none, value: true, value2: op === 'dateBetween' } : none;
    case 'rank':
      return op === 'top' || op === 'bottom' ? { ...none, count: true, unit: true } : none;
  }
}

interface ConditionRow {
  op: HTMLSelectElement;
  value: HTMLInputElement;
  value2: HTMLInputElement;
  count: HTMLInputElement;
  /** `items` or `percent`, for top/bottom. */
  unit: HTMLSelectElement;
  touched: boolean;
}

/** A whole number within `min..max` typed into `input`, or null. */
function wholeNumber(input: HTMLInputElement, min: number, max: number): number | null {
  const n = parseFilterNumber(input.value);
  return n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** The date typed into a date field (`YYYY-MM-DD`), or null when it is not one. */
function dateValue(input: HTMLInputElement): string | null {
  return parseFilterDate(input.value) === null ? null : input.value.trim();
}

/**
 * The condition a row expresses, or null when it is incomplete. An untouched,
 * freshly-added row that is incomplete is silently unused (that is how "no
 * condition on this row" is expressed); once the user has interacted with it
 * (changed the operator or typed a value), an incomplete row is an error
 * rather than being dropped without feedback (see #296). A row that started
 * from an already-saved condition begins touched, so editing it into an
 * incomplete state is flagged immediately too.
 */
function rowCondition(row: ConditionRow): FilterCondition | null {
  const op = row.op.value;
  const fields = fieldsOf(op);
  switch (kindOf(op)) {
    case 'text':
      if (fields.value && row.value.value === '') {
        return null;
      }
      return { kind: 'text', op: op as FilterTextOp, value: fields.value ? row.value.value : '' };
    case 'number': {
      const value = parseFilterNumber(row.value.value);
      const value2 = parseFilterNumber(row.value2.value);
      if (value === null || (fields.value2 && value2 === null)) {
        return null;
      }
      return {
        kind: 'number',
        op: op as FilterNumberOp,
        value,
        ...(fields.value2 && value2 !== null ? { value2 } : {}),
      };
    }
    case 'date': {
      if (fields.count) {
        const days = wholeNumber(row.count, 1, MAX_FILTER_DAYS);
        return days === null ? null : { kind: 'date', op: op as FilterDateOp, days };
      }
      if (!fields.value) {
        return { kind: 'date', op: op as FilterDateOp };
      }
      const value = dateValue(row.value);
      const value2 = dateValue(row.value2);
      if (value === null || (fields.value2 && value2 === null)) {
        return null;
      }
      return { kind: 'date', op: op as FilterDateOp, value, ...(fields.value2 && value2 ? { value2 } : {}) };
    }
    case 'rank': {
      if (!fields.count) {
        return { kind: 'rank', op: op as FilterRankOp };
      }
      const percent = row.unit.value === 'percent';
      const count = wholeNumber(row.count, 1, percent ? 100 : MAX_FILTER_ROWS);
      return count === null
        ? null
        : { kind: 'rank', op: op as FilterRankOp, count, ...(percent ? { percent: true } : {}) };
    }
  }
}

/** The AND/OR-combined condition rows and the case/width choice for text. */
function buildConditions(
  input: FilterDialogInput,
  body: HTMLElement,
  changed: () => void,
): {
  conditions: () => FilterCondition[];
  join: () => 'and' | 'or';
  fold: () => boolean;
  hasIncomplete: () => boolean;
} {
  const joinWrap = el('div', {
    className: 'form-choices form-choices-inline',
    attrs: { role: 'radiogroup' },
  });
  const joinAnd = el('input', { attrs: { type: 'radio', name: 'filter-join' } }) as HTMLInputElement;
  const joinOr = el('input', { attrs: { type: 'radio', name: 'filter-join' } }) as HTMLInputElement;
  const existingJoin = input.existing?.join ?? 'and';
  joinAnd.checked = existingJoin === 'and';
  joinOr.checked = existingJoin === 'or';
  joinWrap.append(
    formCheck(joinAnd, t('dialog.filter.joinAnd')),
    formCheck(joinOr, t('dialog.filter.joinOr')),
  );
  const conditionsHost = el('div', { className: 'filter-conditions form-stack' });
  // A new column compares text loosely; a saved one keeps how its text
  // conditions were made (exact, when saved before the choice existed).
  const foldCheck = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
  const existing = input.existing;
  foldCheck.checked =
    existing === null || existing.fold === true || !existing.conditions.some((cond) => cond.kind === 'text');
  const conditionsSection = formSection(t('dialog.filter.conditions'), [joinWrap, conditionsHost]);
  body.append(conditionsSection);

  const rows: ConditionRow[] = [];
  const addRow = (cond?: FilterCondition): void => {
    const { row, element } = conditionRow(cond, changed);
    conditionsHost.append(element);
    rows.push(row);
  };
  for (const cond of existing?.conditions ?? []) {
    addRow(cond);
  }
  if (rows.length === 0) {
    addRow();
  }
  const addBtn = el('button', {
    className: 'panel-button',
    text: t('dialog.filter.addCondition'),
    attrs: { type: 'button' },
  });
  addBtn.addEventListener('click', () => {
    if (rows.length < MAX_FILTER_CONDITIONS) {
      addRow();
    }
    addBtn.disabled = rows.length >= MAX_FILTER_CONDITIONS;
    changed();
  });
  addBtn.disabled = rows.length >= MAX_FILTER_CONDITIONS;
  conditionsSection.append(
    el('div', { className: 'form-inline' }, [addBtn]),
    formCheck(foldCheck, t('dialog.filter.fold')),
  );
  return {
    conditions: () => rows.map(rowCondition).filter((cond): cond is FilterCondition => cond !== null),
    join: () => (joinOr.checked ? 'or' : 'and'),
    fold: () => foldCheck.checked,
    hasIncomplete: () => rows.some((row) => row.touched && rowCondition(row) === null),
  };
}

/** One condition row: operator and the operand fields it needs. */
function conditionRow(
  cond: FilterCondition | undefined,
  changed: () => void,
): { row: ConditionRow; element: HTMLElement } {
  const op = el('select', { attrs: { 'aria-label': t('dialog.filter.condition') } }) as HTMLSelectElement;
  for (const group of OP_GROUPS) {
    const optgroup = el('optgroup', { attrs: { label: t(group.labelKey) } });
    for (const value of group.ops) {
      optgroup.append(el('option', { text: t(`filter.op.${value}`), attrs: { value } }));
    }
    op.append(optgroup);
  }
  const field = (labelKey: string, type = 'text'): HTMLInputElement =>
    el('input', { attrs: { type, 'aria-label': t(labelKey) } }) as HTMLInputElement;
  const value = field('dialog.filter.value');
  const value2 = field('dialog.filter.value2');
  const count = field('dialog.filter.count', 'number');
  count.min = '1';
  count.step = '1';
  const unit = el('select', { attrs: { 'aria-label': t('dialog.filter.unit') } }) as HTMLSelectElement;
  unit.append(
    el('option', { text: t('dialog.filter.unit.items'), attrs: { value: 'items' } }),
    el('option', { text: t('dialog.filter.unit.percent'), attrs: { value: 'percent' } }),
  );
  if (cond) {
    op.value = cond.op;
    switch (cond.kind) {
      case 'text':
        value.value = cond.value;
        break;
      case 'number':
        value.value = String(cond.value);
        value2.value = cond.value2 !== undefined ? String(cond.value2) : '';
        break;
      case 'date':
        value.value = cond.value ?? '';
        value2.value = cond.value2 ?? '';
        count.value = cond.days !== undefined ? String(cond.days) : '';
        break;
      case 'rank':
        count.value = cond.count !== undefined ? String(cond.count) : '';
        unit.value = cond.percent ? 'percent' : 'items';
        break;
    }
  }
  const row: ConditionRow = { op, value, value2, count, unit, touched: cond !== undefined };
  let kind = kindOf(op.value);
  const sync = (): void => {
    const fields = fieldsOf(op.value);
    const type = kindOf(op.value) === 'date' ? 'date' : 'text';
    for (const input of [value, value2]) {
      if (input.type !== type) {
        input.type = type;
      }
    }
    value.hidden = !fields.value;
    value2.hidden = !fields.value2;
    count.hidden = !fields.count;
    unit.hidden = !fields.unit;
    count.placeholder = op.value === 'lastDays' ? t('dialog.filter.days') : '';
  };
  op.addEventListener('change', () => {
    row.touched = true;
    const next = kindOf(op.value);
    if (next !== kind) {
      // Operands of another kind (a date, a number) mean nothing here.
      value.value = '';
      value2.value = '';
      kind = next;
    }
    if ((op.value === 'top' || op.value === 'bottom') && count.value === '') {
      count.value = '10';
    }
    sync();
    changed();
  });
  for (const input of [value, value2, count]) {
    input.addEventListener('input', () => {
      row.touched = true;
      changed();
    });
  }
  unit.addEventListener('change', () => {
    row.touched = true;
    changed();
  });
  sync();
  return { row, element: el('div', { className: 'filter-condition-row' }, [op, value, value2, count, unit]) };
}

/** Values shown at once in the checklist; the rest are counted, not rendered. */
const VALUE_DISPLAY_CAP = 200;

/**
 * The searchable, bounded checklist of the column's distinct values.
 * `selected()` is null when every value is allowed.
 */
function buildValueList(input: FilterDialogInput, body: HTMLElement): { selected: () => string[] | null } {
  const allValuesCheck = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
  allValuesCheck.checked = input.existing?.values == null;
  const search = el('input', {
    attrs: {
      type: 'search',
      placeholder: t('dialog.filter.searchValues'),
      'aria-label': t('dialog.filter.searchValues'),
    },
  }) as HTMLInputElement;
  const selectAllBtn = el('button', {
    className: 'panel-button',
    text: t('dialog.filter.selectAllValues'),
    attrs: { type: 'button' },
  }) as HTMLButtonElement;
  const deselectAllBtn = el('button', {
    className: 'panel-button',
    text: t('dialog.filter.deselectAllValues'),
    attrs: { type: 'button' },
  }) as HTMLButtonElement;
  const valueList = el('div', { className: 'filter-value-list', attrs: { role: 'group' } });
  const valuesSection = formSection(t('dialog.filter.values'), [
    formCheck(allValuesCheck, t('dialog.filter.allValues')),
    search,
    el('div', { className: 'form-inline' }, [selectAllBtn, deselectAllBtn]),
    valueList,
  ]);
  if (input.valuesTruncated) {
    valuesSection.append(el('p', { className: 'dialog-note', text: t('dialog.filter.valuesTruncated') }));
  }
  body.append(valuesSection);
  const checkedValues = new Set<string>(input.existing?.values ?? input.values);
  const counts = input.counts;
  const countOf = counts ? new Map(input.values.map((v, i) => [v, counts[i] ?? 0])) : null;
  // The currently search-narrowed values (not just the ones actually rendered
  // under VALUE_DISPLAY_CAP), kept in sync by renderValues() so
  // select-all/deselect-all act on the narrowed set, not the column's full
  // (possibly much larger) value set.
  let currentMatches: string[] = input.values;
  const renderValues = (): void => {
    const term = foldFilterText(search.value);
    currentMatches =
      term === '' ? input.values : input.values.filter((v) => foldFilterText(v).includes(term));
    selectAllBtn.disabled = allValuesCheck.checked;
    deselectAllBtn.disabled = allValuesCheck.checked;
    valueList.replaceChildren(...valueItems(currentMatches, countOf, checkedValues, allValuesCheck.checked));
  };
  selectAllBtn.addEventListener('click', () => {
    for (const v of currentMatches) {
      checkedValues.add(v);
    }
    renderValues();
  });
  deselectAllBtn.addEventListener('click', () => {
    for (const v of currentMatches) {
      checkedValues.delete(v);
    }
    renderValues();
  });
  allValuesCheck.addEventListener('change', renderValues);
  search.addEventListener('input', renderValues);
  renderValues();
  return { selected: () => (allValuesCheck.checked ? null : [...checkedValues].sort()) };
}

/**
 * How many rows hold a listed value, with digit grouping in the UI language
 * (read out as "N rows").
 */
export function valueCount(className: string, n: number): HTMLElement {
  const text = n.toLocaleString(getLocale());
  return el('span', { className, text, attrs: { 'aria-label': t('dialog.filter.rowCount', { n: text }) } });
}

/** Checkbox items for the matching values (capped), plus a "more" note. */
function valueItems(
  matches: string[],
  countOf: ReadonlyMap<string, number> | null,
  checkedValues: Set<string>,
  allValues: boolean,
): HTMLElement[] {
  const shown = matches.slice(0, VALUE_DISPLAY_CAP);
  const children: HTMLElement[] = shown.map((v) => {
    const cb = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
    cb.checked = checkedValues.has(v);
    cb.disabled = allValues;
    cb.addEventListener('change', () => {
      if (cb.checked) {
        checkedValues.add(v);
      } else {
        checkedValues.delete(v);
      }
    });
    const label = el('label', { className: 'filter-value' }, [
      cb,
      el('span', { className: 'filter-value-text', text: v === '' ? t('dialog.filter.blankValue') : v }),
    ]);
    if (countOf) {
      label.append(valueCount('filter-value-count', countOf.get(v) ?? 0));
    }
    return label;
  });
  if (matches.length > shown.length) {
    children.push(
      el('p', {
        className: 'dialog-note',
        text: t('dialog.filter.valuesMore', { n: matches.length - shown.length }),
      }),
    );
  }
  return children;
}
