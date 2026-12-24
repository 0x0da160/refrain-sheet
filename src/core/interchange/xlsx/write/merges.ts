// SPDX-License-Identifier: MIT
/**
 * Merged cells written into an `.xlsx` file: all of them into a new worksheet
 * part, and the ones the user changed into one the file has, where the others
 * stay as they are, also those that go on past the worksheet's edges in the app.
 */
import { mergeIndex, type MergedRange } from '../../../workbook/merged-cells';
import type { Worksheet } from '../../../workbook/worksheet';
import {
  type Area,
  areaLabel,
  cellCount,
  clipArea,
  isPartOnSheet,
  LAST_ROW,
  overlaps,
  readArea,
} from '../area';
import { attrOf } from '../move/xml';
import { prefixed, putTogether, takeApart, withAttr } from '../raw-xml';
import { MAX_COL_INDEX } from '../read/sheet';
import type { SheetTail } from '../sheet/tail';
import { attrs } from '../xml';

const mergeCell = (area: Area): string => `<mergeCell${attrs({ ref: areaLabel(area) })}/>`;

/** The part of `block` the format has cells for, null when that is one cell or none. */
function inFormat(block: MergedRange): Area | null {
  const area = clipArea(block, LAST_ROW + 1, MAX_COL_INDEX + 1);
  return area && cellCount(area) > 1 ? area : null;
}

/** The merged cells of a new worksheet part. */
export function mergeCells(merges: readonly MergedRange[]): string {
  const areas = merges.flatMap((block) => inFormat(block) ?? []);
  return areas.length === 0
    ? ''
    : `<mergeCells${attrs({ count: areas.length })}>${areas.map(mergeCell).join('')}</mergeCells>`;
}

/** Whether the app shows nothing merged for `area`: it has at most one cell of it. */
function isUnseen(area: Area, { rowCount, columnCount }: Worksheet): boolean {
  const shown = clipArea(area, rowCount, columnCount);
  return shown === null || cellCount(shown) === 1;
}

/**
 * Have the part hold the merged cells of `sheet`, and return where they are
 * in it now. The format has none over `tables`, so `lose` is told of those.
 */
export function patchMerges(
  tail: SheetTail,
  prefix: string,
  sheet: Worksheet,
  tables: readonly Area[],
  lose: (block: Area) => void,
): Area[] {
  const merges = mergeIndex(sheet.merges);
  const kept = new Set<MergedRange>();
  const areas: Area[] = [];
  const lists = tail.all('mergeCells').map(takeApart);
  const children = lists
    .flatMap((list) => list.children)
    .filter(({ name, xml }) => {
      const area = name === 'mergeCell' ? readArea(attrOf(xml, 'ref') ?? undefined) : null;
      if (!area) {
        return false;
      }
      const own = merges.at(area.top, area.left);
      const stays = own
        ? !kept.has(own) && isPartOnSheet(own, area, sheet.rowCount, sheet.columnCount)
        : isUnseen(area, sheet) && !merges.ranges.some((block) => overlaps(block, area));
      if (stays) {
        areas.push(area);
      }
      if (stays && own) {
        kept.add(own);
      }
      return stays;
    });
  for (const block of merges.ranges) {
    const area = kept.has(block) ? null : inFormat(block);
    if (area && tables.some((table) => overlaps(table, area))) {
      lose(area);
    } else if (area) {
      areas.push(area);
      children.push({ name: 'mergeCell', xml: prefixed(mergeCell(area), prefix) });
    }
  }
  const tag = withAttr(lists[0]?.tag ?? prefixed('<mergeCells>', prefix), 'count', children.length);
  tail.set('mergeCells', children.length === 0 ? [] : [putTogether({ tag, children })]);
  return areas;
}
