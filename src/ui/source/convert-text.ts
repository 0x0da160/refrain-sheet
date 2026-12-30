// SPDX-License-Identifier: MIT
/**
 * Changing the characters selected in the code editor, or all of them when
 * none are: what Data > Clean Up Values does to a text
 * (`src/app/commands/convert-text.ts`).
 */
import { EditorSelection, type ChangeSpec, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { TextParts } from '../../app/ports/source-port';
import { ONE_STEP } from './line-edits';

export function partsToConvert({ doc, selection: { main } }: EditorState): TextParts {
  return {
    selected: !main.empty,
    firstLine: main.empty ? 1 : doc.lineAt(main.from).number,
    lines: (main.empty ? doc.toString() : doc.sliceString(main.from, main.to)).split('\n'),
  };
}

/** Puts `convert`'s text in place of each part, as one step of Undo, and says how many it changed. */
export function convertParts(view: EditorView, convert: (part: string) => string): number {
  const { state } = view;
  const { doc, selection } = state;
  const { empty, from, head } = selection.main;
  const changes: ChangeSpec[] = [];
  let at = empty ? 0 : from;
  for (const part of partsToConvert(state).lines) {
    const insert = convert(part);
    if (insert !== part) {
      changes.push({ from: at, to: at + part.length, insert });
    }
    at += part.length + 1;
  }
  if (changes.length === 0) {
    return 0;
  }
  const set = state.changes(changes);
  const line = doc.lineAt(head);
  // A caret stays between the same characters, also where a character became two, or two became one.
  const caret = set.mapPos(line.from, -1) + convert(line.text.slice(0, head - line.from)).length;
  const { anchor } = selection.main;
  const after = empty
    ? EditorSelection.single(Math.min(caret, set.newLength))
    : EditorSelection.single(
        set.mapPos(anchor, anchor === from ? -1 : 1),
        set.mapPos(head, head === from ? -1 : 1),
      );
  view.dispatch({ changes: set, selection: after, effects: view.scrollSnapshot(), ...ONE_STEP });
  return changes.length;
}
