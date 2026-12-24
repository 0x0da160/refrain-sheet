// SPDX-License-Identifier: MIT
/**
 * The elements beside the cells of a worksheet part once rows, columns and
 * worksheets changed places: views, columns, merged cells, filters, rules,
 * hyperlinks, page breaks and the settings later versions of the format added.
 */
import { cellLabel } from '../../../formula';
import { type Area, areaLabel, boxAround, contains, readAreas } from '../area';
import { areaAfter, AxisMap, edgeAfter, pointAfter, type SheetSteps } from '../axis-steps';
import {
  about,
  aboutInside,
  areaIn,
  attrOf,
  formulasIn,
  innerText,
  list,
  listOf,
  mapChildren,
  mapExtensions,
  mapTags,
  type Moves,
  rangesAfter,
  type Rewrite,
  type Shift,
  withFormula,
  withRanges,
} from './xml';
import { anchors } from './drawing';
import { putTogether, takeApart, withAttr } from '../raw-xml';
import { MAX_COL_INDEX } from '../read/sheet';
import { numAttr } from '../xml';

const mergeCell: Rewrite = (xml, moves) => {
  const now = about('ref')(xml, moves);
  const area = now === null ? null : areaIn(now, 'ref');
  return area && (area.top < area.bottom || area.left < area.right) ? now : null;
};

// ----- Rules -----

/**
 * The cells to follow the formulas of a rule for: the first one of all its
 * ranges, and those that can stand in for it, which are the first ones after
 * rows or columns that are gone and the last one.
 */
function anchorShifts({ rows, cols }: SheetSteps, own: readonly Area[], moved: readonly Area[]): Shift[] {
  const [before, after] = [boxAround(own), boxAround(moved)];
  const along = (
    steps: SheetSteps['rows'],
    was: number,
    first: number,
    last: number,
  ): Array<[number, number]> => {
    const map = AxisMap.after(steps);
    const inside = [...map.starts(), last].filter((place) => place > first && place <= last);
    return [first, ...inside].flatMap((place) => {
      const from = map.at(place);
      return from >= 0 ? [[from - was, place - first]] : place === first ? [[0, 0]] : [];
    });
  };
  const downs = along(rows, before.top, after.top, after.bottom);
  const rights = along(cols, before.left, after.left, after.right);
  return [
    ...downs.map(([down, up]): Shift => [down, rights[0][0], up, 0]),
    ...rights.slice(1).map(([right, left]): Shift => [downs[0][0], right, 0, left]),
  ];
}

/** The limit of a scale or an icon can be a formula, which is in an attribute. */
const withLimits = (xml: string, moves: Moves, shifts: readonly Shift[]): string =>
  mapTags(xml, (name, tag) => (name === 'cfvo' ? withFormula(tag, 'val', moves, shifts) : tag));

/**
 * A rule for the cells in its `sqref`, an attribute or, among the later
 * settings, an element. Its formulas are the ones for the first of those cells.
 */
const rule =
  (names: readonly string[]): Rewrite =>
  (xml, moves) => {
    const { steps } = moves;
    const { tag, children } = takeApart(xml);
    const inside = children.find(({ name }) => name === 'sqref');
    const before = inside ? innerText(inside.xml) : (attrOf(tag, 'sqref') ?? '');
    if (readAreas(before).length === 0) {
      return xml;
    }
    const after = rangesAfter(steps, before);
    const now = (inside ? aboutInside : about)('sqref')(xml, moves);
    if (after === null || now === null) {
      return null;
    }
    const shifts = anchorShifts(steps, readAreas(before), readAreas(after));
    return withLimits(formulasIn(now, names, moves, shifts), moves, shifts);
  };

/** `xml` with another start tag, which is written as one of an element with content. */
function putBack(xml: string, tag: string): string {
  const element = takeApart(xml);
  return element.tag === tag ? xml : putTogether({ ...element, tag });
}

// ----- Filters and sorting -----

export const movedSort: Rewrite = (xml, moves) => {
  const now = about('ref')(xml, moves);
  return now && mapChildren(now, (name, own) => (name === 'sortCondition' ? about('ref')(own, moves) : own));
};

/** Whether a filter's own row, the one its buttons are in, is gone or no longer the first. */
export function losesHeader(steps: SheetSteps, area: Area): boolean {
  return pointAfter(steps.rows, area.top, 'rows') !== areaAfter(steps, area)?.top;
}

/**
 * A filter, with its columns, which are counted from its left one. It goes
 * when the row with its buttons does.
 */
