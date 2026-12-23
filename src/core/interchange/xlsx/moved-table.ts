// SPDX-License-Identifier: MIT
/**
 * A table once rows and columns of its worksheet changed places. Its columns
 * are listed by name, and the names are the texts in its header row: a new
 * column needs a name, which goes into its header cell too.
 */
import { type Area, areaLabel } from './area';
import { type Axis, AxisMap, pointAfter, type SheetSteps, stretchAfter } from './axis-steps';
import { movedSort } from './moved-sheet-elements';
import { areaIn, attrOf, formulasIn, mapChildren, mapElements, mapTags, type Moves } from './moved-xml';
import { putTogether, takeApart, withAttr } from './raw-xml';
import { escapeXString, numAttr } from './xml';

/** The header cell of a new column of a table, which holds the column's name. */
export interface NewHeader {
  row: number;
  col: number;
  name: string;
}

/** What becomes of a table. */
export interface TablePlan {
  /** Its name in formulas, in lower case. */
  name: string;
  /** Where it is now; null when it is gone with all of its cells. */
  area: Area | null;
  /** Each of its columns, by its place in the list of the file, or -1 with the name of a new one. */
  columns: ReadonlyArray<{ from: number; name: string }>;
  /** The names of the columns that are gone, in lower case. */
  lost: ReadonlySet<string>;
  headers: NewHeader[];
}

const columnTags = (xml: string): string[] =>
  takeApart(takeApart(xml).children.find(({ name }) => name === 'tableColumns')?.xml ?? '<x/>')
    .children.filter(({ name }) => name === 'tableColumn')
    .map(({ xml: own }) => own);

/**
 * Work out what becomes of the table in the part `xml`. `textAt` is what the
 * worksheet shows now, and `usualName` what an unnamed column is called.
 * Null when the table cannot follow: its header or totals would no longer be
 * at its edge, no row would be left for its data, or its columns come from a
 * query.
 */
export function planTable(
  xml: string,
  steps: SheetSteps,
  textAt: (row: number, col: number) => string,
  usualName: string,
): TablePlan | null {
  const { tag } = takeApart(xml);
  const before = areaIn(tag, 'ref');
  const known = columnTags(xml).map((own) => attrOf(own, 'name') ?? '');
  const plan = {
    name: (attrOf(tag, 'displayName') ?? attrOf(tag, 'name') ?? '').toLowerCase(),
    columns: known.map((name, from) => ({ from, name })),
    lost: new Set<string>(),
    headers: [],
  };
  if (!before) {
    return { ...plan, area: null };
  }
  const headerRows = numAttr(attrOf(tag, 'headerRowCount')) ?? 1;
  const totalRows = numAttr(attrOf(tag, 'totalsRowCount')) ?? 0;
  const area = tableAfter(steps, before, headerRows > 0, totalRows > 0);
  if (!area) {
    return { ...plan, area, lost: new Set(known.map((name) => name.toLowerCase())) };
  }
  const down = (row: number): number | null => pointAfter(steps.rows, row, 'rows');
  if (
    (headerRows > 0 && down(before.top) !== area.top) ||
    (totalRows > 0 && down(before.bottom) !== area.bottom) ||
    area.bottom - area.top + 1 <= headerRows + totalRows
  ) {
    return null;
  }
  const map = AxisMap.after(steps.cols);
  const places = Array.from({ length: area.right - area.left + 1 }, (_, i) => {
    const old = map.at(area.left + i);
    return old >= before.left && old < before.left + known.length ? old - before.left : -1;
  });
  const same = places.length === known.length && places.every((from, i) => from === i);
  if (same) {
    return { ...plan, area };
  }
  if (attrOf(tag, 'tableType') === 'queryTable') {
    return null;
  }
  const taken = new Set(places.map((from) => (from < 0 ? '' : known[from].toLowerCase())));
  const headers: NewHeader[] = [];
  const columns = places.map((from, i) => {
    if (from >= 0) {
      return { from, name: known[from] };
    }
    const col = area.left + i;
    const name = freeName(headerRows > 0 ? textAt(area.top, col).trim() : '', usualName, taken);
    if (headerRows > 0) {
      headers.push({ row: area.top, col, name });
    }
    return { from, name };
  });
  const lost = new Set(known.map((name) => name.toLowerCase()).filter((name) => !taken.has(name)));
  return { ...plan, area, columns, lost, headers };
}

type Span = [low: number, high: number];

/** The cells of a table: a row or column moved to another place in it, its edges included, stays in it. */
function tableAfter(steps: SheetSteps, area: Area, hasHeader: boolean, hasTotals: boolean): Area | null {
  /** `before` and `behind` tell whether there is a place in the table before the first and behind the last. */
  const along = (axis: Axis, whole: Span, before: boolean, behind: boolean): Span | null =>
    steps[axis].reduce<Span | null>((span, step) => {
      if (!span) {
        return null;
      }
      const [low, high] = span;
      const stays =
        step.kind === 'move' &&
        step.at >= low &&
        step.at + step.count - 1 <= high &&
        step.to >= (before ? low : low + 1) &&
        step.to <= (behind ? high + 1 : high);
      return stays ? span : stretchAfter([step], low, high, axis);
    }, whole);
  const rows = along('rows', [area.top, area.bottom], !hasHeader, !hasTotals);
  const cols = rows && along('cols', [area.left, area.right], true, true);
  return rows && cols && { top: rows[0], bottom: rows[1], left: cols[0], right: cols[1] };
}

/** `wanted`, or `usual` with a number, as no other column is called; it is taken from then on. */
function freeName(wanted: string, usual: string, taken: Set<string>): string {
  const base = wanted.slice(0, 250);
  let name = base === '' ? `${usual}1` : base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    name = `${base === '' ? usual : base}${n}`;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** The table part `xml` as `plan` says; `area` is where it is now. */
export function movedTable(xml: string, area: Area, { columns }: TablePlan, moves: Moves): string {
  const known = columnTags(xml);
  const same = columns.length === known.length && columns.every(({ from }, i) => from === i);
  const now = formulasIn(
    same ? xml : withColumns(xml, columns, known),
    ['calculatedColumnFormula', 'totalsRowFormula'],
    moves,
  );
  const totalRows = numAttr(attrOf(takeApart(xml).tag, 'totalsRowCount')) ?? 0;
  const filtered = mapElements(
    now,
    new Map([
      [
        'autoFilter',
        (own: string) => tableFilter(own, { ...area, bottom: area.bottom - totalRows }, columns),
      ],
      ['sortState', (own: string) => movedSort(own, moves)],
    ]),
  );
  const ref = areaLabel(area);
  return mapTags(filtered, (name, tag) =>
    name === 'table' && attrOf(tag, 'ref') !== ref ? withAttr(tag, 'ref', ref) : tag,
  );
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

function withColumns(xml: string, columns: TablePlan['columns'], known: readonly string[]): string {
  const ids = known.map((own) => numAttr(attrOf(own, 'id')) ?? 0);
  let next = ids.reduce((most, id) => Math.max(most, id + 1), 1);
  const prefix = /<([\w.-]+:)?tableColumns/.exec(xml)?.[1] ?? '';
  const made = columns.map(({ from, name }) => {
    if (from >= 0) {
      return { name: 'tableColumn', xml: known[from] };
    }
    const text = escapeXString(name).replace(/\n/g, '_x000a_');
    return { name: 'tableColumn', xml: `<${prefix}tableColumn id="${next++}" name="${text}"/>` };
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
