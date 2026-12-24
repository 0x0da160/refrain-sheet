// SPDX-License-Identifier: MIT
/**
 * A table of the file once rows and columns of its worksheet changed places,
 * or the user made it larger, moved it, or typed into its header. Its columns
 * are listed by name, and the names are the texts in its header row: a new
 * column needs a name, which goes into its header cell too.
 */
import { sameRange } from '../../../workbook/range-index';
import { staysInTable } from '../../../workbook/sheet/tables';
import { type Area, areaLabel } from '../area';
import { type Axis, AxisMap, pointAfter, type SheetSteps, stretchAfter } from '../axis-steps';
import type { TableFate } from '../file-refs';
import { columnIndexes } from '../read/formula';
import { movedSort } from './sheet-elements';
import { areaIn, attrOf, formulasIn, mapChildren, mapElements, mapTags, type Moves } from './xml';
import { putTogether, takeApart, withAttr } from '../raw-xml';
import { inAttribute } from '../write/sheet-tables';
import type { TableChange } from '../table-changes';
import { decodeXString, numAttr } from '../xml';

/** A header cell of a table, which holds the name of its column. */
export interface NewHeader {
  row: number;
  col: number;
  name: string;
  /** The column is new, so a blank cell gets its name without a word. */
  isNew?: boolean;
}

/** What becomes of a table. */
export interface TablePlan {
  /** Its name in formulas, in lower case. */
  name: string;
  /** Where it is now; null when it is gone. */
  area: Area | null;
  headerRows: number;
  totalRows: number;
  /** Each of its columns, by its place in the list of the file, or -1 with the name of a new one. */
  columns: ReadonlyArray<{ from: number; name: string }>;
  /** What formulas that name it are to do. */
  fate: TableFate;
  headers: NewHeader[];
}

/** A table as the file has it. */
export interface FileTable {
  /** Its name in formulas, as written and in lower case. */
  title: string;
  name: string;
  area: Area;
  headerRows: number;
  totalRows: number;
  /** The names of its columns. */
  columns: readonly string[];
  /** Its columns come from a query. */
  isQuery: boolean;
}

const columnTags = (xml: string): string[] =>
  takeApart(takeApart(xml).children.find(({ name }) => name === 'tableColumns')?.xml ?? '<x/>')
    .children.filter(({ name }) => name === 'tableColumn')
    .map(({ xml: own }) => own);

/** What the table part `xml` says, or null when it does not say where the table is. */
export function readFileTable(xml: string): FileTable | null {
  const { tag } = takeApart(xml);
  const area = areaIn(tag, 'ref');
  const title = attrOf(tag, 'displayName') ?? attrOf(tag, 'name') ?? '';
  return (
    area && {
      title,
      name: title.toLowerCase(),
      area,
      headerRows: numAttr(attrOf(tag, 'headerRowCount')) ?? 1,
      totalRows: numAttr(attrOf(tag, 'totalsRowCount')) ?? 0,
      columns: columnTags(xml).map((own) => decodeXString(attrOf(own, 'name') ?? '')),
      isQuery: attrOf(tag, 'tableType') === 'queryTable',
    }
  );
}

const lower = (names: readonly string[]): string[] => names.map((name) => name.toLowerCase());

/** The cells of a table after `steps`, null when all of them are gone. */
export const areaOfTable = (table: FileTable, steps: SheetSteps): Area | null =>
  tableAfter(steps, table.area, table.headerRows > 0, table.totalRows > 0);

/** `table` with nothing left of it. */
const goneTable = ({ name, columns, headerRows, totalRows }: FileTable): TablePlan => ({
  ...{ name, headerRows, totalRows, area: null, headers: [], fate: { lost: 'all' } },
  columns: columns.map((column, from) => ({ from, name: column })),
});

/** `table` when only its cells are left of it, on the worksheet formulas know as `sheet`. */
export const looseTable = (table: FileTable, sheet: string): TablePlan => ({
  ...goneTable(table),
  fate: {
    lost: 'all',
    cells: {
      ...{ ...table.area, sheet, headerRows: table.headerRows, totalRows: table.totalRows },
      columns: columnIndexes(table.columns),
    },
  },
});

/** What the worksheet shows now, for the names of columns. */
export interface TableTexts {
  textAt(row: number, col: number): string;
  /** What a column is called that has no name. */
  readonly columnName: string;
}

/**
 * Work out what becomes of `table`. Null when it cannot follow: its header
 * or totals would no longer be at its edge, no row would be left for its
 * data, or its columns come from a query. `change` is what the app has made
 * of it, which says where it is and what rows it has.
 */
