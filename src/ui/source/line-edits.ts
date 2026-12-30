// SPDX-License-Identifier: MIT
/**
 * Edit > Lines in the code editor: moving, duplicating and deleting the lines
 * selected (CodeMirror's own commands), and sorting them, removing the ones
 * that repeat and trimming their ends (`src/core/source/line-operations.ts`).
 */
import { copyLineDown, deleteLine, isolateHistory, moveLineDown, moveLineUp } from '@codemirror/commands';
import { EditorSelection, type EditorState } from '@codemirror/state';
import type { Command, EditorView } from '@codemirror/view';
import type { LineEdit, LinesEdited } from '../../app/ports/source-port';
import { blanksAtLineEnds, repeatedLines, sortLines } from '../../core/source/line-operations';

const NOTHING: LinesEdited = { lines: 0, kept: 0 };

/** Undo takes the change back alone, apart from what was typed just before or after it. */
const ONE_STEP = { annotations: isolateHistory.of('full'), userEvent: 'input' } as const;

const AT_THE_CARET: Partial<Record<LineEdit, Command>> = {
  moveUp: moveLineUp,
  moveDown: moveLineDown,
  duplicate: copyLineDown,
  delete: deleteLine,
};

/** Runs `edit` in `view`, whose text can be changed. */
export function editLines(view: EditorView, edit: LineEdit, markdown: boolean): LinesEdited {
  const command = AT_THE_CARET[edit];
  if (command) {
    command(view);
    return NOTHING;
  }
  const { from, lines, next } = linesToEdit(view.state);
  if (edit === 'removeDuplicates' || edit === 'trimEnds') {
    const { cuts, kept } =
      edit === 'trimEnds' ? blanksAtLineEnds(lines, markdown, next) : { cuts: repeatedLines(lines), kept: 0 };
    if (cuts.length > 0) {
      const changes = cuts.map((cut) => ({ from: from + cut.from, to: from + cut.to }));
      view.dispatch({ changes, ...ONE_STEP });
    }
    return { lines: cuts.length, kept };
  }
  const sorted = sortLines(lines, edit === 'sortAscending');
  if (sorted.every((line, i) => line === lines[i])) {
    return NOTHING;
  }
  const insert = sorted.join('\n');
  // The text is as long as before, so the caret, or the lines selected, stay where they are, and so does the view.
  const to = from + insert.length;
  const selection = spansLines(view.state)
    ? EditorSelection.single(from, to)
    : EditorSelection.single(view.state.selection.main.head);
  view.dispatch({ changes: { from, to, insert }, selection, ...ONE_STEP, effects: view.scrollSnapshot() });
  return { lines: lines.length, kept: 0 };
}

function spansLines({ doc, selection }: EditorState): boolean {
  return doc.lineAt(selection.main.from).number !== doc.lineAt(selection.main.to).number;
}

/**
 * The lines the selection covers, or all of them when it stays within one.
 * Not among them: a last line the selection only reaches the start of, and
 * what is after the line break a text ends with.
 */
function linesToEdit(state: EditorState): { from: number; lines: string[]; next: string } {
  const { doc, selection } = state;
  const { from, to } = spansLines(state) ? selection.main : { from: 0, to: doc.length };
  const first = doc.lineAt(from);
  let last = doc.lineAt(to);
  if (last.from === to && last.number > first.number) {
    last = doc.line(last.number - 1);
  }
  return {
    from: first.from,
    lines: doc.sliceString(first.from, last.to).split('\n'),
    next: last.number < doc.lines ? doc.line(last.number + 1).text : '',
  };
}
