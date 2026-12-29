// SPDX-License-Identifier: MIT
/**
 * What undoing a history entry does, written as an entry itself. Saving into
 * an `.xlsx` file follows what was done since the last save, step by step;
 * when an entry from before that save is undone, its undoing is such a step.
 */
import type { HistoryEntry, Operation, SheetOperation } from './history';
import type { Workbook } from './workbook';
import type { Worksheet } from './worksheet';

type Swap = Exclude<Extract<Operation, { before: unknown }>, { type: 'csvStructure' | 'names' }>;

/** What `sheet` has now of the kind `op` swaps. */
function current(sheet: Worksheet, op: Swap): unknown {
  switch (op.type) {
    case 'hiddenLines':
      return op.axis === 'row' ? sheet.hiddenRows : sheet.hiddenCols;
    case 'lineGroups':
      return op.axis === 'row' ? sheet.rowGroups : sheet.colGroups;
    case 'wrap':
    case 'pivot':
      return op.after;
    default:
      return sheet[op.type];
  }
}

const swapped = <T extends { before: unknown; after: unknown }>(change: T): T => ({
  ...change,
  before: change.after,
  after: change.before,
});

function undoneSheetOperation(op: SheetOperation): SheetOperation {
  switch (op.action) {
    case 'add':
      return { ...op, action: 'remove' };
    case 'remove':
      return { ...op, action: 'add' };
    case 'move':
      return { ...op, from: op.to, to: op.from };
    default:
      return swapped(op);
  }
}

function undoneOperation(op: Operation, doc: Workbook): Operation {
  switch (op.type) {
    case 'cells':
    case 'styles':
    case 'comments':
      return { ...op, changes: op.changes.map(swapped).reverse() } as Operation;
    case 'rows':
    case 'cols':
      return { ...op, action: op.action === 'insert' ? 'delete' : 'insert' };
    case 'csvRows':
    case 'csvStructure':
      return op; // of a CSV document, which no step is followed for
    case 'sheets':
      return { type: 'sheets', op: undoneSheetOperation(op.op) };
    case 'names':
      return { ...op, before: doc.names.list, after: op.before };
    default: {
      // What an operation recorded is not always what is there before its
      // undoing: a deletion records the rules as they were, for both.
      const sheet = op.sheetId === undefined ? doc.activeSheet : doc.sheetById(op.sheetId);
      const before = sheet ? current(sheet, op) : op.after;
      return { ...op, before, after: op.before } as Operation;
    }
  }
}

/** What undoing `entry` does to `doc`. To be asked before it is undone. */
export function undoneEntry(entry: HistoryEntry, doc: Workbook): HistoryEntry {
  return { ...entry, ops: entry.ops.map((op) => undoneOperation(op, doc)).reverse(), undone: true };
}
