// SPDX-License-Identifier: MIT
/**
 * Several cursors in the code editor: what is typed goes in at each one.
 * Edit > Select and a click with Alt, or with Ctrl (Cmd on a Mac), add them,
 * and Escape leaves the last one. CodeMirror types, deletes, copies and
 * pastes at all of them.
 */
import { addCursorAbove, addCursorBelow } from '@codemirror/commands';
import { EditorSelection, EditorState, type Extension, type SelectionRange } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import type { AddCursors, CursorsAdded } from '../../app/ports/source-port';
import { isMacPlatform } from '../../app/shortcuts';
import { MAX_CURSORS, nextSame, sameAs, wordAt } from '../../core/source/occurrences';
import './change-at-cursors';
import { cornerAt, rectangle, rectangles } from './rectangle';

export const manyCursors: Extension = [
  EditorState.allowMultipleSelections.of(true),
  EditorView.clickAddsSelectionRange.of(
    (event) => event.altKey || (isMacPlatform() ? event.metaKey : event.ctrlKey),
  ),
  // With one cursor, Escape is not used here: it lets Tab leave the editor.
  keymap.of([{ key: 'Escape', run: leaveOne, stopPropagation: true }]),
  rectangles,
];

function leaveOne(view: EditorView): boolean {
  const { ranges, main } = view.state.selection;
  if (ranges.length === 1) {
    return false;
  }
  view.dispatch({ selection: EditorSelection.create([main]), userEvent: 'select' });
  return true;
}

export const nothingSelected = ({ selection }: EditorState): boolean =>
  selection.ranges.every((range) => range.empty);

/** Adds cursors to `view`, whose text is `text`. */
export function addCursors(view: EditorView, text: string, add: AddCursors): CursorsAdded {
  switch (add) {
    case 'above':
      return addCursorAbove(view) ? 'added' : 'none';
    case 'below':
      return addCursorBelow(view) ? 'added' : 'none';
    case 'lineEnds':
      return atLineEnds(view);
    case 'rectangle':
      return toRectangle(view);
    case 'nextSame':
      return selectWords(view) ?? selectNext(view, text);
    case 'allSame':
      return selectWords(view) === 'noWord' ? 'noWord' : selectAll(view, text);
  }
}

/** Selects the word at each cursor that selects nothing; null when all of them select something. */
function selectWords(view: EditorView): 'added' | 'noWord' | null {
  const { doc, selection } = view.state;
  if (selection.ranges.every((range) => !range.empty)) {
    return null;
  }
  const words = selection.ranges.map((range) => {
    const line = doc.lineAt(range.head);
    const word = range.empty ? wordAt(line.text, range.head - line.from) : null;
    return word ? EditorSelection.range(line.from + word.from, line.from + word.to) : range;
  });
  if (words[selection.mainIndex].empty) {
    return 'noWord';
  }
  select(view, words, selection.mainIndex);
  return 'added';
}

function selectNext(view: EditorView, text: string): CursorsAdded {
  const { ranges, main } = view.state.selection;
  const next = nextSame(text, main, ranges);
  if (!next) {
    return 'none';
  }
  if (ranges.length >= MAX_CURSORS) {
    return 'tooMany';
  }
  // The new one is the main one: the on-screen keyboard and the input of
  // Japanese follow that one, and it is the one in view.
  select(view, [...ranges, EditorSelection.range(next.from, next.to)], ranges.length);
  view.dispatch({ effects: EditorView.scrollIntoView(next.to, { y: 'nearest', yMargin: 40 }) });
  return 'added';
}

function selectAll(view: EditorView, text: string): CursorsAdded {
  const { main } = view.state.selection;
  // The one selected stays the main one, so the others are looked for before it and after it.
  const same: SelectionRange[] = [];
  const add = (from: number, to: number): boolean =>
    same.push(EditorSelection.range(from, to)) <= MAX_CURSORS;
  for (const { from, to } of sameAs(text, main)) {
    if (to > main.from) break;
    if (!add(from, to)) return 'tooMany';
  }
  const mainIndex = same.length;
  same.push(main);
  for (const { from, to } of sameAs(text, main, main.to)) {
    if (!add(from, to)) return 'tooMany';
  }
  if (same.length === 1) {
    return 'none';
  }
  select(view, same, mainIndex);
  return 'added';
}

/** A cursor at the end of each line selected. */
function atLineEnds(view: EditorView): CursorsAdded {
  const { doc, selection } = view.state;
  const ends = new Set<number>();
  for (const { from, to } of selection.ranges) {
    const last = doc.lineAt(to);
    // A last line of which only the start is reached is not among them.
    const stop = last.from === to && from < to ? last.number - 1 : last.number;
    for (let line = doc.lineAt(from).number; line <= stop; line++) {
      ends.add(doc.line(line).to);
      if (ends.size > MAX_CURSORS) return 'tooMany';
    }
  }
  if (ends.size < 2) {
    return 'none';
  }
  const cursors = [...ends].map((end) => EditorSelection.cursor(end));
  select(view, cursors, cursors.length - 1);
  return 'added';
}

/** The rectangle with the ends of the selection as its corners. */
function toRectangle(view: EditorView): CursorsAdded {
  const { state } = view;
  const { anchor, head, from, to } = state.selection.main;
  // A last line of which only the start is reached is not part of it, and the line before it is from its start.
  const reached = state.doc.lineAt(to);
  const until = from < to && reached.from === to ? state.doc.lineAt(to - 1).from : to;
  const corner = (offset: number): number => (offset === to ? until : offset);
  const lines = state.doc.lineAt(until).number - state.doc.lineAt(from).number + 1;
  if (lines < 2) {
    return 'none';
  }
  if (lines > MAX_CURSORS) {
    return 'tooMany';
  }
  const selection = rectangle(state, cornerAt(state, corner(anchor)), cornerAt(state, corner(head)));
  view.dispatch({ selection, userEvent: 'select' });
  return 'added';
}

function select(view: EditorView, ranges: readonly SelectionRange[], mainIndex: number): void {
  view.dispatch({ selection: EditorSelection.create(ranges, mainIndex), userEvent: 'select' });
}
