// SPDX-License-Identifier: MIT
import type { PivotCreateOutcome, PivotDialogInput, PivotPreviewOutcome } from '../../app/commands';
import { getLocale, t } from '../../app/i18n';
import {
  copyPivotRequest,
  PIVOT_AGGREGATIONS,
  PIVOT_DATE_GROUPS,
  PIVOT_MAX_FILTERS,
  PIVOT_MAX_ROW_FIELDS,
  PIVOT_MAX_ROW_GROUPS,
  PIVOT_MAX_VALUES,
  PIVOT_SHOW_AS,
  PIVOT_SORTS,
  type PivotDateGroup,
  type PivotFilter,
  type PivotGroupField,
  type PivotRequest,
  type PivotValueField,
} from '../../core/pivot';
import { ArrowDown, ArrowUp, Plus, Sigma, X, type IconNode } from 'lucide';
import { el } from '../dom';
import { createIcon } from '../icon';
import { searchWhenLong } from '../searchable-select';
import { formCheck, formField, formSection } from './form-layout';
import { dialogButton } from './shared';
import { openSidePanel } from './side-panel';

/** How long the preview waits after a change, so a run of quick changes builds it once. */
const PREVIEW_DELAY_MS = 200;
/** Most labels a filter's checklist shows at once; a search narrows the rest. */
const FILTER_LABELS_SHOWN = 200;

/** A count in the reader's language: "1,000,000". */
function count(n: number): string {
  return new Intl.NumberFormat(getLocale()).format(n);
}

/** A message's numbers in the reader's language. */
function countParams(params: Record<string, number>): Record<string, string> {
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, count(value)]));
}

/** A select of `options` (value and label), with `selected` chosen and an accessible name. */
function choiceSelect(options: Array<[string, string]>, selected: string, label: string): HTMLSelectElement {
  const select = el('select', { attrs: { 'aria-label': label } }) as HTMLSelectElement;
  for (const [value, text] of options) {
    select.append(el('option', { text, attrs: { value } }));
  }
  select.value = selected;
  return select;
}

/** A select over the table's fields, each valued by its column index; `none` adds a first option for no field, valued ''. */
function fieldSelect(
  columns: string[],
  selected: number | null,
  label: string,
  none?: string,
): HTMLSelectElement {
  const options: Array<[string, string]> = columns.map((name, index) => [String(index), name]);
  const select = choiceSelect(
    none === undefined ? options : [['', none], ...options],
    selected === null ? '' : String(selected),
    label,
  );
  searchWhenLong(select);
  return select;
}

/** A select of the ways a field of dates is grouped, '' for not at all. */
function dateGroupSelect(selected: PivotDateGroup | null): HTMLSelectElement {
  return choiceSelect(
    [
      ['', t('dialog.pivot.dateGroup.none')],
      ...PIVOT_DATE_GROUPS.map((group): [string, string] => [group, t(`pivot.dateGroup.${group}`)]),
    ],
    selected ?? '',
    t('dialog.pivot.dateGroup'),
  );
}

function dateGroupOf(select: HTMLSelectElement): PivotDateGroup | null {
  return PIVOT_DATE_GROUPS.find((group) => group === select.value) ?? null;
}

/** A small button showing only an icon, named for assistive technology and on hover. */
function iconButton(icon: IconNode, label: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const button = el('button', {
    className: 'panel-button panel-icon-button',
    attrs: { type: 'button', 'aria-label': label, title: label },
  }) as HTMLButtonElement;
  button.append(createIcon(icon, 'panel-button-icon', 14));
  button.disabled = disabled;
  button.addEventListener('click', onClick);
  return button;
}

/** A button that adds an entry to a list, with a plus sign. */
function addButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = el('button', {
    className: 'panel-button pivot-add',
    attrs: { type: 'button' },
  }) as HTMLButtonElement;
  button.append(createIcon(Plus, 'panel-button-icon', 14), el('span', { text: label }));
  button.addEventListener('click', onClick);
  return button;
}

