// SPDX-License-Identifier: MIT
/**
 * Changes to the sparklines of a worksheet in its `.xlsx` file. Those that
 * are still as the file has them stay in their group with all it says of
 * them, the others go, and new ones are written as in a new file
 * (`./write.ts`).
 */
import { sameValue } from '../../../workbook/rules/area';
import { findSparkline, type SheetSparklines, type Sparklines } from '../../../workbook/sparkline/rule';
import { sourceCells, sourceFormula } from '../../../workbook/sparkline/source';
import type { Worksheet } from '../../../workbook/worksheet';
import type { Area } from '../area';
import { mapElements, mapExtensions, mapList } from '../move/xml';
import { withEntries } from '../sheet/extensions';
import type { SheetTail } from '../sheet/tail';
import { parseXml } from '../xml';
import { cellsOf, type FileSparkline, type GroupLook, readLook, type SparklineSource } from './read';
import {
  LATER_SPARKLINES,
  laterSparklines,
  NAMESPACES,
  sparklineGroups,
  type SparklineTarget,
} from './write';

export interface SparklinesContext {
  prefix: string;
  source: SparklineSource;
  sheetName: SparklineTarget['sheetName'];
}

const key = (row: number, col: number): string => `${row},${col}`;

function lookOf(own: Sparklines): GroupLook {
  const { kind, color, width, marks, axis, blanks, min, max, dates, withHidden, reverse } = own;
  return { kind, color, width, marks, axis, blanks, min, max, dates, withHidden, reverse };
}

/** The entry of `now` that says of a sparkline of the file what that does, or null. */
function sameIn(
  now: SheetSparklines,
  { row, col, source }: FileSparkline,
  look: GroupLook,
): Sparklines | null {
  const own = findSparkline(now, row, col);
  const cells = own && sourceCells(own, own.source, row, col);
  const isSame = (cells && sourceFormula(cells)) === (source && sourceFormula(source));
  return own && isSame && sameValue(lookOf(own), look) ? own : null;
}

/** Have the worksheet part that ends in `tail` hold the sparklines of `sheet`; `lost` is told of those that cannot be written. */
export function patchSparklines(
  tail: SheetTail,
  sheet: Worksheet,
  { prefix, source, sheetName }: SparklinesContext,
  lost: (area: Area) => void,
): void {
  const now = sheet.sparklines;
  const lists = tail.all('extLst');
  /** The groups as `rewrite` gives them back, null for one that is gone. */
  const visit = (rewrite: (group: string) => string | null): string[] =>
    lists.flatMap(
      (list) =>
        mapExtensions(
          list,
          new Map([['sparklineGroups', (own) => mapList(own, 'sparklineGroup', rewrite)]]),
        ) ?? [],
    );
  const stays = new Map<string, Sparklines>();
  /** Entries whose cells all share a limit, and are not all in one group as they are. */
  const parted = new Set<Sparklines>();
  const inGroup = new Map<Sparklines, number>();
  let groups = 0;
  visit((xml) => {
    const node = parseXml(xml);
    const look = node && readLook(node, source);
    for (const cell of look ? cellsOf(node, source) : []) {
      const own = stays.has(key(cell.row, cell.col)) ? null : sameIn(now, cell, look!);
      if (own) {
        stays.set(key(cell.row, cell.col), own);
        if ((inGroup.get(own) ?? groups) !== groups) parted.add(own);
        inGroup.set(own, groups);
      }
    }
    groups += 1;
    return xml;
  });
  for (const own of new Set(stays.values())) {
    const isShared = own.min === 'same' || own.max === 'same';
    if (!isShared) parted.delete(own);
    else if (!isWhole(now, own, stays)) parted.add(own);
  }
  const isKept = (row: number, col: number): boolean => {
    const own = stays.get(key(row, col));
    return own !== undefined && !parted.has(own);
  };
  const seen = new Set<string>();
  const kept = visit((xml) => {
    const one = (own: string): string | null => {
      const [cell] = cellsOf(parseXml(`<g><sparklines>${own}</sparklines></g>`)!, source);
      if (!cell) {
        return own;
      }
      const at = key(cell.row, cell.col);
      // One the app has nothing of stays while its cell has no other.
      const stay = isKept(cell.row, cell.col)
        ? !seen.has(at)
        : cell.source === null && !findSparkline(now, cell.row, cell.col);
      seen.add(at);
      return stay ? own : null;
    };
    let isEmpty = false;
    const left = mapElements(
      xml,
      new Map([
        [
          'sparklines',
          (own) => {
            const rest = mapList(own, 'sparkline', one);
            isEmpty = rest === null;
            return rest;
          },
        ],
      ]),
    );
    return isEmpty ? null : left;
  });
  const target = { sheet: sheet.name, sheetName };
  const made = sparklineGroups(now, target, lost, (_, row, col) => !isKept(row, col));
  const entries = made.map((xml) => ({
    name: 'sparklineGroup',
    xml: xml.replace('<x14:sparklineGroup', `<x14:sparklineGroup ${NAMESPACES}`),
  }));
  const place = { uri: LATER_SPARKLINES, list: 'sparklineGroups' };
  tail.set(
    'extLst',
    made.length === 0 ? kept : withEntries(kept, place, entries, laterSparklines(made), prefix),
  );
}

/** Whether every cell that `own` has among `now` is one of `stays`. */
function isWhole(now: SheetSparklines, own: Sparklines, stays: ReadonlyMap<string, Sparklines>): boolean {
  for (let row = own.top; row <= own.bottom; row++) {
    for (let col = own.left; col <= own.right; col++) {
      if (findSparkline(now, row, col) === own && stays.get(key(row, col)) !== own) return false;
    }
  }
  return true;
}