export const movedFilter: Rewrite = (xml, moves) => {
  const { steps } = moves;
  const element = takeApart(xml);
  const before = areaIn(element.tag, 'ref');
  if (!before) {
    return xml;
  }
  const after = areaAfter(steps, before);
  if (!after || losesHeader(steps, before)) {
    return null;
  }
  const now = mapChildren(xml, (name, own) => {
    if (name === 'sortState') {
      return movedSort(own, moves);
    }
    const id = /^(?:filterColumn|columnFilter)$/.test(name) ? numAttr(attrOf(own, 'colId')) : null;
    if (id === null) {
      return own;
    }
    const col = pointAfter(steps.cols, before.left + id, 'cols');
    if (col === null || col < after.left || col > after.right) {
      return null;
    }
    return col - after.left === id
      ? own
      : putBack(own, withAttr(takeApart(own).tag, 'colId', col - after.left));
  });
  return areaLabel(after) === areaLabel(before)
    ? now
    : putBack(now, withAttr(element.tag, 'ref', areaLabel(after)));
};

// ----- Columns, page breaks and views -----

/** The settings of columns that stay where they are in the element, by the columns they are for. */
interface ColumnRun {
  xml: string;
  from: number;
  to: number;
}

const columns: Rewrite = (xml, { steps }) => {
  if (steps.cols.length === 0) {
    return xml;
  }
  const { tag, children } = takeApart(xml);
  const known = children.map(({ xml: own }): ColumnRun => {
    const [from, to] = ['min', 'max'].map((name) => (numAttr(attrOf(own, name)) ?? 1) - 1);
    return { xml: own, from, to };
  });
  const map = AxisMap.after(steps.cols);
  const settingsOf = (col: number): string | undefined => {
    const old = map.at(col);
    return known.find(({ from, to }) => from <= old && old <= to)?.xml;
  };
  const runs: ColumnRun[] = [];
  let level: string | undefined;
  for (let col = 0; col <= MAX_COL_INDEX; col++) {
    const own = map.at(col) < 0 ? grouped(level, settingsOf(nextKnown(map, col))) : settingsOf(col);
    level = map.at(col) < 0 ? level : own;
    const last = runs[runs.length - 1];
    if (own !== undefined && last?.xml === own && last.to === col - 1) {
      last.to = col;
    } else if (own !== undefined) {
      runs.push({ xml: own, from: col, to: col });
    }
  }
  const now = runs.map((run) => ({
    name: 'col',
    xml: withAttr(withAttr(run.xml, 'min', run.from + 1), 'max', run.to + 1),
  }));
  return now.length === 0 ? null : putTogether({ tag, children: now });
};

/** The next column from `col` on that the file has. */
function nextKnown(map: AxisMap, col: number): number {
  let at = col;
  while (at <= MAX_COL_INDEX && map.at(at) < 0) at += 1;
  return at;
}

/** The settings of a new column between two of one group, which it belongs to; undefined where it is in none. */
function grouped(before: string | undefined, after: string | undefined): string | undefined {
  const level = (own: string | undefined): number => numAttr(own ? attrOf(own, 'outlineLevel') : null) ?? 0;
  return before !== undefined && level(before) > 0 && level(before) === level(after)
    ? ['style', 'hidden', 'collapsed'].reduce((own, name) => withAttr(own, name, undefined), before)
    : undefined;
}

/** A page break is named by how many rows or columns come before it. */
const pageBreak =
  (axis: 'rows' | 'cols'): Rewrite =>
  (xml, { steps }) => {
    const id = numAttr(attrOf(xml, 'id')) ?? 0;
    const at = edgeAfter(steps[axis], id, axis);
    return at === id ? xml : at === 0 ? null : withAttr(xml, 'id', at);
  };

/** Two page breaks that come to be at one place are one. */
const pageBreaks =
  (axis: 'rows' | 'cols'): Rewrite =>
  (xml, moves) => {
    const now = list('brk', pageBreak(axis))(xml, moves);
    if (now === null || now === xml) {
      return now;
    }
    const seen = new Set<number>();
    const { tag, children } = takeApart(now);
    const kept = children
      .map((child) => ({ ...child, id: numAttr(attrOf(child.xml, 'id')) ?? 0 }))
      .filter(({ id }) => !seen.has(id) && seen.add(id))
      .sort((a, b) => a.id - b.id);
    const manual = kept.filter(({ xml: own }) => attrOf(own, 'man') !== null).length;
    const counted = withAttr(withAttr(tag, 'count', kept.length), 'manualBreakCount', manual);
    return putTogether({ tag: counted, children: kept });
  };

