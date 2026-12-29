// SPDX-License-Identifier: MIT
/**
 * Changes to the filter of a worksheet in its `.xlsx` file. The app has one
 * filter for a worksheet, which is the worksheet's own in the file or, where
 * it has none, that of its first table with one. The criteria of columns that
 * did not change stay as the file writes them.
 */
import type { ColumnFilter, SheetFilter } from '../../../workbook/filter';
import type { RsfDocument } from '../../../rsf/document';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, areaLabel, areasEqual, clipArea, LAST_ROW, overlaps } from '../area';
import { daysOn, serialIn1904 } from '../days-1904';
import { filterArea, filterColumn, filteredRows } from '../write/filter';
import { areaIn, attrOf, mapElements, onTag } from '../move/xml';
import type { PackagePatch } from './package';
import { prefixed, prefixOf, putTogether, type RawElement, takeApart, withAttr } from '../raw-xml';
import type { FilteredRows } from '../hidden-change';
import { MAX_COL_INDEX } from '../read/sheet';
import type { SheetTail } from '../sheet/tail';
import { numAttr } from '../xml';

export interface FilterContext {
  patch: PackagePatch;
  /** The worksheet part, and the prefix of its elements. */
  path: string;
  prefix: string;
  doc: RsfDocument;
  sheet: Worksheet;
  /** The file counts its days from 1904. */
  date1904: boolean;
}

/** What another filter asks of the rest of the worksheet. */
export interface FilterEffect {
  rows: FilteredRows;
  /** The range of the worksheet's own filter, null when it has none, undefined when it never had. */
  own?: Area | null;
  /** That one has criteria. */
  filtered: boolean;
}

interface Table {
  part: string;
  prefix: string;
  whole: Area;
  /** The cells a filter of it is for, all but its totals; null when it has no header to filter by. */
  area: Area | null;
  /** Its filter as the file writes it; null when it has no buttons to filter by. */
  filter: string | null;
}

type Child = RawElement['children'][number];
const isColumn = ({ name }: Child): boolean => name === 'filterColumn';
const hasCriteria = (child: Child): boolean =>
  isColumn(child) && takeApart(child.xml).children.some(({ name }) => name !== 'extLst');
const isButton = (child: Child): boolean => isColumn(child) && !hasCriteria(child);

/** The filter of the file that the app has read as the worksheet's. */
interface Known {
  xml: string;
  area: Area | null;
  /** The table it is the one of; null when it is the worksheet's own. */
  table: Table | null;
  /** It has criteria, so the rows hidden there are the ones it hides. */
  hides: boolean;
}

function knownFilter(tail: SheetTail, tables: readonly Table[]): Known | null {
  const [own] = tail.all('autoFilter');
  const table = own === undefined ? (tables.find(({ filter }) => filter !== null) ?? null) : null;
  const xml = own ?? table?.filter;
  return xml
    ? { xml, area: areaIn(xml, 'ref'), table, hides: takeApart(xml).children.some(hasCriteria) }
    : null;
}

/** Where a filter goes: into the one there is, into that of a table, or else on the worksheet itself. */
interface Place {
  area: Area;
  table: Table | null;
  isKnown: boolean;
}

/** The place for a filter of the cells `area`, `before` of the file's, or null when the format has none. */
function placeFor(
  area: Area,
  before: Area | null,
  known: Known | null,
  tables: readonly Table[],
  { rowCount, columnCount }: Worksheet,
): Place | null {
  // The one of the file may go on past the worksheet of the app.
  const isAt = (place: Area | null): place is Area => {
    const own = place && clipArea(place, rowCount, columnCount);
    return own !== null && areasEqual(own, area);
  };
  const over = tables.find((table) => isAt(table.area)) ?? null;
  if (known?.area && (isAt(known.area) || (before && areasEqual(before, area)))) {
    // The worksheet's own becomes that of a table which is new over the same cells.
    return { area: known.area, table: known.table ?? over, isKnown: true };
  }
  if (over?.area) {
    return { area: over.area, table: over, isKnown: false };
  }
  // A worksheet's own filter is never over a table.
  const isFree = !tables.some(({ whole }) => overlaps(whole, area));
  return isFree && area.bottom <= LAST_ROW && area.right <= MAX_COL_INDEX
    ? { area, table: null, isKnown: false }
    : null;
}

/**
 * Have the file filter the worksheet as the app does. `before` is the filter
 * the app had for the file's, null when that is not known. Returns null, with
 * nothing changed, when the format cannot have the filter where it is.
 */