/** Whether every field a request names is a column of a table with `fieldCount` columns. */
function fieldsFit(request: PivotRequest, fieldCount: number): boolean {
  const fits = (index: number): boolean => Number.isInteger(index) && index >= 0 && index < fieldCount;
  return [
    ...request.rows,
    ...(request.column ? [request.column] : []),
    ...request.values,
    ...request.filters,
  ].every((part) => fits(part.field));
}

/** The status line for a successful action: what was made or changed, and what the totals left out. */
function statusOf(outcome: Extract<PivotCreateOutcome, { ok: true }>): string {
  let message = t('dialog.pivot.status.created', { name: outcome.sheetName });
  if (outcome.mode === 'updated') {
    message = t('dialog.pivot.status.updated', { name: outcome.sheetName });
  } else if (outcome.mode === 'unchanged') {
    message = t('dialog.pivot.status.upToDate');
  }
  return outcome.ignored > 0
    ? `${message} ${t('dialog.pivot.status.ignored', { count: count(outcome.ignored) })}`
    : message;
}

/** The message for a refused action. */
function errorText(error: { code: string; params: Record<string, number> }): string {
  return t(`pivot.error.${error.code}`, countParams(error.params));
}

/**
 * The settings a new summary starts from: the first field down (grouped by
 * month when it holds dates), no column field, and the sum of the last field
 * of numbers after it, the likeliest value (an amount or a score), or the
 * count of rows when no field after the first holds numbers.
 */
function defaultRequest(input: PivotDialogInput): PivotRequest {
  let value = input.numberFields.length - 1;
  while (value > 0 && input.numberFields[value] !== true) value -= 1;
  return {
    rows: [{ field: 0, dateGroup: input.dateFields[0] ? 'month' : null }],
    column: null,
    values: [
      value > 0
        ? { field: value, aggregation: 'sum', showAs: 'value' }
        : { field: 0, aggregation: 'count', showAs: 'value' },
    ],
    filters: [],
    sort: 'labelAsc',
    limit: null,
    subtotals: true,
    totals: true,
  };
}

/** The preview: the summary's first rows in a table, headers in its head, subtotals and the total in bold. */
function previewTable(outcome: Extract<PivotPreviewOutcome, { ok: true }>): HTMLElement {
  const table = el('table', { className: 'diag-table pivot-preview-table' });
  const head = el('thead');
  const rows = el('tbody');
  table.append(
    el('caption', {
      className: 'visually-hidden',
      text: t('dialog.pivot.preview.caption', {
        rows: count(outcome.totalRows),
        cols: count(outcome.totalCols),
      }),
    }),
    head,
    rows,
  );
  outcome.rows.forEach((line, r) => {
    const kind = outcome.kinds[r];
    if (kind === 'title' || kind === 'note') return;
    const tr = el('tr', { className: kind === 'subtotal' || kind === 'total' ? 'pivot-preview-strong' : '' });
    for (let c = 0; c < outcome.totalCols; c++) {
      const cell = el(kind === 'header' ? 'th' : 'td', { text: line[c] ?? '' });
      if (kind === 'header') cell.setAttribute('scope', 'col');
      if (c >= outcome.labelCols) cell.classList.add('pivot-preview-number');
      tr.append(cell);
    }
    (kind === 'header' ? head : rows).append(tr);
  });
  return table;
}

/**
 * The pivot table panel, a side panel beside the sheet like the SQL and
 * compare panels. The rows section lists up to three row fields, each grouping
 * the rows inside the one above it; the column section takes one optional
 * field; the values section lists up to five values, each with how it is
 * summarized and shown; the filters section leaves out the rows of the values
 * a person unchecks; the layout section sets the order of the rows, how many
 * groups of the first row field to show, and whether subtotals and totals are
 * shown. A field of dates can be grouped by year, quarter, month or day. A
 * preview of the summary follows every change. Create in New Sheet puts the
 * summary into a new sheet; on a pivot table sheet the panel opens with that
 * sheet's settings, and Update This Sheet rebuilds it. Nothing here changes
 * the source (see `src/core/pivot.ts`).
 */
