// SPDX-License-Identifier: MIT
/**
 * Changes to what stands before the cells of a worksheet part: the color of
 * its tab, whether it is filtered, how it is shown (frozen panes, grid lines,
 * zoom) and its columns, their widths and which are hidden. Each element keeps everything about it that did not change.
 */
import { cellLabel } from '../../../formula';
import type { FreezePanes } from '../../../workbook/worksheet';
import { changedLines, type HiddenChange, hiddenNow } from '../hidden-change';
import { attrOf } from '../move/xml';
import type { LineOutline, Outline } from '../outline';
import {
  childOf,
  type ElementSpan,
  placeFor,
  prefixed,
  prefixOf,
  putTogether,
  setChild,
  type Splice,
  takeApart,
  withAttr,
} from '../raw-xml';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH } from '../sheet/geometry';
import { argb } from '../write/styles';
import { boolAttr, numAttr, tag, XmlScanner } from '../xml';

/** What is to change; a key that is absent stays as the file has it. */
export interface HeadChange {
  /** `#rrggbb`, or null for none. */
  tabColor?: string | null;
  freeze?: FreezePanes | null;
  gridlines?: boolean;
  /** Cells with a 0 show it. */
  zeros?: boolean;
  /** Percent. */
  zoom?: number;
  /** A filter of the worksheet's own hides rows. */
  filtered?: boolean;
  /** Its cells are fitted to a number of pages when it is printed. */
  fitted?: boolean;
  /** Column widths in the format's unit; null is the worksheet's usual one. */
  widths?: ReadonlyMap<number, number | null>;
  hiddenCols?: HiddenChange | null;
  /** The groups of rows and those of columns, null for the ones that stay. */
  outline?: { readonly rows: Outline | null; readonly cols: Outline | null };
}

/** The elements before the cells, in the format's order. */
const HEAD_ORDER = ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData'];
const PROPERTIES_ORDER = ['tabColor', 'outlinePr', 'pageSetUpPr'];
const VIEW_ORDER = ['pane', 'selection', 'pivotSelection', 'extLst'];

/**
 * The splices that make `change` to the part `src`, whose root's start tag
 * ends at `start` and whose elements up to the cells are `elements`.
 */
export function patchHead(
  src: string,
  elements: readonly ElementSpan[],
  start: number,
  prefix: string,
  change: HeadChange,
): Splice[] {
  const splices: Splice[] = [];
  const put = (name: string, make: (xml: string | null) => string): void => {
    const known = elements.find((element) => element.name === name);
    const at = placeFor(name, HEAD_ORDER, elements, start);
    const text = make(known ? src.slice(known.from, known.to) : null);
    splices.push(known ? { from: known.from, to: known.to, text } : { from: at, to: at, text });
  };
  const { tabColor, freeze, gridlines, zeros, zoom, filtered, fitted } = change;
  const { widths = new Map(), hiddenCols = null, outline } = change;
  const isPlain = !elements.some(({ name }) => name === 'sheetPr');
  const sides = [outline?.rows?.buttonBefore, outline?.cols?.buttonBefore];
  const isOther = [filtered, fitted, ...sides].some((own) => own !== undefined && (own || !isPlain));
  if (tabColor !== undefined || isOther) {
    put('sheetPr', (xml) => sheetProperties(xml ?? `<${prefix}sheetPr/>`, change));
  }
  if ([freeze, gridlines, zeros, zoom].some((own) => own !== undefined)) {
    put('sheetViews', (xml) => {
      const views = takeApart(
        xml ?? prefixed('<sheetViews><sheetView workbookViewId="0"/></sheetViews>', prefix),
      );
      const first = views.children.find((child) => child.name === 'sheetView');
      if (first) {
        first.xml = viewWith(first.xml, change);
      }
      return putTogether(views);
    });
  }
  if (outline) {
    const isKnown = elements.some(({ name }) => name === 'sheetFormatPr');
    if (isKnown || outline.rows?.depth || outline.cols?.depth) {
      put('sheetFormatPr', (xml) => {
        let own = xml ?? `<${prefix}sheetFormatPr defaultRowHeight="${DEFAULT_HEIGHT}"/>`;
        if (outline.rows) own = withAttr(own, 'outlineLevelRow', outline.rows.depth || undefined);
        if (outline.cols) own = withAttr(own, 'outlineLevelCol', outline.cols.depth || undefined);
        return own;
      });
    }
  }
  if (widths.size > 0 || hiddenCols || outline?.cols) {
    const format = elements.find(({ name }) => name === 'sheetFormatPr');
    const own = format && attrOf(src.slice(format.from, format.to), 'defaultColWidth');
    const usual = numAttr(own) ?? DEFAULT_WIDTH;
    put('cols', (xml) => columnsWith(xml ?? `<${prefix}cols/>`, usual, widths, hiddenCols, outline?.cols));
  }
  return splices;
}

