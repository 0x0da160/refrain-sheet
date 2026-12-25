// SPDX-License-Identifier: MIT
/**
 * The sparklines of an `.xlsx` worksheet, which are among its settings of
 * later versions: groups of cells that share a look, each cell with the
 * range of its values.
 */
import {
  isValidSparklines,
  MAX_SPARKLINE_WIDTH,
  MAX_SPARKLINES,
  type SheetSparklines,
  type SparklineLimit,
  type SparklineLook,
  type SparklineMark,
  type Sparklines,
} from '../../../workbook/sparkline/rule';
import { entriesOf, type SourceCells, sourceFormula } from '../../../workbook/sparkline/source';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, LAST_ROW, readAreas } from '../area';
import { readOperand } from '../cell-reader';
import { type Palette, sheetColor } from '../color';
import type { LossLog } from '../losses';
import type { FormulaScope } from '../read/formula';
import type { RawSheet } from '../read/sheet';
import { boolAttr, child, childrenOf, descendants, numAttr, type XmlNode } from '../xml';

/** Most ranges one entry of the app gets. */
const MAX_RANGES = 1000;

/** What sparklines are read by. */
export interface SparklineSource {
  scope: FormulaScope;
  palette: Palette;
}

export type GroupLook = SparklineLook & Pick<Sparklines, 'dates'>;

/** A cell of a group; without the cells of its values when it names none the app can find. */
export interface FileSparkline {
  row: number;
  col: number;
  source: SourceCells | null;
  /** Whether the file says where its values are. */
  isNamed: boolean;
}

const KINDS: Readonly<Record<string, SparklineLook['kind']>> = { column: 'bars', stacked: 'winLoss' };

/** Each mark by the attribute that shows it and the element with its color. */
export const MARKS: ReadonlyArray<readonly [SparklineMark, attribute: string, element: string]> = [
  ['all', 'markers', 'colorMarkers'],
  ['negative', 'negative', 'colorNegative'],
  ['first', 'first', 'colorFirst'],
  ['last', 'last', 'colorLast'],
  ['high', 'high', 'colorHigh'],
  ['low', 'low', 'colorLow'],
];

/** The color of whatever has none in the file. */
const NO_COLOR = '#000000';

const groupNodes = (parts: RawSheet['parts']): XmlNode[] =>
  (parts.get('extLst') ?? []).flatMap((list) => descendants(list, 'sparklineGroup'));

/** The cells that have a sparkline. */
export const sparklineAreas = (parts: RawSheet['parts']): Area[] =>
  groupNodes(parts)
    .flatMap((group) => descendants(group, 'sqref'))
    .flatMap(({ text }) => readAreas(text));

/** The cells `text` names as the worksheet `scope` is for has them. */
function cellsIn(text: string | undefined, scope: FormulaScope): SourceCells | null {
  const operand = readOperand(text, scope);
  if (!operand || !('area' in operand)) {
    return null;
  }
  const { sheet, ...area } = operand.area;
  const cells = { ...area, bottom: Math.min(area.bottom, LAST_ROW) };
  return sheet === scope.sheet ? cells : { ...cells, sheet };
}

export function readLook(group: XmlNode, { scope, palette }: SparklineSource): GroupLook {
  const { attrs } = group;
  const colorOf = (name: string): string => sheetColor(child(group, name), palette) ?? NO_COLOR;
  const marks = MARKS.flatMap(([mark, flag, element]) =>
    boolAttr(attrs[flag]) ? [[mark, colorOf(element)] as const] : [],
  );
  const width = numAttr(attrs.lineWeight);
  const limit = <K extends 'min' | 'max'>(
    key: K,
    type?: string,
    own?: string,
  ): { [key in K]?: SparklineLimit } => {
    const value = type === 'group' ? 'same' : type === 'custom' ? numAttr(own) : null;
    return (value === null ? {} : { [key]: value }) as { [key in K]?: SparklineLimit };
  };
  const blanks = attrs.displayEmptyCellsAs ?? 'zero';
  const days = boolAttr(attrs.dateAxis) ? cellsIn(child(group, 'f')?.text, scope) : null;
  return {
    kind: KINDS[attrs.type ?? ''] ?? 'line',
    color: colorOf('colorSeries'),
    ...(width !== null && width > 0 && width !== 0.75 ? { width: Math.min(width, MAX_SPARKLINE_WIDTH) } : {}),
    ...(marks.length > 0 ? { marks: Object.fromEntries(marks) } : {}),
    ...(boolAttr(attrs.displayXAxis) ? { axis: colorOf('colorAxis') } : {}),
    ...(blanks === 'zero' || blanks === 'span' ? { blanks } : {}),
    ...limit('min', attrs.minAxisType, attrs.manualMin),
    ...limit('max', attrs.maxAxisType, attrs.manualMax),
    ...(boolAttr(attrs.displayHidden) ? { withHidden: true } : {}),
    ...(boolAttr(attrs.rightToLeft) ? { reverse: true } : {}),
    // The same cells say the days of every sparkline of a group.
    ...(days ? { dates: fixed(sourceFormula(days)) } : {}),
  };
}

/** A formula that names the same cells wherever it stands. */
const fixed = (formula: string): string =>
  formula.replace(/([A-Z]+)(\d+)(?=:[A-Z]+\d+$|$)/g, (_, col: string, row: string) => `$${col}$${row}`);

export const cellsOf = (group: XmlNode, { scope }: SparklineSource): FileSparkline[] =>
  childrenOf(child(group, 'sparklines'), 'sparkline').flatMap((node) => {
    const [area] = readAreas(child(node, 'sqref')?.text);
    const text = child(node, 'f')?.text;
    return area
      ? { row: area.top, col: area.left, source: cellsIn(text, scope), isNamed: Boolean(text?.trim()) }
      : [];
  });

/** Every sparkline of the worksheet, in the file's order. */
export function readSparklines(
  parts: RawSheet['parts'],
  ctx: SparklineSource & { sheet: Worksheet; losses: LossLog },
): SheetSparklines {
  const { sheet, losses } = ctx;
  const out: Sparklines[] = [];
  for (const group of groupNodes(parts)) {
    const look = readLook(group, ctx);
    const cells = cellsOf(group, ctx).filter(({ row, col }) => sheet.contains(row, col));
    const named = cells.flatMap(({ row, col, source }) => (source ? { row, col, source } : []));
    const entries = entriesOf(look, named, MAX_RANGES).filter((own) =>
      isValidSparklines(own, sheet.rowCount, sheet.columnCount),
    );
    const isShared = look.min === 'same' || look.max === 'same';
    const isOut = out.length + entries.length > MAX_SPARKLINES;
    const lost =
      isOut || (isShared && entries.length > 1) ? cells[0] : cells.find((own) => own.isNamed && !own.source);
    if (lost) {
      losses.add('sparkline', sheet.name, lost.row, lost.col);
    }
    if (!isOut) {
      out.push(...entries);
    }
  }
  return out;
}