/** What is selected; the cell with the cursor has to be in it. */
function selection(tag: string, { rows, cols }: SheetSteps): string {
  const cursor = areaIn(tag, 'activeCell') ?? { top: 0, left: 0, bottom: 0, right: 0 };
  const row = edgeAfter(rows, cursor.top, 'rows');
  const col = edgeAfter(cols, cursor.left, 'cols');
  if (row === cursor.top && col === cursor.left) {
    return tag;
  }
  const label = cellLabel(row, col);
  const areas = readAreas(rangesAfter({ rows, cols }, attrOf(tag, 'sqref') ?? label) ?? label);
  const at = areas.findIndex((area) => contains(area, row, col));
  const placed = withAttr(withAttr(tag, 'activeCell', label), 'sqref', at < 0 ? label : listOf(areas));
  return attrOf(tag, 'activeCellId') === null ? placed : withAttr(placed, 'activeCellId', Math.max(0, at));
}

const views: Rewrite = (xml, { steps }) =>
  mapTags(xml, (name, tag) => (name === 'selection' ? selection(tag, steps) : tag));

/** Views each user keeps for themselves. */
const customView: Rewrite = (xml, moves) =>
  mapChildren(views(xml, moves) ?? xml, (name, own) => {
    const rewrite = IN_CUSTOM_VIEWS.get(name);
    return rewrite ? rewrite(own, moves) : own;
  });

const IN_CUSTOM_VIEWS: ReadonlyMap<string, Rewrite> = new Map([
  ['rowBreaks', pageBreaks('rows')],
  ['colBreaks', pageBreaks('cols')],
  ['autoFilter', movedFilter],
]);

// ----- Others -----

const scenarios: Rewrite = (xml, { steps }) =>
  mapTags(xml, (name, tag) => {
    const place = name === 'inputCells' ? 'r' : name === 'scenarios' ? 'sqref' : null;
    return place === null ? tag : (withRanges(tag, place, steps) ?? withAttr(tag, place, undefined));
  });

const hyperlink: Rewrite = (xml, moves) => {
  const now = about('ref')(xml, moves);
  // A link to a place that is gone keeps saying where it led.
  const moved = now && withFormula(now, 'location', moves);
  return moved?.includes('#REF!') ? now : moved;
};

const sparklineGroup: Rewrite = (xml, moves) => {
  const sparkline: Rewrite = (own) => {
    const now = aboutInside('sqref')(own, moves);
    return now && formulasIn(now, ['f'], moves);
  };
  const now = mapChildren(xml, (name, own) =>
    name === 'sparklines' ? list('sparkline', sparkline)(own, moves) : formulasIn(own, ['f'], moves),
  );
  return takeApart(now).children.some(({ name }) => name === 'sparklines') ? now : null;
};

/** The settings later versions of the format added, which say the same things in another way. */
const LATER: ReadonlyMap<string, Rewrite> = new Map([
  ['conditionalFormattings', list('conditionalFormatting', rule(['f']))],
  ['dataValidations', list('dataValidation', rule(['f']))],
  ['sparklineGroups', list('sparklineGroup', sparklineGroup)],
  ['ignoredErrors', list('ignoredError', aboutInside('sqref'))],
  ['protectedRanges', list('protectedRange', aboutInside('sqref'))],
]);

const extensions: Rewrite = (xml, moves) => {
  const rewrites = new Map([...LATER].map(([name, rewrite]) => [name, (own: string) => rewrite(own, moves)]));
  return mapExtensions(xml, rewrites);
};

/** What becomes of the elements beside the cells when rows or columns of the worksheet changed places. */
export const SHEET_ELEMENTS: ReadonlyMap<string, Rewrite> = new Map<string, Rewrite>([
  ['sheetViews', views],
  ['cols', columns],
  ['protectedRanges', list('protectedRange', about('sqref'))],
  ['scenarios', scenarios],
  ['autoFilter', movedFilter],
  ['sortState', movedSort],
  ['customSheetViews', list('customSheetView', customView)],
  ['mergeCells', list('mergeCell', mergeCell)],
  ['conditionalFormatting', rule(['formula'])],
  ['dataValidations', list('dataValidation', rule(['formula1', 'formula2']))],
  ['hyperlinks', list('hyperlink', hyperlink)],
  ['rowBreaks', pageBreaks('rows')],
  ['colBreaks', pageBreaks('cols')],
  ['cellWatches', list('cellWatch', about('r'))],
  ['ignoredErrors', list('ignoredError', about('sqref'))],
  ['oleObjects', anchors],
  ['controls', anchors],
  ['AlternateContent', anchors],
  ['extLst', extensions],
]);

/** The same when only another worksheet changed: what formulas name. */
export const FORMULA_ELEMENTS: ReadonlySet<string> = new Set([
  'conditionalFormatting',
  'dataValidations',
  'hyperlinks',
  'controls',
  'AlternateContent',
  'extLst',
]);