export class PivotDialogs {
  showPivot(input: PivotDialogInput): Promise<void> {
    return openSidePanel<void>(
      { title: t('dialog.pivot.title'), icon: Sigma, fallback: undefined, key: 'data.pivotTable' },
      (body, buttons) => new PivotPanel(input, body).build(buttons),
    );
  }
}

/** One open pivot table panel: the settings being edited (`draft`) and the parts that show them. */
class PivotPanel {
  private readonly columns: string[];
  private readonly hasColumns: boolean;
  private readonly draft: PivotRequest;
  private readonly status = el('p', {
    className: 'dialog-note',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  private readonly previewNote = el('p', {
    className: 'dialog-note pivot-preview-note',
    attrs: { 'aria-live': 'polite' },
  });
  private readonly previewWrap = el('div', {
    className: 'pivot-preview',
    attrs: { tabindex: '0', 'aria-label': t('dialog.pivot.section.preview') },
  });
  private readonly rowList = el('div', { className: 'pivot-list' });
  private readonly valueList = el('div', { className: 'pivot-list' });
  private readonly filterList = el('div', { className: 'pivot-list' });
  private readonly addRow: HTMLButtonElement;
  private readonly addValue: HTMLButtonElement;
  private readonly addFilter: HTMLButtonElement;
  private readonly labelCache = new Map<string, { labels: (string | null)[]; truncated: boolean }>();
  private previewTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly input: PivotDialogInput,
    private readonly body: HTMLElement,
  ) {
    this.columns = input.columns;
    this.hasColumns = this.columns.length > 0;
    // A pivot table sheet reopens with its own settings, while they still fit the table.
    const start = input.initial && fieldsFit(input.initial, this.columns.length) ? input.initial : null;
    this.draft = start ? copyPivotRequest(start) : defaultRequest(input);
    this.addRow = addButton(t('dialog.pivot.addRow'), () => this.addRowField());
    this.addValue = addButton(t('dialog.pivot.addValue'), () => this.addValueField());
    this.addFilter = addButton(t('dialog.pivot.addFilter'), () => this.addFilterField());
  }

  /** Lay the panel out in `body`, its actions in `buttons`, and schedule the first preview. */
  build(buttons: HTMLElement): void {
    const { body, input } = this;
    body.classList.add('pivot-panel');
    body.append(
      formSection(null, [
        el('p', { text: input.update ? t('dialog.pivot.updateIntro') : t('dialog.pivot.intro') }),
        el('p', {
          className: 'dialog-note',
          text: t('dialog.pivot.sourceRows', { rows: count(input.sourceRows) }),
        }),
      ]),
      formSection(t('dialog.pivot.section.rows'), [
        el('p', {
          className: 'dialog-note',
          text: t('dialog.pivot.rowsHint', { max: PIVOT_MAX_ROW_FIELDS }),
        }),
        this.rowList,
        this.addRow,
      ]),
      formSection(t('dialog.pivot.section.column'), [this.columnEntry()]),
      formSection(t('dialog.pivot.section.values'), [this.valueList, this.addValue]),
      formSection(t('dialog.pivot.section.filters'), [
        el('p', { className: 'dialog-note', text: t('dialog.pivot.filtersHint') }),
        this.filterList,
        this.addFilter,
      ]),
      this.layoutSection(),
      formSection(t('dialog.pivot.section.preview'), [this.previewNote, this.previewWrap]),
      this.status,
    );
    this.renderRows();
    this.renderValues();
    this.renderFilters();
    this.addActions(buttons);
    this.schedulePreview();
  }

  private isDate(field: number): boolean {
    return this.input.dateFields[field] === true;
  }

  private nameOf(field: number): string {
    return this.columns[field] ?? '';
  }

  private setStatus(text: string, isError: boolean): void {
    this.status.textContent = text;
    this.status.setAttribute('role', isError ? 'alert' : 'status');
  }

  /** After any change: clear the last action's status, and preview the new settings. */
  private changed(): void {
    this.setStatus('', false);
    this.schedulePreview();
  }

  private schedulePreview(): void {
    if (!this.hasColumns) return;
    if (this.previewTimer !== null) clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => this.runPreview(), PREVIEW_DELAY_MS);
  }

