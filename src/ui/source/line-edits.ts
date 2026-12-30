// SPDX-License-Identifier: MIT
/**
 * Edit > Lines in the code editor: moving, duplicating and deleting the lines
 * selected (CodeMirror's own commands), making them comments
 * (`src/core/source/comments.ts`), sorting them, removing the ones that
 * repeat and trimming their ends (`src/core/source/line-operations.ts`), and
 * changing their indentation (`src/core/source/indentation.ts`).
 */
import { copyLineDown, deleteLine, isolateHistory, moveLineDown, moveLineUp } from '@codemirror/commands';
import { EditorSelection, type EditorState, type Text } from '@codemirror/state';
import type { Command, EditorView } from '@codemirror/view';
import type { LineEdit, LinesEdited } from '../../app/ports/source-port';
import { toggleComment, type CommentStyle } from '../../core/source/comments';
import { reindent, type Indentation } from '../../core/source/indentation';
import { blanksAtLineEnds, repeatedLines, sortLines } from '../../core/source/line-operations';

const NOTHING: LinesEdited = { lines: 0, kept: 0 };

/** Undo takes the change back alone, apart from what was typed just before or after it. */
export const ONE_STEP = { annotations: isolateHistory.of('full'), userEvent: 'input' } as const;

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
  const { selection, doc } = view.state;
  const all = { from: 0, to: doc.length };
  const { from, lines, next } = linesIn(doc, spansLines(view.state) ? selection.main : all);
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
  const after = spansLines(view.state)
    ? EditorSelection.single(from, to)
    : EditorSelection.single(selection.main.head);
  view.dispatch({
    changes: { from, to, insert },
    selection: after,
    effects: view.scrollSnapshot(),
    ...ONE_STEP,
  });
  return { lines: lines.length, kept: 0 };
}

/** Makes the caret's line, or the lines selected, comments in `style`, or plain lines again. */
export function toggleCommentLines(view: EditorView, style: CommentStyle): void {
  const { doc, selection } = view.state;
  const { from, lines } = linesIn(doc, selection.main);
  const changes = view.state.changes(
    toggleComment(lines, style).map((change) => ({
      from: from + change.from,
      to: from + change.to,
      insert: change.insert,
    })),
  );
  // A caret where the mark goes in is after it, to type on.
  view.dispatch({ changes, selection: selection.map(changes, 1), scrollIntoView: true, ...ONE_STEP });
}

/** Indents all lines as `to` that are indented as `from`; says how many changed. */
export function reindentLines(
  view: EditorView,
  from: Indentation,
  to: Indentation,
  tabWidth: number,
): number {
  const changes = reindent(view.state.doc.toString().split('\n'), from, to, tabWidth);
  if (changes.length > 0) {
    view.dispatch({ changes, ...ONE_STEP });
  }
  return changes.length;
}

function spansLines({ doc, selection }: EditorState): boolean {
  return doc.lineAt(selection.main.from).number !== doc.lineAt(selection.main.to).number;
}

/**
 * The lines `range` reaches into. Not among them: a last line it only reaches
 * the start of, and what is after the line break a text ends with.
 */
function linesIn(
  doc: Text,
  { from, to }: { from: number; to: number },
): { from: number; lines: string[]; next: string } {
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