export function planTable(
  table: FileTable,
  steps: SheetSteps,
  { textAt, columnName }: TableTexts,
  change?: TableChange,
): TablePlan | null {
  const { name, area: before, columns: known } = table;
  const now = change?.now;
  const area = now
    ? { top: now.top, left: now.left, bottom: now.bottom, right: now.right }
    : areaOfTable(table, steps);
  if (!area) {
    return goneTable(table);
  }
  const headerRows = now ? Number(now.header) : table.headerRows;
  const totalRows = now ? Number(now.totals) : table.totalRows;
  const down = (row: number): number | null => pointAfter(steps.rows, row, 'rows');
  const hadData = before.bottom - before.top + 1 > headerRows + totalRows;
  if (
    (!now &&
      ((headerRows > 0 && down(before.top) !== area.top) ||
        (totalRows > 0 && down(before.bottom) !== area.bottom))) ||
    (hadData && area.bottom - area.top + 1 <= headerRows + totalRows)
  ) {
    return null;
  }
  const { places, isHeaderKept } = columnPlaces(table, area, steps, change);
  const isHeader = headerRows > 0;
  /** Whether the column that is at `i` now goes on being called what it was. */
  const isKept = (from: number, i: number): boolean =>
    from >= 0 && (!isHeader || isHeaderKept(i) || textAt(area.top, area.left + i) === known[from]);
  const kept = places.map(isKept);
  if (table.isQuery && (places.length !== known.length || places.some((from, i) => from !== i || !kept[i]))) {
    return null;
  }
  const taken = new Set(lower(places.filter((_, i) => kept[i]).map((from) => known[from])));
  const headers: NewHeader[] = [];
  const renamed = new Map<string, string>();
  const columns = places.map((from, i) => {
    const col = area.left + i;
    const own = kept[i]
      ? known[from]
      : freeName(isHeader ? textAt(area.top, col) : (known[from] ?? ''), columnName, taken);
    if (isHeader && (!kept[i] || !isHeaderKept(i))) {
      headers.push({ row: area.top, col, name: own, ...(from < 0 ? { isNew: true } : {}) });
    }
    if (from >= 0 && own !== known[from]) {
      renamed.set(known[from].toLowerCase(), own);
    }
    return { from, name: own };
  });
  const left = new Set(
    [
      ...places.filter((from) => from >= 0).map((from) => known[from]),
      ...columns.filter(({ from }) => from < 0).map((column) => column.name),
    ].map((column) => column.toLowerCase()),
  );
  const lost = new Set(lower(known).filter((column) => !left.has(column)));
  return { name, area, headerRows, totalRows, columns, fate: { lost, renamed }, headers };
}

/**
 * Which column of the file each one of `area` is, -1 for a new one, and
 * whether the header cell of one is the same as in the file, with nothing
 * typed into it.
 */
function columnPlaces(
  table: FileTable,
  area: Area,
  steps: SheetSteps,
  change: TableChange | undefined,
): { places: number[]; isHeaderKept: (i: number) => boolean } {
  const { area: before, columns, headerRows } = table;
  const known = change?.known;
  // A table that was moved as it is has the same columns in another place.
  const isWhole =
    known !== undefined &&
    known.bottom - known.top === area.bottom - area.top &&
    known.right - known.left === area.right - area.left;
  const [down, across] = isWhole ? [area.top - known.top, area.left - known.left] : [0, 0];
  const map = AxisMap.after(steps.cols);
  const places = Array.from({ length: area.right - area.left + 1 }, (_, i) => {
    const old = map.at(area.left - across + i);
    return old >= before.left && old < before.left + columns.length ? old - before.left : -1;
  });
  const isSameRow =
    headerRows > 0 && down === 0 && across === 0 && pointAfter(steps.rows, before.top, 'rows') === area.top;
  return {
    places,
    isHeaderKept: (i) => places[i] >= 0 && isSameRow && !change?.isTyped(area.top, area.left + i),
  };
}

type Span = [low: number, high: number];

/** The cells of a table: a row or column moved to another place in it, its edges included, stays in it. */
function tableAfter(steps: SheetSteps, area: Area, hasHeader: boolean, hasTotals: boolean): Area | null {
  const along = (axis: Axis, whole: Span, before: boolean, behind: boolean): Span | null =>
    steps[axis].reduce<Span | null>((span, step) => {
      if (!span) {
        return null;
      }
      const stays = step.kind === 'move' && staysInTable(...span, step, before, behind);
      return stays ? span : stretchAfter([step], ...span, axis);
    }, whole);
  const rows = along('rows', [area.top, area.bottom], !hasHeader, !hasTotals);
  const cols = rows && along('cols', [area.left, area.right], true, true);
  return rows && cols && { top: rows[0], bottom: rows[1], left: cols[0], right: cols[1] };
}