/** The properties `xml` of a sheet as in `change`: the color of its tab, its groups, and whether it is filtered and fitted to pages. */
export function sheetProperties(xml: string, { tabColor, filtered, fitted, outline }: HeadChange): string {
  const properties = takeApart(xml);
  if (tabColor !== undefined) {
    const color = tabColor === null ? null : tag('tabColor', { rgb: argb(tabColor) });
    setChild(properties, PROPERTIES_ORDER, 'tabColor', color);
  }
  if (filtered !== undefined) {
    properties.tag = withAttr(properties.tag, 'filterMode', filtered ? 1 : undefined);
  }
  if (outline) {
    let own = childOf(properties, 'outlinePr') ?? '<outlinePr/>';
    for (const [name, lines] of [
      ['summaryBelow', outline.rows],
      ['summaryRight', outline.cols],
    ] as const) {
      if (lines) own = withAttr(own, name, lines.buttonBefore ? 0 : undefined);
    }
    setChild(properties, PROPERTIES_ORDER, 'outlinePr', /=/.test(own) ? own : null);
  }
  if (fitted !== undefined) {
    const own = childOf(properties, 'pageSetUpPr') ?? '<pageSetUpPr/>';
    const fit = withAttr(own, 'fitToPage', fitted ? 1 : undefined);
    setChild(properties, PROPERTIES_ORDER, 'pageSetUpPr', /=/.test(fit) ? fit : null);
  }
  return putTogether(properties);
}

function viewWith(xml: string, { freeze, gridlines, zeros, zoom }: HeadChange): string {
  const view = takeApart(xml);
  if (gridlines !== undefined) {
    view.tag = withAttr(view.tag, 'showGridLines', gridlines ? undefined : 0);
  }
  if (zeros !== undefined) {
    view.tag = withAttr(view.tag, 'showZeros', zeros ? undefined : 0);
  }
  if (zoom !== undefined) {
    const percent = zoom === 100 ? undefined : zoom;
    view.tag = withAttr(withAttr(view.tag, 'zoomScale', percent), 'zoomScaleNormal', percent);
  }
  if (freeze !== undefined) {
    // One selection is left, in the pane that scrolls, on the cells the last one was on.
    const selected = view.children.filter((child) => child.name === 'selection').pop();
    const { rows, cols } = freeze ?? { rows: 0, cols: 0 };
    const frozen = rows > 0 || cols > 0;
    const pane = rows > 0 ? (cols > 0 ? 'bottomRight' : 'bottomLeft') : 'topRight';
    const split = {
      xSplit: cols || undefined,
      ySplit: rows || undefined,
      topLeftCell: cellLabel(rows, cols),
      activePane: pane,
      state: 'frozen',
    };
    setChild(view, VIEW_ORDER, 'pane', frozen ? tag('pane', split) : null);
    const known = selected ? takeApart(selected.xml).tag.replace(/^<[^\s/>]+:/, '<') : '<selection>';
    const selection = withAttr(known, 'pane', frozen ? pane : undefined);
    setChild(view, VIEW_ORDER, 'selection', selected || frozen ? `${selection.slice(0, -1)}/>` : null);
    // The rows and columns frozen are counted from the first one shown.
    view.tag = withAttr(view.tag, 'topLeftCell', undefined);
  }
  return putTogether(view);
}

/** What becomes of a column: its width, null being the usual one, whether it is hidden and its groups; undefined: as before. */
interface ColumnChange {
  width: number | null | undefined;
  hidden: boolean | undefined;
  /** The groups it is in, when they are to be written. */
  groups: LineOutline | undefined;
}

const SAME: ColumnChange = { width: undefined, hidden: undefined, groups: undefined };

const sameGroups = (a: LineOutline | undefined, b: LineOutline | undefined): boolean =>
  a === b || (!!a && !!b && a.outlineLevel === b.outlineLevel && a.collapsed === b.collapsed);

interface Columns {
  from: number;
  to: number;
  /** The setting's tag as the file has it, null for columns it does not mention. */
  xml: string | null;
}

/**
 * `<cols>` with the columns in `widths` (0-based), `hidden` and `outline` given
 * theirs and every other setting kept. A changed setting always says a width, if only the
 * `usual` one: without it, some applications show the column with none.
 */