  private runPreview(): void {
    this.previewTimer = null;
    // The panel may have closed while the preview waited.
    if (!this.body.isConnected) return;
    const outcome = this.input.preview(copyPivotRequest(this.draft));
    this.previewWrap.replaceChildren();
    if (!outcome.ok) {
      this.previewNote.textContent = errorText(outcome.error);
      return;
    }
    const lines = [
      outcome.summarizedRows === outcome.sourceRows
        ? t('dialog.pivot.preview.allRows', { source: count(outcome.sourceRows) })
        : t('dialog.pivot.preview.someRows', {
            source: count(outcome.sourceRows),
            summarized: count(outcome.summarizedRows),
          }),
      t('dialog.pivot.preview.size', { rows: count(outcome.totalRows), cols: count(outcome.totalCols) }),
    ];
    if (outcome.rows.length < outcome.totalRows) {
      lines.push(t('dialog.pivot.preview.cut', { shown: count(outcome.rows.length) }));
    }
    this.previewNote.textContent = lines.join(' ');
    this.previewWrap.append(previewTable(outcome));
  }

  /**
   * One row field or filter: the field, its date grouping (offered when the
   * field holds dates; `dateDefault` when a field of dates is picked), and
   * its buttons. `redraw` runs after either changes.
   */
  private groupEntry(
    group: PivotGroupField,
    label: string,
    tools: HTMLButtonElement[],
    dateDefault: PivotDateGroup,
    redraw: () => void,
  ): HTMLElement {
    const select = fieldSelect(this.columns, group.field, label);
    const dates = dateGroupSelect(group.dateGroup);
    dates.hidden = !this.isDate(group.field);
    select.addEventListener('change', () => {
      group.field = Number(select.value);
      group.dateGroup = this.isDate(group.field) ? dateDefault : null;
      redraw();
      this.changed();
    });
    dates.addEventListener('change', () => {
      group.dateGroup = dateGroupOf(dates);
      redraw();
      this.changed();
    });
    return el('div', { className: 'pivot-entry' }, [
      el('div', { className: 'pivot-entry-line' }, [select, ...tools]),
      dates,
    ]);
  }

  private addRowField(): void {
    const used = new Set(this.draft.rows.map((group) => group.field));
    const free = this.columns.findIndex((_, index) => !used.has(index));
    const field = free < 0 ? 0 : free;
    this.draft.rows.push({ field, dateGroup: this.isDate(field) ? 'month' : null });
    this.renderRows();
    this.changed();
  }

  private renderRows(): void {
    const rows = this.draft.rows;
    this.rowList.replaceChildren(
      ...rows.map((group, index) => {
        const name = this.nameOf(group.field);
        const move = (step: number): void => {
          const [moved] = rows.splice(index, 1);
          rows.splice(index + step, 0, moved);
          this.renderRows();
          this.changed();
        };
        const tools = [
          iconButton(ArrowUp, t('dialog.pivot.moveUp', { name }), () => move(-1), index === 0),
          iconButton(
            ArrowDown,
            t('dialog.pivot.moveDown', { name }),
            () => move(1),
            index === rows.length - 1,
          ),
          iconButton(X, t('dialog.pivot.remove', { name }), () => {
            rows.splice(index, 1);
            this.renderRows();
            this.changed();
          }),
        ];
        return this.groupEntry(group, t('dialog.pivot.rowFieldN', { n: index + 1 }), tools, 'month', () =>
          this.renderRows(),
        );
      }),
    );
    if (rows.length === 0) {
      this.rowList.append(el('p', { className: 'dialog-note', text: t('dialog.pivot.noRowFields') }));
    }
    this.addRow.disabled = !this.hasColumns || rows.length >= PIVOT_MAX_ROW_FIELDS;
  }

