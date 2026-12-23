// SPDX-License-Identifier: MIT
/**
 * Changes to what stands before the cells of a worksheet part: the color of
 * its tab, whether it is filtered, how it is shown (frozen panes, grid lines, zoom) and the widths of
 * its columns. Each element keeps everything about it that did not change.
 */
import { cellLabel } from '../../formula';
import type { FreezePanes } from '../../workbook/worksheet';
import {
  type ElementSpan,
  placeFor,
  prefixed,
  prefixOf,
  putTogether,
  setChild,
  type Splice,
  takeApart,
  withAttr,
} from './raw-xml';
import { argb } from './styles-write';
import { numAttr, tag, XmlScanner } from './xml';

/** What is to change; a key that is absent stays as the file has it. */
export interface HeadChange {
  /** `#rrggbb`, or null for none. */
  tabColor?: string | null;
  freeze?: FreezePanes | null;
  gridlines?: boolean;
  /** Percent. */
  zoom?: number;
  /** A filter of the worksheet's own hides rows. */
  filtered?: boolean;
  /** Column widths in the format's unit; null is the worksheet's usual one. */
  widths?: ReadonlyMap<number, number | null>;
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
  const { tabColor, freeze, gridlines, zoom, filtered, widths } = change;
  const isPlain = !elements.some(({ name }) => name === 'sheetPr');
  if (tabColor !== undefined || (filtered !== undefined && (filtered || !isPlain))) {
    put('sheetPr', (xml) => {
      const properties = takeApart(xml ?? `<${prefix}sheetPr/>`);
      if (tabColor !== undefined) {
        const color = tabColor === null ? null : tag('tabColor', { rgb: argb(tabColor) });
        setChild(properties, PROPERTIES_ORDER, 'tabColor', color);
      }
      if (filtered !== undefined) {
        properties.tag = withAttr(properties.tag, 'filterMode', filtered ? 1 : undefined);
      }
      return putTogether(properties);
    });
  }
  if (freeze !== undefined || gridlines !== undefined || zoom !== undefined) {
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
  if (widths && widths.size > 0) {
    put('cols', (xml) => columnsWith(xml ?? `<${prefix}cols/>`, widths));
  }
  return splices;
}

function viewWith(xml: string, { freeze, gridlines, zoom }: HeadChange): string {
  const view = takeApart(xml);
  if (gridlines !== undefined) {
    view.tag = withAttr(view.tag, 'showGridLines', gridlines ? undefined : 0);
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

interface Columns {
  from: number;
  to: number;
  /** The setting's tag as the file has it, null for columns it does not mention. */
  xml: string | null;
}

/** `<cols>` with the columns in `widths` (0-based) given theirs and every other setting kept. */
function columnsWith(xml: string, widths: ReadonlyMap<number, number | null>): string {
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
  const out: Array<Columns & { width: number | null | undefined }> = [];
  const add = (from: number, to: number, setting: string | null, width: number | null | undefined): void => {
    const last = out[out.length - 1];
    if (last && last.to === from - 1 && last.xml === setting && last.width === width) {
      last.to = to;
    } else if (setting !== null || (width !== null && width !== undefined)) {
      out.push({ from, to, xml: setting, width });
    }
  };
  const changed = [...widths.keys()].sort((a, b) => a - b);
  let next = 0;
  /** The changed columns before `end` that no setting of the file is about. */
  const addNew = (end: number): void => {
    for (; next < changed.length && changed[next] < end; next++) {
      add(changed[next], changed[next], null, widths.get(changed[next]));
    }
  };
  for (const { from, to, xml: setting } of known) {
    addNew(from);
    let at = from;
    for (; next < changed.length && changed[next] <= to; next++) {
      const column = changed[next];
      if (column > at) add(at, column - 1, setting, undefined);
      add(column, column, setting, widths.get(column));
      at = column + 1;
    }
    if (at <= to) add(at, to, setting, undefined);
  }
  addNew(Infinity);
  list.children = out.map(({ from, to, xml: setting, width }) => {
    let column = takeApart(setting ?? `<${prefix}col/>`).tag;
    column = withAttr(withAttr(column, 'min', from + 1), 'max', to + 1);
    if (width !== undefined) {
      column = withAttr(column, 'bestFit', undefined);
      column = withAttr(column, 'width', width ?? undefined);
      column = withAttr(column, 'customWidth', width === null ? undefined : 1);
    }
    return { name: 'col', xml: `${column.slice(0, -1)}/>` };
  });
  return list.children.length === 0 ? '' : putTogether(list);
}
