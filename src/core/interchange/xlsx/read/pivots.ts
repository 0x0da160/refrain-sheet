// SPDX-License-Identifier: MIT
/**
 * What the cells of the file's pivot tables are about
 * (`src/core/pivot/block.ts`): the items of each row and column of values,
 * which the pivot table lists by their places in lists of its fields and of its
 * cache.
 */
import {
  type PivotBlock,
  type PivotItem,
  type PivotLine,
  type PivotNames,
  tidyPivotBlocks,
} from '../../../pivot/block';
import { readArea } from '../area';
import type { XlsxPackage } from '../package';
import type { LoadedSheet } from './features';
import { isoSerial } from './sheet';
import { boolAttr, child, childrenOf, decodeXString, descend, numAttr, type XmlNode } from '../xml';

/** The field that stands for the values, where they are put side by side. */
const VALUES = -2;
/** Parts of a date that go by their number too: the first item is for what is before the first date. */
const NUMBERED = new Set(['days', 'months', 'quarters']);

interface Field {
  readonly names: PivotNames;
  readonly items: readonly XmlNode[];
  /** The item that one of {@link items} stands for. */
  itemAt(index: number): PivotItem | null;
  /** Whether a group shows its subtotal in the row of its name. */
  readonly isTotalOnTop: boolean;
}

/** Have `sheet` know what the cells of its pivot tables are about. */
export function addPivotBlocks(
  pack: XlsxPackage,
  { sheet, source }: Pick<LoadedSheet, 'sheet' | 'source'>,
): void {
  const blocks = pack.partsOfType(source.path, 'pivottable').flatMap((part) => {
    const [table, from] = [pack.xml(part), pack.partOfType(part, 'pivotcachedefinition')];
    const cache = from === null ? null : pack.xml(from);
    return (table && cache && blockOf(table, fieldsOf(table, cache))) ?? [];
  });
  sheet.pivotBlocks = tidyPivotBlocks(blocks, sheet.rowCount, sheet.columnCount);
}

function fieldsOf(table: XmlNode, cache: XmlNode): Field[] {
  const cached = childrenOf(child(cache, 'cacheFields'), 'cacheField');
  return childrenOf(child(table, 'pivotFields'), 'pivotField').map(({ attrs, children }, i): Field => {
    const own = cached[i];
    const items = childrenOf(
      children.find(({ name }) => name === 'items'),
      'item',
    );
    const groups = descend(own, 'fieldGroup', 'groupItems');
    const isNumbered = NUMBERED.has(descend(own, 'fieldGroup', 'rangePr')?.attrs.groupBy ?? '');
    const shared = (groups ?? child(own, 'sharedItems'))?.children ?? [];
    return {
      names: [
        ...new Set([attrs.name, own?.attrs.name].filter((name) => name !== undefined).map(decodeXString)),
      ],
      items,
      itemAt: (index) => {
        const item = items[index];
        const place = numAttr(item?.attrs.x);
        const stored = place === null ? undefined : shared[place];
        if (!item || !stored) {
          return null;
        }
        const value = item.attrs.n === undefined ? valueOf(stored) : decodeXString(item.attrs.n);
        return isNumbered && typeof value === 'string' ? [value, place!] : value;
      },
      isTotalOnTop:
        boolAttr(attrs.defaultSubtotal, true) &&
        boolAttr(attrs.subtotalTop, true) &&
        boolAttr(attrs.outline, true),
    };
  });
}

/** An item as the cache keeps it. */
function valueOf({ name, attrs }: XmlNode): PivotItem {
  const text = decodeXString(attrs.v ?? '');
  switch (name) {
    case 'n':
      return numAttr(text) ?? text;
    case 'd':
      return isoSerial(text, false) ?? text;
    case 'b':
      return boolAttr(text) ? 'TRUE' : 'FALSE';
    default:
      return text;
  }
}

function blockOf(table: XmlNode, fields: readonly Field[]): PivotBlock | null {
  const { attrs = {} } = child(table, 'location') ?? {};
  const area = readArea(attrs.ref);
  if (!area) {
    return null;
  }
  const values = childrenOf(child(table, 'dataFields'), 'dataField').map(({ attrs: { name, fld } }) => {
    const own = fields[numAttr(fld) ?? -1]?.names ?? [];
    return [...new Set([...(name === undefined ? [] : [decodeXString(name)]), ...own])];
  });
  const side = (
    fieldList: string,
    itemList: string,
    first: number,
    count: number,
  ): { names: PivotNames[]; lines: Array<PivotLine | null> } => {
    const used = childrenOf(child(table, fieldList), 'field').map(({ attrs: { x } }) => numAttr(x) ?? 0);
    const lines = new Array<PivotLine | null>(count).fill(null);
    let places: number[] = [];
    childrenOf(child(table, itemList), 'i').forEach((item, i) => {
      places = [
        ...places.slice(0, numAttr(item.attrs.r) ?? 0),
        ...childrenOf(item, 'x').map(({ attrs: { v } }) => numAttr(v) ?? 0),
      ];
      if (first + i < count) {
        lines[first + i] = lineOf(item, used, places, fields);
      }
    });
    return { names: used.filter((x) => x !== VALUES).map((x) => fields[x]?.names ?? []), lines };
  };
  const { top, left, bottom, right } = area;
  const rows = side('rowFields', 'rowItems', numAttr(attrs.firstDataRow) ?? 1, bottom - top + 1);
  const columns = side('colFields', 'colItems', numAttr(attrs.firstDataCol) ?? 1, right - left + 1);
  return {
    ...area,
    values,
    rowFields: rows.names,
    columnFields: columns.names,
    ...{ rows: rows.lines, columns: columns.lines },
  };
}

/**
 * What a row or a column of values is about: `used` are the fields on that
 * side, and `places` which of the items of each it has. Null for one that has
 * no values, as the row with the name of a group whose subtotal is below it.
 */
function lineOf(
  { attrs }: XmlNode,
  used: readonly number[],
  places: readonly number[],
  fields: readonly Field[],
): PivotLine | null {
  const { t: kind = 'data' } = attrs;
  const depth = Math.min(places.length, used.length);
  const last = used[depth - 1];
  if (kind === 'data' && depth < used.length) {
    const group = fields[last];
    const isClosed = group && !boolAttr(group.items[places[depth - 1]]?.attrs.sd, true);
    if (!isClosed && !group?.isTotalOnTop) {
      return null;
    }
  } else if (!['data', 'default', 'grand'].includes(kind)) {
    return null; // a total of another kind, or an empty row
  }
  const items: PivotItem[] = [];
  for (let i = 0; i < depth && kind !== 'grand'; i++) {
    if (used[i] !== VALUES) {
      const item = fields[used[i]]?.itemAt(places[i]) ?? null;
      if (item === null) {
        return null;
      }
      items.push(item);
    }
  }
  const at = used.indexOf(VALUES);
  if (at < 0) {
    return { items };
  }
  return { items, value: (kind !== 'grand' && at < depth ? places[at] : null) ?? numAttr(attrs.i) ?? 0 };
}
