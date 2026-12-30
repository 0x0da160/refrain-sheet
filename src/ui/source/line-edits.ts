// SPDX-License-Identifier: MIT
/**
 * Edit > Lines in the code editor: moving, duplicating and deleting the lines
 * selected (CodeMirror's own commands), making them comments
 * (`src/core/source/comments.ts`), sorting them, removing the ones that
 * repeat and trimming their ends (`src/core/source/line-operations.ts`), and
 * changing their indentation (`src/core/source/indentation.ts`), which Tab
 * and Shift+Tab do by one step. Insert Numbers… numbers them, or the cursors.
 */
import { copyLineDown, deleteLine, isolateHistory, moveLineDown, moveLineUp } from '@codemirror/commands';
import { EditorSelection, type ChangeSpec, type EditorState, type Line, type Text } from '@codemirror/state';
import type { Command, EditorView } from '@codemirror/view';
import type { LineEdit, LinesEdited, NumberPlaces } from '../../app/ports/source-port';
import { toggleComment, type CommentStyle } from '../../core/source/comments';
import { reindent, type Indentation } from '../../core/source/indentation';
import { blanksAtLineEnds, repeatedLines, sortLines } from '../../core/source/line-operations';
import { outdentWidth } from '../../core/text-editing';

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
  // What is after the line break a text ends with is no line.
  const all = linesOf(doc, { from: 0, to: doc.length });
  const { from, lines, next } = textOf(doc, spansLines(view.state) ? reach(view.state) : all);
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

/** Makes the lines of each cursor, or the ones selected there, comments in `style`, or plain lines again. */
export function toggleCommentLines(view: EditorView, style: CommentStyle): void {
  const { doc, selection } = view.state;
  const changes = view.state.changes(
    blocks(view.state).flatMap((block) => {
      const { from, lines } = textOf(doc, block);
      return toggleComment(lines, style).map((change) => ({
        from: from + change.from,
        to: from + change.to,
        insert: change.insert,
      }));
    }),
  );
  // A caret where the mark goes in is after it, to type on.
  view.dispatch({ changes, selection: selection.map(changes, 1), scrollIntoView: true, ...ONE_STEP });
}

/** Puts `unit` before each line at the cursors, or of the ones selected there. */
export function indentLines(view: EditorView, unit: string): void {
  changeLineStarts(view, ({ from }) => ({ from, insert: unit }));
}

/** Takes one step of indentation, a tab or up to `width` spaces, from the same lines. */
export function outdentLines(view: EditorView, width: number): void {
  changeLineStarts(view, ({ from, text }) => ({ from, to: from + outdentWidth(text, width) }));
}

function changeLineStarts(view: EditorView, change: (line: Line) => ChangeSpec): void {
  const { doc, selection } = view.state;
  const specs: ChangeSpec[] = [];
  for (const { first, last } of blocks(view.state)) {
    for (let number = first; number <= last; number += 1) {
      specs.push(change(doc.line(number)));
    }
  }
  const changes = view.state.changes(specs);
  if (!changes.empty) {
    view.dispatch({
      changes,
      selection: selection.map(changes, 1),
      userEvent: 'input',
      scrollIntoView: true,
    });
  }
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

/** With one selection over several lines, the start of each of them; otherwise each cursor. */
export function numberPlaces(state: EditorState): NumberPlaces {
  const { ranges, main } = state.selection;
  const { first, last } = linesOf(state.doc, main);
  const lineStarts = ranges.length === 1 && last > first;
  return { count: lineStarts ? last - first + 1 : ranges.length, lineStarts };
}

/** Puts a text at each of those places: before the lines, or in place of what is selected, with the cursor after it. */
export function insertAtPlaces(view: EditorView, texts: readonly string[]): void {
  const { state } = view;
  if (numberPlaces(state).lineStarts) {
    const { first } = linesOf(state.doc, state.selection.main);
    const changes = state.changes(
      texts.map((insert, i) => ({ from: state.doc.line(first + i).from, insert })),
    );
    view.dispatch({ changes, selection: state.selection.map(changes, 1), ...ONE_STEP });
    return;
  }
  let next = 0;
  const change = state.changeByRange(({ from, to }) => {
    const insert = texts[next++];
    return { changes: { from, to, insert }, range: EditorSelection.cursor(from + insert.length) };
  });
  view.dispatch(change, ONE_STEP);
}

/** The numbers of the first and the last line of a stretch. */
interface Lines {
  readonly first: number;
  readonly last: number;
}

/** From the first cursor's line to the last one's. */
function reach({ doc, selection: { ranges } }: EditorState): Lines {
  return linesOf(doc, { from: ranges[0].from, to: ranges[ranges.length - 1].to });
}

function spansLines({ doc, selection: { ranges } }: EditorState): boolean {
  return doc.lineAt(ranges[0].from).number !== doc.lineAt(ranges[ranges.length - 1].to).number;
}

/** The lines at each cursor. Cursors in the same line, or in one after the other, have theirs together. */
function blocks({ doc, selection }: EditorState): Lines[] {
  const joined: Lines[] = [];
  for (const range of selection.ranges) {
    const { first, last } = linesOf(doc, range);
    const before = joined[joined.length - 1];
    if (before && first <= before.last + 1) {
      joined[joined.length - 1] = { first: before.first, last };
    } else {
      joined.push({ first, last });
    }
  }
  return joined;
}

/** The lines a range reaches into, but not a last line it only reaches the start of. */
function linesOf(doc: Text, { from, to }: { from: number; to: number }): Lines {
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(to);
  return { first, last: last.from === to && last.number > first ? last.number - 1 : last.number };
}

/** The text of `lines`, where it starts, and the line after it. */
function textOf(doc: Text, { first, last }: Lines): { from: number; lines: string[]; next: string } {
  const { from } = doc.line(first);
  return {
    from,
    lines: doc.sliceString(from, doc.line(last).to).split('\n'),
    next: last < doc.lines ? doc.line(last + 1).text : '',
  };
}
