// SPDX-License-Identifier: MIT
/**
 * A worksheet's filter (`<autoFilter>`), or the one of its first table, as
 * the app's {@link SheetFilter}. The file stores which rows its filter hid,
 * so the result is compared with that: a filter that would hide other rows
 * is reported.
 */
import {
  type ColumnFilter,
  computeHiddenRows,
  type FilterCondition,
  MAX_FILTER_VALUES,
  type SheetFilter,
  validateFilter,
} from '../../workbook/filter';
import type { Worksheet } from '../../workbook/worksheet';
import { readArea } from './area';
import type { StoredCells } from './cell-reader';
import type { LossLog } from './losses';
import type { ScanBudget } from './scan-budget';
import { boolAttr, child, childrenOf, numAttr, type XmlNode } from './xml';

export interface FilterContext {
  sheet: Worksheet;
  cells: StoredCells;
  /** The rows the file hides. */
  hidden: ReadonlySet<number>;
  losses: LossLog;
  budget: ScanBudget;
}

/** The app's filter for an `<autoFilter>` element, or null when there is no range to filter. */
export function readFilter(node: XmlNode | undefined, ctx: FilterContext): SheetFilter | null {
  const { sheet, cells, hidden, losses, budget } = ctx;
  const area = readArea(node?.attrs.ref);
  if (!node || !area) {
    return null;
  }
  const bottom = Math.min(area.bottom, sheet.rowCount - 1);
  const right = Math.min(area.right, sheet.columnCount - 1);
  if (bottom < area.top || right < area.left) {
    return null;
  }
  const lost = (): void => losses.add('filter', sheet.name, area.top, area.left);
  const range = { top: area.top, left: area.left, bottom, right, headerRow: true };
  const columns: ColumnFilter[] = [];
  let complete = true;
  const filtered = childrenOf(node, 'filterColumn');
  // Each column is read over all the rows, to list its values and to see which rows it hides.
  if (!budget.take(filtered.length * (bottom - area.top + 1))) {
    lost();
    return validateFilter({ ...range, columns: [] }, sheet.rowCount, sheet.columnCount);
  }
  for (const column of filtered) {
    const col = area.left + (numAttr(column.attrs.colId) ?? 0);
    const criteria = col <= right ? readColumn(column, col, range, ctx) : null;
    if (criteria) {
      columns.push(criteria);
    } else if (column.children.some((c) => c.name !== 'extLst')) {
      complete = false;
    }
  }
  const filter = validateFilter({ ...range, columns }, sheet.rowCount, sheet.columnCount);
  if (!filter) {
    lost();
    return validateFilter({ ...range, columns: [] }, sheet.rowCount, sheet.columnCount);
  }
  const result = computeHiddenRows(filter, {
    display: (r, c) => cells.display(sheet, r, c),
    number: (r, c) => {
      const value = cells.evaluateInSheet(sheet, r, c);
      return value.type === 'number' ? value.value : null;
    },
  });
  for (let r = range.top + 1; r <= bottom && complete; r++) {
    complete = result.has(r) === hidden.has(r);
  }
  if (!complete) {
    lost();
  }
  return filter;
}

type Range = Pick<SheetFilter, 'top' | 'bottom'>;

function readColumn(node: XmlNode, col: number, range: Range, ctx: FilterContext): ColumnFilter | null {
  const list = child(node, 'filters');
  if (list) {
    return { col, join: 'and', conditions: [], values: chosenValues(list, col, range, ctx) };
  }
  const custom = child(node, 'customFilters');
  if (custom) {
    const conditions = childrenOf(custom, 'customFilter').map((c) => customCondition(c));
    return conditions.length > 0 && conditions.every((c) => c !== null)
      ? { col, join: boolAttr(custom.attrs.and) ? 'and' : 'or', conditions, values: null, fold: true }
      : null;
  }
  const top = child(node, 'top10');
  const count = numAttr(top?.attrs.val);
  if (top && count !== null) {
    const op = boolAttr(top.attrs.top, true) ? 'top' : 'bottom';
    const percent = boolAttr(top.attrs.percent) ? { percent: true } : {};
    return { col, join: 'and', conditions: [{ kind: 'rank', op, count, ...percent }], values: null };
  }
  const dynamic = DYNAMIC[child(node, 'dynamicFilter')?.attrs.type ?? ''];
  return dynamic ? { col, join: 'and', conditions: [dynamic], values: null } : null;
}