  /** The column field, or none, with its date grouping when it holds dates. */
  private columnEntry(): HTMLElement {
    const { draft } = this;
    const select = fieldSelect(
      this.columns,
      draft.column?.field ?? null,
      t('dialog.pivot.columnField'),
      t('dialog.pivot.noColumnField'),
    );
    const dates = dateGroupSelect(draft.column?.dateGroup ?? null);
    const sync = (): void => {
      dates.hidden = draft.column === null || !this.isDate(draft.column.field);
      dates.value = draft.column?.dateGroup ?? '';
    };
    select.addEventListener('change', () => {
      const field = select.value === '' ? null : Number(select.value);
      draft.column = field === null ? null : { field, dateGroup: this.isDate(field) ? 'month' : null };
      sync();
      this.changed();
    });
    dates.addEventListener('change', () => {
      if (draft.column) draft.column.dateGroup = dateGroupOf(dates);
      this.changed();
    });
    sync();
    return el('div', { className: 'pivot-entry' }, [select, dates]);
  }

  private addValueField(): void {
    const last = this.draft.values[this.draft.values.length - 1];
    this.draft.values.push({ field: last?.field ?? 0, aggregation: 'count', showAs: 'value' });
    this.renderValues();
    this.changed();
  }

  private renderValues(): void {
    this.valueList.replaceChildren(...this.draft.values.map((value, index) => this.valueEntry(value, index)));
    this.addValue.disabled = !this.hasColumns || this.draft.values.length >= PIVOT_MAX_VALUES;
  }

  /** One value: its field, how it is summarized and shown, and its remove button (not for the last one left). */
  private valueEntry(value: PivotValueField, index: number): HTMLElement {
    const field = fieldSelect(this.columns, value.field, t('dialog.pivot.valueFieldN', { n: index + 1 }));
    const aggregation = choiceSelect(
      PIVOT_AGGREGATIONS.map((name): [string, string] => [name, t(`pivot.aggregation.${name}`)]),
      value.aggregation,
      t('dialog.pivot.aggregation'),
    );
    const showAs = choiceSelect(
      PIVOT_SHOW_AS.map((name): [string, string] => [name, t(`pivot.showAs.${name}`)]),
      value.showAs,
      t('dialog.pivot.showAs'),
    );
    field.addEventListener('change', () => {
      value.field = Number(field.value);
      this.renderValues();
      this.changed();
    });
    aggregation.addEventListener('change', () => {
      value.aggregation = PIVOT_AGGREGATIONS.find((name) => name === aggregation.value) ?? 'sum';
      this.changed();
    });
    showAs.addEventListener('change', () => {
      value.showAs = PIVOT_SHOW_AS.find((name) => name === showAs.value) ?? 'value';
      this.changed();
    });
    const remove = iconButton(
      X,
      t('dialog.pivot.remove', { name: this.nameOf(value.field) }),
      () => {
        this.draft.values.splice(index, 1);
        this.renderValues();
        this.changed();
      },
      this.draft.values.length === 1,
    );
    return el('div', { className: 'pivot-entry' }, [
      el('div', { className: 'pivot-entry-line' }, [field, remove]),
      el('div', { className: 'pivot-entry-pair' }, [aggregation, showAs]),
    ]);
  }