export function patchFilter(
  tail: SheetTail,
  before: SheetFilter | null,
  { patch, path, prefix, doc, sheet, date1904 }: FilterContext,
): FilterEffect | null {
  const { filter } = sheet;
  const pack = patch.view();
  const tables = pack.partsOfType(path, 'table').flatMap((part) => readTable(part, pack.text(part)));
  const known = knownFilter(tail, tables);
  const area = filter && filterArea(filter);
  const place = area && placeFor(area, before && filterArea(before), known, tables, sheet);
  if (filter && !place) {
    return null;
  }
  const table = place?.table ?? null;
  const hidden = filteredRows(doc, sheet);
  const daysIn = date1904 ? daysOn(sheet) : undefined;
  const element =
    filter &&
    place &&
    filterElement(filter, place, { prefix, known, before, hidden, daysIn }, (row, col) =>
      doc.getSheetDisplayValue(sheet.id, row, col),
    );
  if (known?.table && known.table !== table) {
    // The table keeps its buttons when it is another range that is filtered now.
    setTableFilter(patch, known.table, filter && withoutCriteria(known.xml));
  }
  if (table) {
    setTableFilter(patch, table, element);
  }
  const own = table ? null : place;
  tail.set('autoFilter', own && element ? [element] : []);
  return {
    rows: {
      hidden,
      before: known?.hides && known.area ? { from: known.area.top + 1, to: known.area.bottom } : null,
    },
    own: own?.area ?? (known && !known.table ? null : undefined),
    filtered: own !== null && filter !== null && filter.columns.length > 0,
  };
}

/** `filter` as the element for `place`: the one the file has, with other criteria, or a new one. */
function filterElement(
  filter: SheetFilter,
  { area, table, isKnown }: Place,
  file: {
    prefix: string;
    known: Known | null;
    before: SheetFilter | null;
    hidden: ReadonlySet<number>;
    daysIn: ((area: Area) => boolean) | undefined;
  },
  display: (row: number, col: number) => string,
): string {
  const prefix = table?.prefix ?? file.prefix;
  const own = isKnown ? file.known?.xml : withoutCriteria(table?.filter ?? null);
  const before = isKnown ? file.before : null;
  const { tag, children } = takeApart(own ?? `<${prefix}autoFilter/>`);
  const idOf = (xml: string): number => numAttr(attrOf(xml, 'colId')) ?? 0;
  const written = new Map(children.filter(isColumn).map(({ xml }) => [idOf(xml), xml]));
  // One without criteria says that its column has no button.
  const columns = new Map(children.filter(isButton).map(({ xml }) => [idOf(xml), xml]));
  for (const column of filter.columns) {
    const id = column.col - area.left;
    const kept = isUnchanged(before, filter, column) ? written.get(id) : undefined;
    const isOfDays = file.daysIn?.({ ...area, left: column.col, right: column.col }) === true;
    const own = isOfDays ? columnIn1904(column) : column;
    columns.set(id, kept ?? prefixed(filterColumn(filter, own, area, display, file.hidden), prefix));
  }
  const list = [...columns].sort(([a], [b]) => a - b).map(([, xml]) => ({ name: 'filterColumn', xml }));
  return putTogether({
    tag: withAttr(tag, 'ref', areaLabel(area)),
    children: [...list, ...children.filter((child) => !isColumn(child))],
  });
}

const isUnchanged = (before: SheetFilter | null, now: SheetFilter, column: ColumnFilter): boolean => {
  const known = before?.columns.find(({ col }) => col === column.col);
  return (
    before?.left === now.left && before.top === now.top && JSON.stringify(known) === JSON.stringify(column)
  );
};

/** A column of days with the ones that are compared with as a file has them that counts from 1904. */
const columnIn1904 = (column: ColumnFilter): ColumnFilter => ({
  ...column,
  conditions: column.conditions.map((own) =>
    own.kind === 'number'
      ? {
          ...own,
          value: serialIn1904(own.value),
          ...(own.value2 === undefined ? {} : { value2: serialIn1904(own.value2) }),
        }
      : own,
  ),
});

/** The buttons of a filter that hides nothing, in no order. */
function withoutCriteria(xml: string | null): string | null {
  const { tag, children } = takeApart(xml ?? '<autoFilter/>');
  return xml && putTogether({ tag, children: children.filter(isButton) });
}

function readTable(part: string, xml: string | null): Table[] {
  const { tag, children } = takeApart(xml ?? '<table/>');
  const whole = areaIn(tag, 'ref');
  const count = (name: string, usual: number): number => numAttr(attrOf(tag, name)) ?? usual;
  if (!whole) {
    return [];
  }
  const area = { ...whole, bottom: whole.bottom - count('totalsRowCount', 0) };
  return [
    {
      part,
      prefix: prefixOf(tag),
      whole,
      area: count('headerRowCount', 1) > 0 ? area : null,
      filter: children.find(({ name }) => name === 'autoFilter')?.xml ?? null,
    },
  ];
}

/** Give a table the filter `xml`, which stands before everything else in it. */
function setTableFilter(patch: PackagePatch, { part, filter }: Table, xml: string | null): void {
  patch.edit(part, (table) =>
    filter === null
      ? onTag(table, (tag) => tag + (xml ?? ''))
      : mapElements(table, new Map([['autoFilter', () => xml]])),
  );
}