const DYNAMIC: Readonly<Record<string, FilterCondition>> = {
  aboveAverage: { kind: 'rank', op: 'aboveAverage' },
  belowAverage: { kind: 'rank', op: 'belowAverage' },
  today: { kind: 'date', op: 'today' },
  yesterday: { kind: 'date', op: 'yesterday' },
  thisMonth: { kind: 'date', op: 'thisMonth' },
  lastMonth: { kind: 'date', op: 'lastMonth' },
  thisYear: { kind: 'date', op: 'thisYear' },
  lastYear: { kind: 'date', op: 'lastYear' },
};

/**
 * The displayed values a list of chosen ones allows: those it names, and
 * those of the rows the file leaves visible (a date is listed by year,
 * month and day, not as it is displayed).
 */
function chosenValues(list: XmlNode, col: number, range: Range, ctx: FilterContext): string[] {
  const { sheet, cells, hidden } = ctx;
  const named = new Set(childrenOf(list, 'filter').map((f) => f.attrs.val ?? ''));
  const values = new Set<string>();
  for (let r = range.top + 1; r <= range.bottom && values.size < MAX_FILTER_VALUES; r++) {
    const shown = cells.display(sheet, r, col);
    if (named.has(shown) || !hidden.has(r)) {
      values.add(shown);
    }
  }
  if (boolAttr(list.attrs.blank) && values.size < MAX_FILTER_VALUES) {
    values.add('');
  }
  return [...values];
}

const NUMBER_OPS = {
  equal: 'numEquals',
  notEqual: 'numNotEquals',
  greaterThan: 'numGreater',
  greaterThanOrEqual: 'numGreaterEq',
  lessThan: 'numLess',
  lessThanOrEqual: 'numLessEq',
} as const;

function customCondition(node: XmlNode): FilterCondition | null {
  const op = (node.attrs.operator ?? 'equal') as keyof typeof NUMBER_OPS;
  const value = node.attrs.val ?? '';
  if (value.trim() === '') {
    return op === 'notEqual' || op === 'equal'
      ? { kind: 'text', op: op === 'equal' ? 'blank' : 'notBlank', value: '' }
      : null;
  }
  const number = Number(value);
  if (Number.isFinite(number)) {
    return NUMBER_OPS[op] ? { kind: 'number', op: NUMBER_OPS[op], value: number } : null;
  }
  if (op !== 'equal' && op !== 'notEqual') {
    return null; // text compared by order
  }
  return textCondition(value, op === 'equal');
}

/** `*text*`, `text*`, `*text` or a pattern, as the condition the app names it by. */
function textCondition(pattern: string, positive: boolean): FilterCondition {
  const inner = /^(\*?)((?:[^*?~]|~[*?~])*)(\*?)$/s.exec(pattern);
  const text = inner?.[2].replace(/~([*?~])/g, '$1') ?? '';
  if (inner && text !== '') {
    const shape = `${inner[1]}${inner[3]}`;
    if (shape === '') {
      return { kind: 'text', op: positive ? 'equals' : 'notEquals', value: text };
    }
    if (shape === '**') {
      return { kind: 'text', op: positive ? 'contains' : 'notContains', value: text };
    }
    if (positive) {
      return { kind: 'text', op: inner[1] === '' ? 'beginsWith' : 'endsWith', value: text };
    }
  }
  return { kind: 'text', op: positive ? 'matches' : 'notMatches', value: pattern };
}
