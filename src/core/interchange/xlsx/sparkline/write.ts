// SPDX-License-Identifier: MIT
/** A worksheet's sparklines, as `./read.ts` reads them back. */
import { quoteSheetName } from '../../../formula';
import { areasOf } from '../../../workbook/rules/area';
import {
  DEFAULT_SPARKLINE_WIDTH,
  findSparkline,
  type SheetSparklines,
  type Sparklines,
} from '../../../workbook/sparkline/rule';
import { type SourceCells, sourceCells } from '../../../workbook/sparkline/source';
import { type Area, areaLabel, clipArea, LAST_ROW } from '../area';
import { MAX_COL_INDEX } from '../read/sheet';
import { argb } from '../write/styles';
import { escapeXml, tag } from '../xml';
import { MARKS } from './read';

export const LATER_SPARKLINES = '{05C60535-1F16-4fd2-B633-F4F36F0B64E0}';
/** What a group has to declare in a file that may call them otherwise. */
export const NAMESPACES =
  'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" ' +
  'xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';

/** What writing sparklines takes of the file they go into. */
export interface SparklineTarget {
  /** The name of the worksheet they are on, in the app. */
  sheet: string;
  /** The name in the file of a worksheet, or null when it is not there. */
  sheetName(name: string): string | null;
}

/** The cells of the values as the file names them, which always says the worksheet, too; null when it cannot. */
function named(cells: SourceCells | null, { sheet, sheetName }: SparklineTarget): string | null {
  const name = cells && sheetName(cells.sheet ?? sheet);
  const area = cells && clipArea(cells, LAST_ROW + 1, MAX_COL_INDEX + 1);
  return name && area ? `${quoteSheetName(name)}!${areaLabel(area)}` : null;
}

/** The cells of the entry `own` that no later one of `list` takes, row by row. */
function* ownCells(list: SheetSparklines, own: Sparklines): Iterable<readonly [row: number, col: number]> {
  for (const { top, left, bottom, right } of areasOf(own)) {
    for (let row = top; row <= Math.min(bottom, LAST_ROW); row++) {
      for (let col = left; col <= Math.min(right, MAX_COL_INDEX); col++) {
        if (findSparkline(list, row, col) === own) yield [row, col];
      }
    }
  }
}

const formulaTag = (text: string): string => `<xm:f>${escapeXml(text)}</xm:f>`;

/** The group with the cells of `own` that `isIn` leaves to it, if any; `lost` is told of those that cannot be written. */
function groupOf(
  list: SheetSparklines,
  own: Sparklines,
  target: SparklineTarget,
  isIn: (row: number, col: number) => boolean,
  lost: (area: Area) => void,
): string {
  let gone: Area | null = null;
  const cells: string[] = [];
  for (const [row, col] of ownCells(list, own)) {
    if (!isIn(row, col)) continue;
    const text = named(sourceCells(own, own.source, row, col), target);
    if (text === null) gone ??= { top: row, left: col, bottom: row, right: col };
    else
      cells.push(
        `<x14:sparkline>${formulaTag(text)}<xm:sqref>${areaLabel({ top: row, left: col, bottom: row, right: col })}</xm:sqref></x14:sparkline>`,
      );
  }
  if (gone) {
    lost(gone);
  }
  if (cells.length === 0) {
    return '';
  }
  const { marks = {}, color, axis, min, max } = own;
  const days = own.dates === undefined ? null : named(sourceCells(own, own.dates, own.top, own.left), target);
  const limit = (own: typeof min): string | undefined =>
    own === undefined ? undefined : own === 'same' ? 'group' : 'custom';
  const colorTag = (name: string, own = color): string => `<x14:${name} rgb="${argb(own)}"/>`;
  const [, negative, first, last, high, low] = MARKS.map(([mark, , element]) =>
    colorTag(element, marks[mark]),
  );
  return tag(
    'x14:sparklineGroup',
    {
      manualMax: typeof max === 'number' ? max : undefined,
      manualMin: typeof min === 'number' ? min : undefined,
      lineWeight: own.width === undefined || own.width === DEFAULT_SPARKLINE_WIDTH ? undefined : own.width,
      type: own.kind === 'line' ? undefined : own.kind === 'bars' ? 'column' : 'stacked',
      dateAxis: days !== null,
      displayEmptyCellsAs: own.blanks ?? 'gap',
      ...Object.fromEntries(MARKS.map(([mark, flag]) => [flag, marks[mark] !== undefined])),
      displayXAxis: axis !== undefined,
      displayHidden: own.withHidden,
      minAxisType: limit(min),
      maxAxisType: limit(max),
      rightToLeft: own.reverse,
    },
    [
      colorTag('colorSeries'),
      negative,
      colorTag('colorAxis', axis ?? '#000000'),
      colorTag('colorMarkers', marks.all),
      ...[first, last, high, low],
      days === null ? '' : formulaTag(days),
      `<x14:sparklines>${cells.join('')}</x14:sparklines>`,
    ].join(''),
  );
}

/** The groups for the cells of `list` that `isIn` names. */
export const sparklineGroups = (
  list: SheetSparklines,
  target: SparklineTarget,
  lost: (area: Area) => void,
  isIn: (own: Sparklines, row: number, col: number) => boolean = () => true,
): string[] =>
  list.flatMap((own) => groupOf(list, own, target, (row, col) => isIn(own, row, col), lost) || []);

/** The settings of later versions with `groups` in them; empty without any. */
export const laterSparklines = (groups: readonly string[]): string =>
  groups.length === 0
    ? ''
    : `<ext uri="${LATER_SPARKLINES}" ${NAMESPACES}><x14:sparklineGroups>${groups.join('')}</x14:sparklineGroups></ext>`;
