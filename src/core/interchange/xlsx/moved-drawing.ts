// SPDX-License-Identifier: MIT
/**
 * Pictures, shapes, charts, controls and the boxes of comments once the rows
 * and columns they lie over changed places. They go with their cells and grow
 * and shrink with them unless the file says that they keep their size, or
 * that they stay where they are.
 */
import { LAST_ROW } from './area';
import { type Axis, edgeAfter, pointAfter, type SheetSteps, stretchAfter } from './axis-steps';
import {
  attrOf,
  innerText,
  mapElements,
  mapTags,
  movedFormula,
  type Moves,
  withFormula,
  withText,
} from './moved-xml';
import { putTogether, takeApart } from './raw-xml';
import { MAX_COL_INDEX } from './sheet-read';
import { boolAttr, numAttr } from './xml';

/** The rows or the columns something lies over, each end with how far into it that end is. */
interface Reach {
  from: number;
  fromOffset: number;
  to: number;
  toOffset: number;
}

/** What a thing does when the cells under it change. */
type Hold = 'twoCell' | 'oneCell' | 'absolute';

function reachAfter(steps: SheetSteps, axis: Axis, reach: Reach, hold: Hold): Reach {
  const own = steps[axis];
  if (hold === 'absolute' || own.length === 0) {
    return reach;
  }
  const isLeft = (v: number): boolean => pointAfter(own, v, axis) !== null;
  const from = edgeAfter(own, reach.from, axis);
  const fromOffset = isLeft(reach.from) ? reach.fromOffset : 0;
  if (hold === 'twoCell' && stretchAfter(own, reach.from, reach.to, axis)) {
    const to = Math.max(from, edgeAfter(own, reach.to, axis));
    return { from, fromOffset, to, toOffset: isLeft(reach.to) ? reach.toOffset : 0 };
  }
  if (hold === 'twoCell') {
    return { from, fromOffset, to: from, toOffset: fromOffset };
  }
  const last = axis === 'rows' ? LAST_ROW : MAX_COL_INDEX;
  return { from, fromOffset, to: Math.min(last, from + reach.to - reach.from), toOffset: reach.toOffset };
}

const EACH = [
  ['rows', 'row', 'rowOff'],
  ['cols', 'col', 'colOff'],
] as const;

function movedAnchor(xml: string, steps: SheetSteps, hold: Hold): string {
  const element = takeApart(xml);
  const from = element.children.find(({ name }) => name === 'from');
  const to = element.children.find(({ name }) => name === 'to');
  if (!from || hold === 'absolute') {
    return xml;
  }
  const numberIn = (corner: string, name: string): number =>
    numAttr(innerText(takeApart(corner).children.find((child) => child.name === name)?.xml)) ?? 0;
  const start = new Map<string, number>();
  const end = new Map<string, number>();
  for (const [axis, index, offset] of EACH) {
    const last = to ?? from;
    const reach = {
      from: Math.max(0, numberIn(from.xml, index)),
      fromOffset: numberIn(from.xml, offset),
      to: Math.max(0, numberIn(last.xml, index)),
      toOffset: numberIn(last.xml, offset),
    };
    const now = reachAfter(steps, axis, reach, hold);
    start.set(index, now.from).set(offset, now.fromOffset);
    end.set(index, now.to).set(offset, now.toOffset);
  }
  const corner = (own: string, values: ReadonlyMap<string, number>): string =>
    mapElements(
      own,
      new Map(
        [...values].map(([name, value]) => [
          name,
          (text: string) => (numAttr(innerText(text)) === value ? text : withText(text, String(value))),
        ]),
      ),
    );
  return putTogether({
    ...element,
    children: element.children.map((child) =>
      child === from
        ? { name: 'from', xml: corner(child.xml, start) }
        : child === to
          ? { name: 'to', xml: corner(child.xml, end) }
          : child,
    ),
  });
}

/** What the attributes of drawings and controls name: the cell a shape shows, the cells of a control. */
const LINKS = ['textlink', 'cellRange', 'linkedCell', 'listFillRange', 'fmlaLink', 'fmlaRange', 'fmlaTxbx'];

/** `xml` with the formulas in the attributes of a drawing or a control after the change. */
export const linksIn = (xml: string, moves: Moves): string =>
  mapTags(xml, (_, tag) =>
    LINKS.reduce((now, name) => (tag.includes(name) ? withFormula(now, name, moves) : now), tag),
  );

/** A drawing part, or an element of a worksheet that holds controls or embedded files. */
export function anchors(xml: string, moves: Moves): string {
  const { steps } = moves;
  const holdOf = (own: string): Hold => {
    const says = attrOf(own, 'editAs');
    return says === 'oneCell' || says === 'absolute' ? says : 'twoCell';
  };
  const control = (own: string): string => {
    const goes = boolAttr(attrOf(own, 'moveWithCells'));
    const grows = boolAttr(attrOf(own, 'sizeWithCells'));
    return movedAnchor(own, steps, grows ? 'twoCell' : goes ? 'oneCell' : 'absolute');
  };
  const placed = mapElements(
    xml,
    new Map([
      ['twoCellAnchor', (own: string) => movedAnchor(own, steps, holdOf(own))],
      ['oneCellAnchor', (own: string) => movedAnchor(own, steps, 'oneCell')],
      ['anchor', control],
    ]),
  );
  return linksIn(placed, moves);
}

// ----- The older way drawings are written, which comments and controls still use -----

/** The start tag and the end tag of an element of a part that may not be XML, such as one with `<br>` in it. */
interface LooseElement {
  start: RegExp;
  end: RegExp;
}

