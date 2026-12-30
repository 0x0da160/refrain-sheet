// SPDX-License-Identifier: MIT
/**
 * Typing with thousands of cursors. CodeMirror makes every change at several
 * cursors with `EditorState.changeByRange`: typing, deleting, pasting, and the
 * input of Japanese. It fits each cursor's change to those of all cursors
 * before it, one by one, so a key press takes 0.1 seconds with 1,000 cursors
 * and 10 with 10,000. Where the changes lie apart, as they nearly always do,
 * the same comes from one pass over them; that takes its place here, and
 * CodeMirror's own still makes the others.
 */
import { EditorSelection, EditorState, type ChangeSpec, type SelectionRange } from '@codemirror/state';

type Changed = ReturnType<Parameters<EditorState['changeByRange']>[0]>;
type Change = ReturnType<EditorState['changeByRange']>;

const oneByOne = EditorState.prototype.changeByRange;

EditorState.prototype.changeByRange = function (this: EditorState, change): Change {
  const { ranges, mainIndex } = this.selection;
  if (ranges.length === 1) {
    return oneByOne.call(this, change);
  }
  // `change` may count its calls, so each cursor's result is asked for once.
  const results = ranges.map((range) => change(range));
  let next = 0;
  return inOnePass(this, results, mainIndex) ?? oneByOne.call(this, () => results[next++]);
};

/** The changes of all cursors together, or null where two of them touch in a way that needs a closer look. */
function inOnePass(state: EditorState, results: readonly Changed[], mainIndex: number): Change | null {
  const specs: ChangeSpec[] = [];
  const ranges: SelectionRange[] = [];
  /** Where the changes so far end, whether the last one only inserts there, and how far they move what follows. */
  let end = -1;
  let inserted = false;
  let moved = 0;
  /** How far the cursors so far reach, in the text before the changes. */
  let reach = -1;
  for (const { range, changes, effects } of results) {
    const follows = range.from > end || (range.from === end && !inserted);
    if (effects !== undefined || range.undirectional || !follows) {
      return null;
    }
    let apart = true;
    let grown = 0;
    state.changes(changes ?? []).iterChanges((from, to, _fromNew, _toNew, insert) => {
      const insertsOnly = from === to;
      const clear = Math.max(end, reach);
      apart &&= from > clear || (from === clear && !insertsOnly && !(inserted && from === end));
      specs.push({ from, to, insert });
      end = to;
      inserted = insertsOnly;
      grown += insert.length - (to - from);
    }, true);
    if (!apart) {
      return null;
    }
    ranges.push(shifted(range, moved));
    reach = Math.max(reach, range.to - grown);
    moved += grown;
  }
  return { changes: state.changes(specs), selection: EditorSelection.create(ranges, mainIndex), effects: [] };
}

function shifted(range: SelectionRange, by: number): SelectionRange {
  return EditorSelection.range(
    range.anchor + by,
    range.head + by,
    range.goalColumn,
    range.bidiLevel ?? undefined,
    range.assoc,
  );
}
