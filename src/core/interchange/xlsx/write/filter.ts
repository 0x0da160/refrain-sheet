// SPDX-License-Identifier: MIT
/** A worksheet's filter, as `src/core/interchange/xlsx/read/filter.ts` reads it back. */
import { dateStamp } from '../../../date-stamp';
import {
  type ColumnFilter,
  computeHiddenRows,
  type FilterCondition,
  type FilterDateOp,
  filterDataTop,
  type FilterNumberOp,
  parseFilterNumber,
  type SheetFilter,
} from '../../../workbook/filter';
import type { RsfDocument } from '../../../rsf/document';
import { timeZoneOffsetMs } from '../../../workbook/timezone';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, areaLabel } from '../area';
import { tag } from '../xml';

/**
 * The filtered range with the row the format takes for a header, or null
 * when there is no row for it. A range without a header row uses the row
 * above it.
 */
export function filterArea({ top, left, bottom, right, headerRow }: SheetFilter): Area | null {
  return headerRow ? { top, left, bottom, right } : top > 0 ? { top: top - 1, left, bottom, right } : null;
}

/**
 * The `<autoFilter>` element. `display` reads a cell as shown, and `hidden`
 * holds the rows the filter hides: criteria the format cannot say are
 * written as the list of values left visible, which shows the same rows.
 */
export function autoFilter(
  filter: SheetFilter,
  area: Area,
  display: (row: number, col: number) => string,
  hidden: ReadonlySet<number>,
): string {
  const columns = filter.columns.map((column) => filterColumn(filter, column, area, display, hidden));
  return tag('autoFilter', { ref: areaLabel(area) }, columns.join(''));
}

/** One column of {@link autoFilter} with its criteria. */
export function filterColumn(
  filter: SheetFilter,
  column: ColumnFilter,
  area: Area,
  display: (row: number, col: number) => string,
  hidden: ReadonlySet<number>,
): string {
  const criteria = columnCriteria(column) ?? visibleValues(filter, column.col, display, hidden);
  return tag('filterColumn', { colId: column.col - area.left }, criteria);
}

/** The rows the filter of `sheet`, a worksheet of `doc`, hides by the values there now. */
export function filteredRows(doc: RsfDocument, sheet: Worksheet): ReadonlySet<number> {
  if (!sheet.filter || sheet.filter.columns.length === 0) {
    return new Set();
  }
  const now = Date.now();
  return computeHiddenRows(sheet.filter, {
    display: (row, col) => doc.getSheetDisplayValue(sheet.id, row, col),
    number: (row, col) => {
      const value = doc.evaluateInSheet(sheet, row, col);
      return value.type === 'number'
        ? value.value
        : value.type === 'string'
          ? parseFilterNumber(value.value)
          : null;
    },
    today: dateStamp('date', now, timeZoneOffsetMs(now, doc.timezone)),
  });
}

function columnCriteria({ conditions, values, join }: ColumnFilter): string | null {
  if (values !== null) {
    return conditions.length === 0 ? valueList(values) : null;
  }
  const [only] = conditions;
  if (conditions.length === 1) {
    if (only.kind === 'text' && only.op === 'blank') {
      return '<filters blank="1"/>';
    }
    if (only.kind === 'rank') {
      return rank(only);
    }
    if (only.kind === 'date') {
      const type = DYNAMIC[only.op];
      return type === undefined ? null : tag('dynamicFilter', { type });
    }
    if (only.kind === 'number' && only.op === 'numBetween') {
      const [low, high] = [only.value, only.value2 ?? only.value].sort((a, b) => a - b);
      return customFilters('and', [
        ['greaterThanOrEqual', String(low)],
        ['lessThanOrEqual', String(high)],
      ]);
    }
  }
  const written = conditions.map(customFilter);
  return written.length <= 2 && !written.includes(null) ? customFilters(join, written as Custom[]) : null;
}

const valueList = (values: Iterable<string>): string => {
  const all = [...values];
  const shown = all.filter((value) => value !== '').map((val) => tag('filter', { val }));
  return tag('filters', { blank: all.includes('') }, shown.join(''));
};

type Custom = [operator: string, value: string];

const customFilters = (join: 'and' | 'or', filters: readonly Custom[]): string =>
  tag(
    'customFilters',
    { and: join === 'and' && filters.length > 1 },
    filters
      .map(([operator, val]) =>
        tag('customFilter', { operator: operator === 'equal' ? undefined : operator, val }),
      )
      .join(''),
  );

const NUMBER_OPERATORS: Readonly<Partial<Record<FilterNumberOp, string>>> = {
  numEquals: 'equal',
  numNotEquals: 'notEqual',
  numGreater: 'greaterThan',
  numGreaterEq: 'greaterThanOrEqual',
  numLess: 'lessThan',
  numLessEq: 'lessThanOrEqual',
};

/** `*`, `?` and `~` as themselves in a pattern. */
const plain = (text: string): string => text.replace(/[~*?]/g, '~$&');

/** One condition as an operator and a value or pattern, or null when it takes more than that. */
function customFilter(condition: FilterCondition): Custom | null {
  if (condition.kind === 'number') {
    const operator = NUMBER_OPERATORS[condition.op];
    return operator === undefined ? null : [operator, String(condition.value)];
  }
  if (condition.kind !== 'text') {
    return null;
  }
  const { op, value } = condition;
  switch (op) {
    case 'contains':
      return ['equal', `*${plain(value)}*`];
    case 'notContains':
      return ['notEqual', `*${plain(value)}*`];
    case 'equals':
      return ['equal', plain(value)];
    case 'notEquals':
      return ['notEqual', plain(value)];
    case 'beginsWith':
      return ['equal', `${plain(value)}*`];
    case 'endsWith':
      return ['equal', `*${plain(value)}`];
    case 'matches':
      return ['equal', value];
    case 'notMatches':
      return ['notEqual', value];
    case 'notBlank':
      return ['notEqual', ' '];
    case 'blank':
      return null;
  }
}

const DYNAMIC: Readonly<Partial<Record<FilterDateOp, string>>> = {
  today: 'today',
  yesterday: 'yesterday',
  thisMonth: 'thisMonth',
  lastMonth: 'lastMonth',
  thisYear: 'thisYear',
  lastYear: 'lastYear',
};

function rank({ op, count = 10, percent }: Extract<FilterCondition, { kind: 'rank' }>): string {
  return op === 'aboveAverage' || op === 'belowAverage'
    ? tag('dynamicFilter', { type: op })
    : tag('top10', { top: op === 'top' ? undefined : '0', percent, val: count });
}

function visibleValues(
  filter: SheetFilter,
  col: number,
  display: (row: number, col: number) => string,
  hidden: ReadonlySet<number>,
): string {
  const values = new Set<string>();
  for (let row = filterDataTop(filter); row <= filter.bottom; row++) {
    if (!hidden.has(row)) {
      values.add(display(row, col));
    }
  }
  return valueList(values);
}