  /** A filter starts on the first row field (by year, for dates), keeping every value. */
  private addFilterField(): void {
    const field = this.draft.rows[0]?.field ?? 0;
    this.draft.filters.push({ field, dateGroup: this.isDate(field) ? 'year' : null, exclude: [] });
    this.renderFilters();
    this.changed();
  }

  private renderFilters(): void {
    const filters = this.draft.filters;
    this.filterList.replaceChildren(
      ...filters.map((filter, index) => {
        const tools = [
          iconButton(X, t('dialog.pivot.remove', { name: this.nameOf(filter.field) }), () => {
            filters.splice(index, 1);
            this.renderFilters();
            this.changed();
          }),
        ];
        // Another field or grouping has other labels: it starts with all of them kept.
        const entry = this.groupEntry(
          filter,
          t('dialog.pivot.filterFieldN', { n: index + 1 }),
          tools,
          'year',
          () => {
            filter.exclude = [];
            this.renderFilters();
          },
        );
        entry.append(this.filterChecklist(filter));
        return entry;
      }),
    );
    this.addFilter.disabled = !this.hasColumns || filters.length >= PIVOT_MAX_FILTERS;
  }

  private labelsOf(filter: PivotFilter): { labels: (string | null)[]; truncated: boolean } {
    const key = `${filter.field}:${filter.dateGroup ?? ''}`;
    let found = this.labelCache.get(key);
    if (!found) {
      found = this.input.filterLabels(filter.field, filter.dateGroup);
      this.labelCache.set(key, found);
    }
    return found;
  }

  /** A filter's searchable checklist: a checked label keeps its rows. */
  private filterChecklist(filter: PivotFilter): HTMLElement {
    const { labels, truncated } = this.labelsOf(filter);
    const excluded = new Set(filter.exclude);
    const search = el('input', {
      attrs: {
        type: 'search',
        placeholder: t('dialog.pivot.filter.search'),
        'aria-label': t('dialog.pivot.filter.search'),
      },
    }) as HTMLInputElement;
    const list = el('div', {
      className: 'filter-value-list',
      attrs: {
        role: 'group',
        'aria-label': t('dialog.pivot.filter.values', { name: this.nameOf(filter.field) }),
      },
    });
    const summary = el('p', { className: 'dialog-note' });
    const summarize = (): void => {
      summary.textContent = t('dialog.pivot.filter.summary', {
        kept: count(labels.filter((label) => !excluded.has(label)).length),
        total: count(labels.length),
      });
    };
    const save = (): void => {
      // In label order (then any saved label the data no longer has), so the same choice is the same setting.
      filter.exclude = [
        ...labels.filter((label) => excluded.has(label)),
        ...[...excluded].filter((label) => !labels.includes(label)),
      ];
      summarize();
      this.changed();
    };
    let matches = labels;
    const render = (): void => {
      const term = search.value.toLowerCase();
      matches = labels.filter((label) => (label ?? t('pivot.blank')).toLowerCase().includes(term));
      list.replaceChildren(...labelItems(matches, excluded, save));
    };
    const pick = (keep: boolean): void => {
      for (const label of matches) {
        if (keep) excluded.delete(label);
        else excluded.add(label);
      }
      render();
      save();
    };
    const selectAll = el('button', {
      className: 'panel-button',
      text: t('dialog.pivot.filter.selectAll'),
      attrs: { type: 'button' },
    });
    const clearAll = el('button', {
      className: 'panel-button',
      text: t('dialog.pivot.filter.clearAll'),
      attrs: { type: 'button' },
    });
    selectAll.addEventListener('click', () => pick(true));
    clearAll.addEventListener('click', () => pick(false));
    search.addEventListener('input', render);
    render();
    summarize();
    const parts: HTMLElement[] = [
      search,
      el('div', { className: 'form-inline' }, [selectAll, clearAll]),
      list,
      summary,
    ];
    if (truncated) {
      parts.push(
        el('p', {
          className: 'dialog-note',
          text: t('dialog.pivot.filter.truncated', { max: count(labels.length) }),
        }),
      );
    }
    return el('div', { className: 'form-stack' }, parts);
  }

