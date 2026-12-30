// SPDX-License-Identifier: MIT
/**
 * Insert > Sparklines…: the panel that puts small charts in cells and
 * changes the ones that are there. Everything it applies is one undoable
 * change of the worksheet's list (`src/core/workbook/sparkline/rule.ts`).
 */
import { shiftFormulaRefs } from '../../core/formula';
import type { PrintArea } from '../../core/print-layout';
import type { RsfDocument } from '../../core/rsf/document';
import { parsePrintArea, printAreaToText } from '../../core/workbook/print-area';
import { areasOf, MAX_RULE_AREAS } from '../../core/workbook/rules/area';
import {
  findSparkline,
  isValidSparklines,
  MAX_SPARKLINES,
  type SheetSparklines,
  type SparklineLook,
  type Sparklines,
  sparklinesOutside,
  withSparklines,
} from '../../core/workbook/sparkline/rule';
import {
  entriesOf,
  joinedSource,
  type OneSparkline,
  placedSparklines,
  readSource,
  sourceText,
} from '../../core/workbook/sparkline/source';
import type { Worksheet } from '../../core/workbook/worksheet';
import { joinList } from '../list-text';
import { t } from '../i18n';
import type {
  ConvertReason,
  NotifyPort,
  RangeDialogsPort,
  SparklineProblem,
  SparklineRanges,
  SparklinesDialogResult,
} from '../ports/ui-port';
import type { AppState, Tab } from '../state';
import { applyWhileOpen, growOps } from './shared';

export class SparklineCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
  ) {}

  /** Open the panel for the sparklines of the active cell, or for new ones for the selected range. */
  async open(tab: Tab): Promise<boolean> {
    if (!tab.selection) {
      return false;
    }
    const doc = await this.ensureRsf(tab, 'sparklines');
    const range = doc && this.state.selectedRange(tab);
    if (!doc || !range) {
      return false;
    }
    const sheet = doc.activeSheet;
    /** What the panel is about, which is what it applied last once it did. */
    let own: readonly Sparklines[] = [
      findSparkline(sheet.sparklines, tab.selection.row, tab.selection.col) ?? [],
    ].flat();
    const [known] = own;
    const joined = known && joinedSource(known);
    const input = {
      ranges: joined
        ? { source: sourceText(joined.source), cells: textOf(joined.cells) }
        : known
          ? null
          : rangesFor(doc, sheet, range),
      where: known ? joinList(areasOf(known).map(textOf)) : null,
      look: known ?? null,
      check: (ranges: SparklineRanges) => {
        const placed = place(doc, sheet, ranges);
        return 'problem' in placed ? placed.problem : null;
      },
    };
    return applyWhileOpen<SparklinesDialogResult>(
      (onApply) => this.ui.chooseSparklines(input, onApply),
      async (result) => {
        if (tab.doc !== doc || this.state.activeTab !== tab || doc.activeSheet !== sheet) {
          return false; // replaced document, or the user switched away: nothing changes
        }
        const made = result.action === 'clear' ? [] : entriesFor(doc, sheet, own, result);
        const others = sheet.sparklines.filter((other) => !own.includes(other));
        // Undone since, they are in the list as other ones, for the same cells.
        const left = own.flatMap(areasOf).reduce<SheetSparklines>(sparklinesOutside, others);
        const after = made.reduce<SheetSparklines>(withSparklines, left);
        if (after.length > MAX_SPARKLINES) {
          await this.ui.showMessage(t('dialog.sparklines.title'), t('dialog.sparklines.tooMany'));
          return false;
        }
        const applied = this.replace(tab, doc, after, made);
        if (applied) {
          own = made;
          this.ui.notify(t(made.length > 0 ? 'notify.sparklinesSet' : 'notify.sparklinesCleared'), 'info');
        }
        return applied;
      },
    );
  }

  /** Have the worksheet hold `after`, with rows and columns for the cells of `made` beside its last ones. */
  private replace(tab: Tab, doc: RsfDocument, after: SheetSparklines, made: readonly Sparklines[]): boolean {
    const { id: sheetId, sparklines: before, rowCount, columnCount } = doc.activeSheet;
    const bottom = Math.max(rowCount - 1, ...made.map((own) => own.bottom));
    const right = Math.max(columnCount - 1, ...made.map((own) => own.right));
    return this.state.pushEntry(tab, {
      label: 'history.setSparklines',
      sheetId,
      ops: [...growOps(doc, { bottom, right }), { type: 'sparklines', before, after, sheetId }],
    });
  }
}

const isOneCell = ({ top, left, bottom, right }: PrintArea): boolean => top === bottom && left === right;
const textOf = (area: PrintArea): string =>
  isOneCell(area) ? printAreaToText(area).split(':')[0] : printAreaToText(area);

