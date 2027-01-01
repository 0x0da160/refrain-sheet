// SPDX-License-Identifier: MIT
/**
 * Where each status bar item shows (View > Customize Status Bar…): in the
 * bar, behind the bar's Details button, or not at all, and in what order;
 * and which figure the bar shows for a selected range. Kept in this
 * browser's `localStorage` only, never in a file. Items that are warnings or
 * controls (structure problems, unreadable characters, protection, zoom,
 * Details, full screen) are always in the bar and are not listed.
 */
import { safeStorageGet, safeStorageRemove, safeStorageSet } from '../storage';

const KEY = 'refrain-csv-html.statusItems';
const ORDER_KEY = 'refrain-csv-html.statusOrder';
const AGGREGATE_KEY = 'refrain-csv-html.statusAggregate';

/**
 * The status bar items whose place can be chosen, in their default order.
 * The bar draws them in its three groups (design system D-55): the file
 * (from `kind` to `check`), then the selection (`selection`, `cell`).
 */
export const STATUS_ITEMS = [
  'kind',
  'format',
  'filter',
  'sort',
  'indentation',
  'gridSize',
  'formulas',
  'edits',
  'size',
  'engine',
  'check',
  'selection',
  'cell',
] as const;

export type StatusItemId = (typeof STATUS_ITEMS)[number];

/** In the bar, behind Details, or not shown. */
export type StatusItemPlace = 'bar' | 'details' | 'hidden';

export const STATUS_ITEM_PLACES: readonly StatusItemPlace[] = ['bar', 'details', 'hidden'];

/**
 * Where each item shows until it is moved (design system D-55, D-98): the
 * file's format, the filter and sort, and the selection's figure in the bar;
 * the counts, size and engine behind Details, and the file's kind, which its
 * tab says already. The selected cell is in the name box. `check` opens
 * Check Before Sending (D-111), which leads to all the rest.
 */
const DEFAULT_PLACE: Readonly<Record<StatusItemId, StatusItemPlace>> = {
  kind: 'details',
  format: 'bar',
  filter: 'bar',
  sort: 'bar',
  indentation: 'bar',
  gridSize: 'details',
  formulas: 'details',
  edits: 'details',
  size: 'details',
  engine: 'details',
  check: 'bar',
  selection: 'bar',
  cell: 'hidden',
};

function stored(): Partial<Record<StatusItemId, StatusItemPlace>> {
  const raw = safeStorageGet(KEY);
  if (raw === null) {
    return {};
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return {};
    }
    const out: Partial<Record<StatusItemId, StatusItemPlace>> = {};
    for (const id of STATUS_ITEMS) {
      const place = (value as Record<string, unknown>)[id];
      if (place === 'bar' || place === 'details' || place === 'hidden') {
        out[id] = place;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Where `id` shows: where it was put, or its default place. */
export function getStatusItemPlace(id: StatusItemId): StatusItemPlace {
  return stored()[id] ?? DEFAULT_PLACE[id];
}

export function setStatusItemPlace(id: StatusItemId, place: StatusItemPlace): void {
  const next = stored();
  if (place === DEFAULT_PLACE[id]) {
    delete next[id];
  } else {
    next[id] = place;
  }
  if (Object.keys(next).length === 0) {
    safeStorageRemove(KEY);
  } else {
    safeStorageSet(KEY, JSON.stringify(next));
  }
}

/**
 * Every item in the order the user arranged them (the bar and Details show
 * theirs in this order). Items never placed keep their default position
 * relative to the ones before them; anything unreadable is ignored.
 */
export function getStatusItemOrder(): StatusItemId[] {
  let stored: unknown;
  try {
    stored = JSON.parse(safeStorageGet(ORDER_KEY) ?? 'null');
  } catch {
    stored = null;
  }
  const known = new Set<string>(STATUS_ITEMS);
  const order: StatusItemId[] = [];
  if (Array.isArray(stored)) {
    for (const id of stored) {
      if (typeof id === 'string' && known.has(id) && !order.includes(id as StatusItemId)) {
        order.push(id as StatusItemId);
      }
    }
  }
  // An item missing from the stored order goes right after the item before it in the default order.
  STATUS_ITEMS.forEach((id, index) => {
    if (!order.includes(id)) {
      const before = STATUS_ITEMS.slice(0, index)
        .reverse()
        .find((prev) => order.includes(prev));
      order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
    }
  });
  return order;
}

/** Save the order (`null`: back to the default). */
export function setStatusItemOrder(order: readonly StatusItemId[] | null): void {
  if (order === null || order.join() === STATUS_ITEMS.join()) {
    safeStorageRemove(ORDER_KEY);
  } else {
    safeStorageSet(ORDER_KEY, JSON.stringify(order));
  }
}

/** Every item back in its default place and order (Reset Status Bar). */
export function resetStatusItems(): void {
  safeStorageRemove(KEY);
  safeStorageRemove(ORDER_KEY);
}

/**
 * The figures the bar can show for a selected range, in the order a click
 * on it steps through them (design system D-55). `count` is the cells that
 * are not blank.
 */
const STATUS_AGGREGATES = ['sum', 'average', 'count', 'min', 'max'] as const;

export type StatusAggregate = (typeof STATUS_AGGREGATES)[number];

/** The figure chosen for a selected range; the sum until another is chosen. */
export function getStatusAggregate(): StatusAggregate {
  const value = safeStorageGet(AGGREGATE_KEY);
  return (STATUS_AGGREGATES as readonly string[]).includes(value ?? '') ? (value as StatusAggregate) : 'sum';
}

export function setStatusAggregate(kind: StatusAggregate): void {
  if (kind === 'sum') {
    safeStorageRemove(AGGREGATE_KEY);
  } else {
    safeStorageSet(AGGREGATE_KEY, kind);
  }
}
