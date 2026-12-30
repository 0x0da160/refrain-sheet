// SPDX-License-Identifier: MIT
/**
 * Selecting a rectangle in the code editor: the same columns of every line,
 * each with its own cursor (`cursors.ts`), so that one change goes in at all of
 * them. A drag with Alt selects it, a click with Shift and Alt does from the
 * cursor to there, and Edit > Select > Rectangle makes one of what is selected,
 * by keyboard or on a phone. CodeMirror's own takes a full-width character for
 * one column, so its rectangles go astray after Japanese.
 */
import { EditorSelection, type EditorState, type Extension, type SelectionRange } from '@codemirror/state';
import { crosshairCursor, EditorView, type MouseSelectionStyle } from '@codemirror/view';
import { columnAt, offsetAt } from '../../core/source/columns';
import { MAX_CURSORS } from '../../core/source/occurrences';

/** A corner of a rectangle. Its column can be past the end of its line. */
interface Corner {
  readonly line: number;
  readonly column: number;
}

/** The corner at `offset` of the text. */
export function cornerAt({ doc, tabSize }: EditorState, offset: number): Corner {
  const line = doc.lineAt(offset);
  return { line: line.number, column: columnAt(line.text, offset - line.from, tabSize) };
}

/**
 * The selection of the rectangle between two corners. A line that ends before
 * it is left out, so nothing is typed there. A rectangle without a width is a
 * cursor in every line, at the end of a line that is too short. No more than
 * `MAX_CURSORS` lines are taken, counted from `start`.
 */
export function rectangle(state: EditorState, start: Corner, end: Corner): EditorSelection {
  const { doc, tabSize } = state;
  const left = Math.min(start.column, end.column);
  const right = Math.max(start.column, end.column);
  const down = end.line >= start.line;
  const reach = Math.min(Math.abs(end.line - start.line), MAX_CURSORS - 1);
  const first = down ? start.line : start.line - reach;
  const ranges: SelectionRange[] = [];
  const lineEnds: SelectionRange[] = [];
  for (let number = first; number <= first + reach; number += 1) {
    const { from, to, text } = doc.line(number);
    const at = offsetAt(text, left, tabSize);
    if (at !== null) {
      const until = offsetAt(text, right, tabSize) ?? text.length;
      ranges.push(
        end.column < start.column
          ? EditorSelection.range(from + until, from + at)
          : EditorSelection.range(from + at, from + until),
      );
    } else if (left === right) {
      ranges.push(EditorSelection.cursor(to));
    }
    lineEnds.push(EditorSelection.cursor(to));
  }
  const made = ranges.length > 0 ? ranges : lineEnds;
  return EditorSelection.create(made, down ? made.length - 1 : 0);
}

/** The corner under the pointer, also right of a line's end or below the last line. */
function cornerUnder(view: EditorView, { clientX, clientY }: MouseEvent): Corner {
  const top = view.documentTop;
  const { top: above, bottom: below } = view.documentPadding;
  const y = Math.max(top + 1, Math.min(clientY, top + view.contentHeight - above - below - 1));
  const offset = view.posAtCoords({ x: clientX, y }, false);
  const { line, column } = cornerAt(view.state, offset);
  const end = offset === view.state.doc.line(line).to ? view.coordsAtPos(offset, -1) : null;
  const past = end && y >= end.top ? Math.round((clientX - end.right) / view.defaultCharacterWidth) : 0;
  return { line, column: column + Math.max(0, past) };
}

/** What a click with Alt leaves: one cursor more, or one less where there is one already. */
function withCursorAt(selection: EditorSelection, offset: number): EditorSelection {
  const { ranges, mainIndex } = selection;
  const hit = ranges.findIndex(({ from, to }) => from <= offset && offset <= to);
  if (hit < 0 || ranges.length === 1) {
    return selection.addRange(EditorSelection.cursor(offset));
  }
  const left = ranges.filter((_, i) => i !== hit);
  return EditorSelection.create(left, Math.min(mainIndex > hit ? mainIndex - 1 : mainIndex, left.length - 1));
}

function drawRectangle(view: EditorView, event: MouseEvent): MouseSelectionStyle {
  // From inside what is selected too, instead of the browser's own drag of the text.
  event.preventDefault();
  let before = view.state.selection;
  const start = event.shiftKey ? cornerAt(view.state, before.main.anchor) : cornerUnder(view, event);
  let drawn = event.shiftKey;
  return {
    get(now) {
      const end = cornerUnder(view, now);
      drawn ||= end.line !== start.line || end.column !== start.column;
      return drawn
        ? rectangle(view.state, { ...start, line: Math.min(start.line, view.state.doc.lines) }, end)
        : withCursorAt(before, view.posAtCoords({ x: now.clientX, y: now.clientY }, false));
    },
    update({ docChanged, changes }) {
      if (docChanged) {
        before = before.map(changes);
      }
    },
  };
}

export const rectangles: Extension = [
  EditorView.mouseSelectionStyle.of((view, event) =>
    event.altKey && event.button === 0 && event.detail < 2 ? drawRectangle(view, event) : null,
  ),
  crosshairCursor(),
];