/** Most rows or columns that are added for sparklines beside the last ones. */
const MAX_GROWTH = 1000;

/** The sparklines that `ranges` say, or what is wrong with them. */
function place(
  doc: RsfDocument,
  sheet: Worksheet,
  ranges: SparklineRanges,
): { list: OneSparkline[] } | { problem: SparklineProblem } {
  const source = readSource(ranges.source);
  if (!source || (source.sheet !== undefined && !doc.sheetByName(source.sheet))) {
    return { problem: 'source' };
  }
  const cells = parsePrintArea(ranges.cells);
  const isNear =
    cells !== null &&
    cells.top <= sheet.rowCount &&
    cells.left <= sheet.columnCount &&
    cells.bottom < sheet.rowCount + MAX_GROWTH &&
    cells.right < sheet.columnCount + MAX_GROWTH;
  if (!isNear) {
    return { problem: 'cells' };
  }
  const list = placedSparklines(source, cells);
  return list ? { list } : { problem: 'fit' };
}

/** What the panel says, as entries of the worksheet, in place of `own`; none when they cannot be. */
function entriesFor(
  doc: RsfDocument,
  sheet: Worksheet,
  own: readonly Sparklines[],
  { ranges, look }: { ranges: SparklineRanges | null; look: SparklineLook },
): Sparklines[] {
  if (!ranges) {
    return own.map(({ top, left, bottom, right, areas, source, dates }) => ({
      ...{ top, left, bottom, right, ...(areas ? { areas } : {}) },
      source,
      ...look,
      ...(dates === undefined ? {} : { dates }),
    }));
  }
  const placed = place(doc, sheet, ranges);
  if ('problem' in placed) {
    return [];
  }
  const [known] = own;
  return entriesOf(look, placed.list, MAX_RULE_AREAS)
    .map((made) =>
      known?.dates === undefined
        ? made
        : { ...made, dates: shiftFormulaRefs(known.dates, made.top - known.top, made.left - known.left) },
    )
    .filter((made) => isValidSparklines(made, sheet.rowCount + MAX_GROWTH, sheet.columnCount + MAX_GROWTH));
}

// ----- What a new panel starts with -----

/** The numbers in or beside the selected range, and the cells beside them. */
function rangesFor(doc: RsfDocument, sheet: Worksheet, range: PrintArea): SparklineRanges {
  const used = sheet.usedExtent();
  const isNumber = (row: number, col: number): boolean =>
    row >= 0 && col >= 0 && doc.evaluateInSheet(sheet, row, col).type === 'number';
  const inUse = {
    ...range,
    bottom: Math.min(range.bottom, used.rows - 1),
    right: Math.min(range.right, used.cols - 1),
  };
  const numbers = numbersIn(inUse, isNumber);
  if (numbers) {
    const { top, left, bottom, right } = numbers;
    const isOneColumn = left === right && bottom > top;
    const cells = isOneColumn
      ? { top: bottom + 1, left, bottom: bottom + 1, right }
      : { top, left: right + 1, bottom, right: right + 1 };
    return { source: textOf(numbers), cells: textOf(cells) };
  }
  const { top, left, bottom, right } = range;
  const isOneRow = top === bottom && right > left;
  let first = isOneRow ? top : left;
  const isFull = (line: number): boolean =>
    isOneRow
      ? someOf(left, right, (col) => isNumber(line, col))
      : someOf(top, inUse.bottom, (row) => isNumber(row, line));
  while (first > 0 && isFull(first - 1)) first--;
  const source = isOneRow
    ? { top: first, left, bottom: top - 1, right }
    : { top, left: first, bottom, right: left - 1 };
  const isAny = source.top <= source.bottom && source.left <= source.right;
  return { source: isAny ? textOf(source) : '', cells: textOf(range) };
}

function someOf(from: number, to: number, test: (at: number) => boolean): boolean {
  for (let at = from; at <= to; at++) {
    if (test(at)) return true;
  }
  return false;
}

/** The smallest range with every number of `range`, or null when it has none. */
function numbersIn(range: PrintArea, isNumber: (row: number, col: number) => boolean): PrintArea | null {
  let out: PrintArea | null = null;
  for (let row = range.top; row <= range.bottom; row++) {
    for (let col = range.left; col <= range.right; col++) {
      if (!isNumber(row, col)) continue;
      out ??= { top: row, left: col, bottom: row, right: col };
      out.left = Math.min(out.left, col);
      out.right = Math.max(out.right, col);
      out.bottom = row;
    }
  }
  return out;
}
