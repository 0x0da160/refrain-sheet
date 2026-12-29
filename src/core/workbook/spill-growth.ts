// SPDX-License-Identifier: MIT
/**
 * Rows and columns for a formula whose result goes past the last ones: an
 * edit that comes to such a result adds them to its worksheet, as a part of
 * the same undoable entry, and so does opening a file that keeps formulas
 * without their results. What the result itself fills is still kept nowhere
 * (`formula/spill.ts`).
 */
import type { RsfDocument } from '../rsf/document';
import type { Operation } from './history';
import type { Worksheet } from './worksheet';

/** The size a worksheet grows to at most, which is the most an `.xlsx` file can have, and by how many cells at once. */
const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;
const MAX_ADDED_CELLS = 5_000_000;

/** Results that depend on others which got room need another look; more than this never come to an end. */
const MAX_ROUNDS = 4;

/**
 * The formulas that wanted more room each time they got some, by their place
 * and text (`=A:A*2` below the first row): they are not tried again.
 */
const endless = new WeakMap<Worksheet, Set<string>>();

/** Empty rows or columns behind the last ones. */
type Room = Extract<Operation, { type: 'rows' | 'cols' }>;

/** Changes `doc` itself, for one that is being read and has no history yet. */
const make =
  (doc: RsfDocument) =>
  ({ type, sheetId, index, count }: Room, direction: 'before' | 'after'): void => {
    const added = Array.from({ length: count }, (): string[] => []);
    if (type === 'rows') {
      if (direction === 'after') doc.insertRowsOn(sheetId, index, added);
      else doc.deleteRowsOn(sheetId, index, count);
    } else if (direction === 'after') {
      doc.insertColsOn(sheetId, index, added);
    } else {
      doc.deleteColsOn(sheetId, index, count);
    }
  };

/**
 * Give the arrays of `doc` that only the edge of their worksheet keeps out the
 * rows and columns they need. `apply` makes an operation or takes it back;
 * what stays made is returned.
 */
export function growForSpills(
  doc: RsfDocument,
  apply: (op: Room, direction: 'before' | 'after') => void = make(doc),
): Room[] {
  if (!doc.sheets.some(canSpill)) {
    return [];
  }
  let made: Room[] = [];
  for (let round = 0; ; round++) {
    const ops = doc.sheets.flatMap((sheet) => roomFor(doc, sheet));
    if (ops.length === 0) {
      return made;
    }
    if (round < MAX_ROUNDS) {
      ops.forEach((op) => apply(op, 'after'));
      made.push(...ops);
      continue;
    }
    // Whatever still wants more goes without, and the others start over.
    for (const sheet of doc.sheets) {
      const known = endless.get(sheet) ?? new Set();
      for (const key of wanted(doc, sheet).map(({ key }) => key)) known.add(key);
      endless.set(sheet, known);
    }
    made.reverse().forEach((op) => apply(op, 'before'));
    made = [];
    round = -1;
  }
}

const canSpill = ({ kind, formulas }: Worksheet): boolean =>
  kind === 'grid' && formulas.runs().some((runs) => runs.some(({ template }) => template.canSpill));

/** The arrays that need more rows or columns, and may have them. */
function wanted(doc: RsfDocument, sheet: Worksheet): Array<{ key: string; bottom: number; right: number }> {
  return doc.spillsPastEdge(sheet).flatMap(({ row, col, bottom, right }) => {
    const key = `${row},${col} ${sheet.getValue(row, col)}`;
    const isTooLarge = bottom >= MAX_ROWS || right >= MAX_COLS || endless.get(sheet)?.has(key);
    return isTooLarge ? [] : [{ key, bottom, right }];
  });
}

/** What gives a worksheet room for its arrays, as far as they do not ask for too much. */
function roomFor(doc: RsfDocument, sheet: Worksheet): Room[] {
  const { id: sheetId, rowCount, columnCount } = sheet;
  let [rows, cols] = [rowCount, columnCount];
  for (const { bottom, right } of wanted(doc, sheet)) {
    const [toRow, toCol] = [Math.max(rows, bottom + 1), Math.max(cols, right + 1)];
    if (toRow * toCol - rowCount * columnCount <= MAX_ADDED_CELLS) {
      [rows, cols] = [toRow, toCol];
    }
  }
  const insert = { action: 'insert' as const, sheetId };
  return [
    ...(rows > rowCount
      ? [{ ...insert, type: 'rows' as const, index: rowCount, count: rows - rowCount, data: [] }]
      : []),
    ...(cols > columnCount
      ? [{ ...insert, type: 'cols' as const, index: columnCount, count: cols - columnCount, data: [] }]
      : []),
  ];
}