  /** The order of the rows, how many groups of the first row field to show, and subtotals and totals. */
  private layoutSection(): HTMLElement {
    const { draft } = this;
    const sort = choiceSelect(
      PIVOT_SORTS.map((name): [string, string] => [name, t(`dialog.pivot.sort.${name}`)]),
      draft.sort,
      t('dialog.pivot.sort'),
    );
    sort.addEventListener('change', () => {
      draft.sort = PIVOT_SORTS.find((name) => name === sort.value) ?? 'labelAsc';
      this.changed();
    });
    const limit = el('input', {
      attrs: {
        type: 'number',
        min: '1',
        max: String(PIVOT_MAX_ROW_GROUPS),
        step: '1',
        inputmode: 'numeric',
        placeholder: t('dialog.pivot.limit.all'),
      },
    }) as HTMLInputElement;
    limit.value = draft.limit === null ? '' : String(draft.limit);
    limit.addEventListener('input', () => {
      const n = Number(limit.value);
      draft.limit =
        limit.value.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= PIVOT_MAX_ROW_GROUPS ? n : null;
      this.changed();
    });
    const check = (key: 'subtotals' | 'totals'): HTMLInputElement => {
      const box = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
      box.checked = draft[key];
      box.addEventListener('change', () => {
        draft[key] = box.checked;
        this.changed();
      });
      return box;
    };
    return formSection(t('dialog.pivot.section.layout'), [
      formField(t('dialog.pivot.sort'), sort),
      formField(t('dialog.pivot.limit'), limit, t('dialog.pivot.limit.hint')),
      el('div', { className: 'form-choices' }, [
        formCheck(check('subtotals'), t('dialog.pivot.subtotals')),
        formCheck(check('totals'), t('dialog.pivot.totals')),
      ]),
    ]);
  }

  /** Create in New Sheet, and Update This Sheet on a pivot table sheet; all off for a table with no columns. */
  private addActions(buttons: HTMLElement): void {
    const run = (action: (request: PivotRequest) => PivotCreateOutcome): void => {
      const outcome = action(copyPivotRequest(this.draft));
      this.setStatus(outcome.ok ? statusOf(outcome) : errorText(outcome.error), !outcome.ok);
    };
    const update = this.input.update;
    const create = dialogButton(t('dialog.pivot.create'), !update, false, () => run(this.input.create));
    const updateButton = update
      ? dialogButton(t('dialog.pivot.update'), true, false, () => run(update))
      : null;
    const actions = updateButton ? [create, updateButton] : [create];
    if (!this.hasColumns) {
      for (const control of this.body.querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLButtonElement
      >('select, input, button')) {
        control.disabled = true;
      }
      for (const action of actions) action.disabled = true;
      this.setStatus(t('pivot.error.noColumns'), true);
    }
    buttons.append(...actions);
  }
}

/** The checkboxes of the labels that match a filter's search (at most {@link FILTER_LABELS_SHOWN}), and a note on the rest. */
function labelItems(
  matches: (string | null)[],
  excluded: Set<string | null>,
  save: () => void,
): HTMLElement[] {
  const items: HTMLElement[] = matches.slice(0, FILTER_LABELS_SHOWN).map((label) => {
    const box = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
    box.checked = !excluded.has(label);
    box.addEventListener('change', () => {
      if (box.checked) excluded.delete(label);
      else excluded.add(label);
      save();
    });
    return el('label', { className: 'filter-value' }, [box, el('span', { text: label ?? t('pivot.blank') })]);
  });
  if (matches.length > FILTER_LABELS_SHOWN) {
    items.push(
      el('p', {
        className: 'dialog-note',
        text: t('dialog.pivot.filter.more', { n: count(matches.length - FILTER_LABELS_SHOWN) }),
      }),
    );
  }
  return items;
}
