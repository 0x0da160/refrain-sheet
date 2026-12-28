// SPDX-License-Identifier: MIT
/**
 * The places where the lines around cells meet. Each cell draws only the lines
 * at its bottom and its right, so the corner of a box can lie in a cell that
 * has neither of the two lines that meet there, and where a line crosses a
 * gridline the two share a corner. What to draw over such a place, so that the
 * lines join, is worked out here; the sheet and a picture draw it.
 */
import { BORDER_WIDTH_PX, type BorderSide, type BorderSideValue, resolveSharedBorder } from './style';

/** The lines a cell draws itself. */
export type CellLines = Partial<Record<BorderSide, BorderSideValue | null>>;

/** The lines that end where four cells meet: over and under that point, before and after it. */
interface MeetingLines {
  above: BorderSideValue | null;
  below: BorderSideValue | null;
  before: BorderSideValue | null;
  after: BorderSideValue | null;
}

/** What covers the place where lines meet: `width` by `height` px at the right bottom of the cell before it. */
interface JointShape {
  width: number;
  height: number;
  color: string;
  /** The sides of it that have a double line, which leave the rest open; none for one that is all of a color. */
  double: readonly BorderSide[];
}

/** A place, or several in a row that a line runs through, in the cells of one row. */
export interface LineJoint extends JointShape {
  /** Whether it is at the bottom of the cells, or at the top or the left of the first of a sheet. */
  at: 'bottom' | 'top' | 'left';
  /** The first and the last of the cells, whose right edges it is at (the left one for `left`). */
  from: number;
  to: number;
  /** Whether the line runs on after the last of them, so that nothing is to show between the two. */
  on: boolean;
}

const widthOf = (line: BorderSideValue): number => BORDER_WIDTH_PX[line.width];
/** Whether the two lines of a double one show: there is no room between them in a thinner one. */
const isDouble = (line: BorderSideValue): boolean =>
  line.lineStyle === 'double' && !line.dash && line.width === 'thick';
const isWhole = (line: BorderSideValue): boolean =>
  (line.lineStyle === 'solid' || line.lineStyle === 'double') && !line.dash;

const sameLine = (a: BorderSideValue, b: BorderSideValue): boolean =>
  a.color === b.color &&
  a.lineStyle === b.lineStyle &&
  a.dash === b.dash &&
  BORDER_WIDTH_PX[a.width] === BORDER_WIDTH_PX[b.width];

/** The width of a gridline, px. */
const GRIDLINE = 1;

/** A line that runs on over a gridline. One of dashes has gaps anyway. */
function runningOn(line: BorderSideValue | null, down: boolean): JointShape | null {
  if (!line || !isWhole(line)) {
    return null;
  }
  const [width, height] = down ? [widthOf(line), GRIDLINE] : [GRIDLINE, widthOf(line)];
  return { width, height, color: line.color, double: isDouble(line) ? [through(down)] : [] };
}

const through = (down: boolean): BorderSide => (down ? 'borderRight' : 'borderBottom');

function shapeOf({ above, below, before, after }: MeetingLines): JointShape | null {
  const down = resolveSharedBorder(above, below);
  const across = resolveSharedBorder(before, after);
  if (!down || !across) {
    return down ? runningOn(above, true) : runningOn(before, false);
  }
  const [width, height] = [widthOf(down), widthOf(across)];
  if (above && before && sameLine(above, before) && widthOf(above) === width && widthOf(before) === height) {
    return null; // both are lines of one cell, which joins them
  }
  const strongest = resolveSharedBorder(across, down)!;
  const shape = { width, height, color: strongest.color };
  if (!isDouble(strongest)) {
    return { ...shape, double: [] };
  }
  if (before && after && strongest === across) {
    return { ...shape, double: [through(false)] };
  }
  if (above && below && strongest === down) {
    return { ...shape, double: [through(true)] };
  }
  if (!isDouble(across) || !isDouble(down)) {
    return { ...shape, double: [] };
  }
  return { ...shape, double: [below ? 'borderTop' : 'borderBottom', after ? 'borderLeft' : 'borderRight'] };
}

/** Whether the line between two places goes on from one to the other as they are drawn. */
const goesOn = (line: BorderSideValue | null, one: JointShape, next: JointShape): boolean =>
  line !== null &&
  isWhole(line) &&
  [one, next].every(
    ({ height, color, double }) =>
      height === widthOf(line) &&
      color === line.color &&
      (isDouble(line) ? double.length === 1 && double[0] === through(false) : double.length === 0),
  );

/** The lines of cells beside each other, null for a cell without. */
export type RowLines = ReadonlyArray<CellLines | null | undefined>;

/**
 * What to draw over the lines of `count` cells beside each other so that they
 * join. `row` can go on with the cell after the last of them, and `below` has
 * the lines of the cells under them, as far as those are known.
 */
export function lineJoints(count: number, row: RowLines, below: RowLines): LineJoint[] {
  return row.some(Boolean)
    ? [
        ...jointsAlong('bottom', count, row, below),
        ...(row.some((lines) => lines?.borderTop) ? jointsAlong('top', count, row, []) : []),
        ...jointAtStart(row[0], below[0]),
      ]
    : [];
}

function jointsAlong(at: 'top' | 'bottom', count: number, row: RowLines, below: RowLines): LineJoint[] {
  const side = at === 'top' ? 'borderTop' : 'borderBottom';
  const joints: LineJoint[] = [];
  let last: LineJoint | null = null;
  for (let i = 0; i < count; i++) {
    const before = row[i]?.[side] ?? null;
    const after = row[i + 1]?.[side] ?? null;
    const above = row[i]?.borderRight ?? null;
    // At the top of a sheet the lines down start there, in the cells that have them.
    const isIn = before !== null || (at === 'bottom' && (above !== null || after !== null));
    const shape = isIn ? shapeOf({ above, below: below[i]?.borderRight ?? null, before, after }) : null;
    const on = shape !== null && goesOn(after, shape, shape);
    if (shape && last && goesOn(before, last, shape)) {
      last.to = i;
      last.on = on;
    } else {
      last = shape && { ...shape, at, from: i, to: i, on };
      if (last) joints.push(last);
    }
  }
  return joints;
}

/** The left edge of the first cell of a sheet, whose line down is its own. */
function jointAtStart(first: RowLines[number], below: RowLines[number]): LineJoint[] {
  const above = first?.borderLeft;
  const shape =
    above &&
    shapeOf({
      above,
      below: below?.borderLeft ?? null,
      before: first.borderBottom ?? null,
      after: null,
    });
  return shape ? [{ ...shape, at: 'left', from: 0, to: 0, on: false }] : [];
}
