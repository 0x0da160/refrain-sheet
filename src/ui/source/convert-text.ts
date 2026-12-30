// SPDX-License-Identifier: MIT
/**
 * Changing the characters selected in the code editor, or all of them when
 * none are: what Data > Clean Up Values does to a text
 * (`src/app/commands/convert-text.ts`).
 */
import { EditorSelection, type ChangeSpec, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { TextParts } from '../../app/ports/source-port';
import { nothingSelected } from './cursors';
import { ONE_STEP } from './line-edits';

/** Where the text to convert is: at each cursor that selects some, or all of it when none does. */
function stretches({ doc, selection }: EditorState): ReadonlyArray<{ from: number; to: number }> {
  const selected = selection.ranges.filter((range) => !range.empty);
  return selected.length > 0 ? selected : [{ from: 0, to: doc.length }];
}

export function partsToConvert(state: EditorState): TextParts {
  const { doc, selection } = state;
  const lines: string[] = [];
  const firsts: Array<{ index: number; line: number }> = [];
  for (const { from, to } of stretches(state)) {
    firsts.push({ index: lines.length, line: doc.lineAt(from).number });
    for (const line of doc.sliceString(from, to).split('\n')) lines.push(line);
  }
  return {
    selected: selection.ranges.some((range) => !range.empty),
    lines,
    lineNumber: (at) => {
      const [{ index, line }] = firsts.filter((first) => first.index <= at).slice(-1);
      return line + at - index;
    },
  };
}

/** Puts `convert`'s text in place of each part, as one step of Undo, and says how many it changed. */
export function convertParts(view: EditorView, convert: (part: string) => string): number {
  const { state } = view;
  const { doc, selection } = state;
  const changes: ChangeSpec[] = [];
  for (const { from, to } of stretches(state)) {
    let at = from;
    for (const part of doc.sliceString(from, to).split('\n')) {
      const insert = convert(part);
      if (insert !== part) {
        changes.push({ from: at, to: at + part.length, insert });
      }
      at += part.length + 1;
    }
  }
  if (changes.length === 0) {
    return 0;
  }
  const set = state.changes(changes);
  const wholeText = nothingSelected(state);
  const after = selection.ranges.map(({ empty, from, head, anchor }) => {
    if (empty && !wholeText) {
      return EditorSelection.cursor(set.mapPos(head));
    }
    if (empty) {
      const line = doc.lineAt(head);
      // A caret stays between the same characters, also where a character became two, or two became one.
      const caret = set.mapPos(line.from, -1) + convert(line.text.slice(0, head - line.from)).length;
      return EditorSelection.cursor(Math.min(caret, set.newLength));
    }
    return EditorSelection.range(
      set.mapPos(anchor, anchor === from ? -1 : 1),
      set.mapPos(head, head === from ? -1 : 1),
    );
  });
  view.dispatch({
    changes: set,
    selection: EditorSelection.create(after, selection.mainIndex),
    effects: view.scrollSnapshot(),
    ...ONE_STEP,
  });
  return changes.length;
}