function columnsWith(
  xml: string,
  usual: number,
  widths: ReadonlyMap<number, number | null>,
  hidden: HiddenChange | null,
  outline: Outline | null = null,
): string {
  const list = takeApart(xml);
  const known = list.children
    .flatMap((column): Columns[] => {
      const scan = new XmlScanner(column.xml);
      const [from, to] = scan.next() ? [numAttr(scan.attr('min')), numAttr(scan.attr('max'))] : [null, null];
      return column.name === 'col' && from !== null && to !== null
        ? [{ from: from - 1, to: to - 1, xml: column.xml }]
        : [];
    })
    .sort((a, b) => a.from - b.from);
  const prefix = prefixOf(list.tag);
  const out: Array<Columns & ColumnChange> = [];
  const add = (from: number, to: number, setting: string | null, change: ColumnChange): void => {
    const last = out[out.length - 1];
    if (
      last?.to === from - 1 &&
      last.xml === setting &&
      last.width === change.width &&
      last.hidden === change.hidden &&
      sameGroups(last.groups, change.groups)
    ) {
      last.to = to;
    } else if (setting !== null || typeof change.width === 'number' || change.hidden || change.groups) {
      out.push({ from, to, xml: setting, ...change });
    }
  };
  const grouped = outline ? groupedColumns(known, outline) : new Set<number>();
  const changed = [...new Set([...widths.keys(), ...changedLines(hidden), ...grouped])].sort((a, b) => a - b);
  const changeOf = (col: number): ColumnChange => ({
    width: widths.get(col),
    hidden: hiddenNow(hidden, col),
    groups: outline && grouped.has(col) ? outline.at(col) : undefined,
  });
  let next = 0;
  /** The changed columns before `end` that no setting of the file is about. */
  const addNew = (end: number): void => {
    for (; next < changed.length && changed[next] < end; next++) {
      add(changed[next], changed[next], null, changeOf(changed[next]));
    }
  };
  for (const { from, to, xml: setting } of known) {
    addNew(from);
    let at = from;
    for (; next < changed.length && changed[next] <= to; next++) {
      const column = changed[next];
      if (column > at) add(at, column - 1, setting, SAME);
      add(column, column, setting, changeOf(column));
      at = column + 1;
    }
    if (at <= to) add(at, to, setting, SAME);
  }
  addNew(Infinity);
  const columns = out.map(({ from, to, xml: setting, width, hidden: hides, groups }) => {
    let column = takeApart(setting ?? `<${prefix}col/>`).tag;
    column = withAttr(withAttr(column, 'min', from + 1), 'max', to + 1);
    if (hides !== undefined) {
      column = withHidden(column, hides, 'width', 'customWidth');
    }
    if (outline && groups) {
      column = withOutline(column, from, outline);
    }
    if (width !== undefined) {
      column = withAttr(column, 'bestFit', undefined);
      column = withAttr(column, 'width', width ?? undefined);
      column = withAttr(column, 'customWidth', width === null ? undefined : 1);
    }
    const isChanged = hides !== undefined || width !== undefined || groups !== undefined;
    if (isChanged && saysMore(column) && !attrOf(column, 'width')) {
      column = withAttr(column, 'width', usual);
    }
    return { name: 'col', xml: `${column.slice(0, -1)}/>` };
  });
  list.children = columns.filter(({ xml: column }) => saysMore(column));
  return list.children.length === 0 ? '' : putTogether(list);
}

/** The columns whose groups are to be written: those that are in one, and those the file has in one. */
function groupedColumns(known: readonly Columns[], outline: Outline): ReadonlySet<number> {
  const columns = new Set(outline.lines());
  for (const { from, to, xml } of known) {
    const isGrouped =
      xml !== null && ['outlineLevel', 'collapsed'].some((name) => attrOf(xml, name) !== null);
    for (let col = from; isGrouped && col <= Math.min(to, outline.size); col++) columns.add(col);
  }
  return columns;
}

/**
 * The tag of a row or of columns in the groups that `line` is in now. Past the
 * worksheet's size in the app the file's own stay, but for the mark of a group
 * that ends there.
 */
export function withOutline(tag: string, line: number, outline: Outline): string {
  if (line > outline.size) {
    return tag;
  }
  const { outlineLevel, collapsed } = outline.at(line);
  const marked = withAttr(tag, 'collapsed', collapsed ? 1 : undefined);
  return line === outline.size ? marked : withAttr(marked, 'outlineLevel', outlineLevel);
}

/** Whether a setting is about more than which columns it is for. */
function saysMore(column: string): boolean {
  const scan = new XmlScanner(column);
  return scan.next() && Object.keys(scan.allAttrs()).some((name) => name !== 'min' && name !== 'max');
}

/**
 * The tag of a row or of columns, hidden or shown. A `size` of 0 hides them
 * too, so to be shown they get the usual one.
 */
export function withHidden(tag: string, hidden: boolean, size: string, custom: string): string {
  if (boolAttr(attrOf(tag, 'hidden')) !== hidden) {
    tag = withAttr(tag, 'hidden', hidden ? 1 : undefined);
  }
  const isFlat = !hidden && numAttr(attrOf(tag, size)) === 0;
  return isFlat ? withAttr(withAttr(tag, size, undefined), custom, undefined) : tag;
}