const SHAPE: LooseElement = {
  start: /<(?:[\w.-]+:)?shape\s[^<>]*>/g,
  end: /<\/(?:[\w.-]+:)?shape\s*>/g,
};
const CLIENT_DATA: LooseElement = {
  start: /<(?:[\w.-]+:)?ClientData\s[^<>]*>/g,
  end: /<\/(?:[\w.-]+:)?ClientData\s*>/g,
};

/** Where each element of that kind in `xml` starts and ends, in time that grows with the length of `xml`. */
function* placesOf(xml: string, { start, end }: LooseElement): Generator<[from: number, to: number]> {
  let to = 0;
  for (const { 0: tag, index } of xml.matchAll(start)) {
    if (index < to || tag.endsWith('/>')) continue;
    end.lastIndex = index;
    if (!end.test(xml)) return;
    to = end.lastIndex;
    yield [index, to];
  }
}

/** `xml` with each shape as `rewrite` gives it back, which gets what the shape says of its cells too. */
function mapShapes(xml: string, rewrite: (shape: string, data: string) => string): string {
  let out = '';
  let at = 0;
  for (const [from, to] of placesOf(xml, SHAPE)) {
    const shape = xml.slice(from, to);
    const [data] = placesOf(shape, CLIENT_DATA);
    out += xml.slice(at, from) + (data ? rewrite(shape, shape.slice(...data)) : shape);
    at = to;
  }
  return out + xml.slice(at);
}

const isNote = (data: string): boolean => /ObjectType\s*=\s*["']Note["']/.test(data);

/** The number in the element `name` of `xml`, or null. */
const numberOf = (xml: string, name: string): number | null =>
  numAttr(new RegExp(`<(?:[\\w.-]+:)?${name}\\s*>([^<]*)<`).exec(xml)?.[1]);

const withNumber = (xml: string, name: string, value: string | number): string =>
  xml.replace(new RegExp(`(<(?:[\\w.-]+:)?${name}\\s*>)[^<]*(<)`), `$1${value}$2`);

/**
 * A `vmlDrawing` part. The box of a comment goes with its cell and keeps its
 * size, and is taken out when the cell is gone.
 */
export function movedVml(xml: string, moves: Moves): string {
  return mapShapes(xml, (shape, data) => {
    const anchor = /<(?:[\w.-]+:)?Anchor\s*>([^<]*)</.exec(data)?.[1];
    const at = (anchor ?? '').split(',').map((part) => Number(part));
    const now = isNote(data) ? movedNote(data, at, moves.steps) : movedControl(data, at, moves);
    return now === null ? '' : shape.replace(data, () => now);
  });
}

/** A `vmlDrawing` part without the boxes of the comments at the cells `isGone` names. */
export const withoutNotes = (xml: string, isGone: (row: number, col: number) => boolean): string =>
  mapShapes(xml, (shape, data) => {
    const [row, col] = [numberOf(data, 'Row'), numberOf(data, 'Column')];
    return isNote(data) && row !== null && col !== null && isGone(row, col) ? '' : shape;
  });

/** Whether a `vmlDrawing` part draws anything. */
export const hasShapes = (xml: string): boolean =>
  /<(?:[\w.-]+:)?(?:shape|group|rect|roundrect|oval|line|polyline|curve|arc|image)[\s>]/.test(xml);

function movedNote(data: string, at: readonly number[], steps: SheetSteps): string | null {
  const row = numberOf(data, 'Row');
  const col = numberOf(data, 'Column');
  if (row === null || col === null) {
    return data;
  }
  const down = pointAfter(steps.rows, row, 'rows');
  const right = pointAfter(steps.cols, col, 'cols');
  if (down === null || right === null) {
    return null;
  }
  if (down === row && right === col) {
    return data;
  }
  const box = at.map((v, i) => Math.max(0, v + (i % 2 === 1 ? 0 : i % 4 === 0 ? right - col : down - row)));
  const placed = withNumber(withNumber(data, 'Row', down), 'Column', right);
  return at.length === 8 ? withNumber(placed, 'Anchor', box.join(', ')) : placed;
}

/**
 * A form control. Excel gives the elements for "move with cells" and "size
 * with cells" the opposite of the meaning in the standard, as Microsoft's
 * notes on it say ([MS-OI29500], 2.1.1881).
 */
function movedControl(data: string, at: readonly number[], moves: Moves): string {
  const says = (name: string): boolean => {
    const found = new RegExp(`<(?:[\\w.-]+:)?${name}\\s*(?:/>|>([^<]*)<)`).exec(data);
    return found !== null && !/^\s*f/i.test(found[1] ?? '');
  };
  const hold = says('MoveWithCells') ? 'absolute' : says('SizeWithCells') ? 'oneCell' : 'twoCell';
  let now = data;
  if (at.length === 8 && at.every(Number.isFinite)) {
    const [left, leftOffset, top, topOffset, right, rightOffset, bottom, bottomOffset] = at;
    const cols = { from: left, fromOffset: leftOffset, to: right, toOffset: rightOffset };
    const rows = { from: top, fromOffset: topOffset, to: bottom, toOffset: bottomOffset };
    const across = reachAfter(moves.steps, 'cols', cols, hold);
    const down = reachAfter(moves.steps, 'rows', rows, hold);
    const box = [
      ...[across.from, across.fromOffset, down.from, down.fromOffset],
      ...[across.to, across.toOffset, down.to, down.toOffset],
    ];
    if (box.some((v, i) => v !== at[i])) {
      now = withNumber(now, 'Anchor', box.join(', '));
    }
  }
  const names = /<((?:[\w.-]+:)?Fmla(?:Link|Range|Group|Txbx))\s*>[^<]*<\/\1\s*>/g;
  return now.replace(names, (element: string) => withText(element, movedFormula(innerText(element), moves)));
}