/** `wanted`, or `usual` with a number, as no other column is called; it is taken from then on. */
function freeName(wanted: string, usual: string, taken: Set<string>): string {
  const isBlank = wanted.trim() === '';
  const base = wanted.length > 255 ? wanted.slice(0, 250) : wanted;
  let name = isBlank ? `${usual}1` : base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    name = `${isBlank ? usual : base.slice(0, 250)}${n}`;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** The table part `xml`, which is at `area` now, as `plan` says. */
export function movedTable(xml: string, area: Area, plan: TablePlan, moves: Moves): string {
  const { columns, headerRows, totalRows } = plan;
  const known = columnTags(xml);
  const before = readFileTable(xml);
  const same =
    columns.length === known.length &&
    columns.every(({ from, name }, i) => from === i && name === before?.columns[i]);
  const now = formulasIn(
    same ? xml : withColumns(xml, columns, known, before?.columns ?? []),
    ['calculatedColumnFormula', 'totalsRowFormula'],
    moves,
    undefined,
    before ? [before.area.top + before.headerRows, before.area.left] : undefined,
  );
  const stepped = before && areaOfTable(before, moves.steps);
  const isPut = !stepped || !sameRange(stepped, area);
  const filtered = mapElements(
    now,
    new Map([
      [
        'autoFilter',
        (own: string) =>
          headerRows > 0 ? tableFilter(own, { ...area, bottom: area.bottom - totalRows }, columns) : null,
      ],
      // How the rows were sorted last, which says nothing about rows elsewhere.
      ['sortState', (own: string) => (isPut || headerRows === 0 ? null : movedSort(own, moves))],
    ]),
  );
  const ref = areaLabel(area);
  return mapTags(filtered, (name, tag) => {
    if (name !== 'table') {
      return tag;
    }
    const placed = attrOf(tag, 'ref') === ref ? tag : withAttr(tag, 'ref', ref);
    const headed =
      headerRows === before?.headerRows
        ? placed
        : withAttr(placed, 'headerRowCount', headerRows === 1 ? undefined : headerRows);
    return totalRows === before?.totalRows
      ? headed
      : withAttr(
          withAttr(headed, 'totalsRowCount', totalRows === 0 ? undefined : totalRows),
          'totalsRowShown',
          undefined,
        );
  });
}

/** The filter of a table, which is over its header and data; its columns are counted from the table's first. */
function tableFilter(xml: string, area: Area, columns: TablePlan['columns']): string {
  const now = mapChildren(xml, (name, own) => {
    const id = name === 'filterColumn' ? numAttr(attrOf(own, 'colId')) : null;
    const at = id === null ? -1 : columns.findIndex(({ from }) => from === id);
    if (id === null || at === id) {
      return own;
    }
    return at < 0 ? null : own.replace(/^<[^>]*>/, (tag) => withAttr(tag, 'colId', at));
  });
  return now.replace(/^<[^>]*>/, (tag) =>
    attrOf(tag, 'ref') === areaLabel(area) ? tag : withAttr(tag, 'ref', areaLabel(area)),
  );
}

/** The table part with `columns` in its list; `known` are those of the file, and `names` what they are called. */
function withColumns(
  xml: string,
  columns: TablePlan['columns'],
  known: readonly string[],
  names: readonly string[],
): string {
  const ids = known.map((own) => numAttr(attrOf(own, 'id')) ?? 0);
  let next = ids.reduce((most, id) => Math.max(most, id + 1), 1);
  const prefix = /<([\w.-]+:)?tableColumns/.exec(xml)?.[1] ?? '';
  const made = columns.map(({ from, name }) => {
    if (from < 0) {
      const xml = `<${prefix}tableColumn id="${next++}" name="${inAttribute(name)}"/>`;
      return { name: 'tableColumn', xml };
    }
    const own = known[from];
    return {
      name: 'tableColumn',
      xml: name === names[from] ? own : own.replace(/^<[^>]*>/, (tag) => withColumnName(tag, name)),
    };
  });
  return mapElements(
    xml,
    new Map([
      [
        'tableColumns',
        (own: string) =>
          putTogether({ tag: withAttr(takeApart(own).tag, 'count', made.length), children: made }),
      ],
    ]),
  );
}

/** The tag of a column that is called `name` now. */
const withColumnName = (tag: string, name: string): string =>
  withAttr(tag, 'name', '').replace(/\sname=""/, () => ` name="${inAttribute(name)}"`);
