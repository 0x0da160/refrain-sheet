// SPDX-License-Identifier: MIT
/**
 * What the code editor marks in a JSON or YAML text: the bracket beside the
 * caret with its partner, and the syntax error with its line's number (looks
 * in `src/styles/code-editor.css`).
 */
import { RangeSet, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import {
  Decoration,
  GutterMarker,
  ViewPlugin,
  gutterLineClass,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';
import { opensPair, partnerOf, type DataBracket } from '../../core/source/data-syntax';
import { readerOf, sourceLanguage } from './line-reader';

/** The partner of a bracket is looked for this many characters away. */
const MAX_PAIR_DISTANCE = 256 * 1024;

/** Mark the syntax error at this offset, or none (null). */
export const setProblem = StateEffect.define<number | null>();

const problem = StateField.define<number | null>({
  create: () => null,
  update(offset, transaction) {
    const next = transaction.effects.find((effect) => effect.is(setProblem));
    // Until the next check the error moves with the text it is in.
    return next ? next.value : offset === null ? null : transaction.changes.mapPos(offset);
  },
  provide: (field) => gutterLineClass.compute([field, 'doc'], (state) => problemLine(state)),
});

const PROBLEM_LINE = new (class extends GutterMarker {
  override elementClass = 'has-problem';
})();

/** Where the error is; the text may have become shorter than when it was found. */
function problemOffset(state: EditorState): number | null {
  const offset = state.field(problem);
  return offset === null ? null : Math.min(offset, state.doc.length);
}

function problemLine(state: EditorState): RangeSet<GutterMarker> {
  const offset = problemOffset(state);
  return offset === null ? RangeSet.empty : RangeSet.of(PROBLEM_LINE.range(state.doc.lineAt(offset).from));
}

const PROBLEM = Decoration.mark({ class: 'code-problem' });
const BRACKET = Decoration.mark({ class: 'code-bracket' });

/** The mark under what the error is on: its token, or one character; at the line's end, the last one. */
function problemMark(view: EditorView): DecorationSet {
  const offset = problemOffset(view.state);
  if (offset === null || offset < view.viewport.from || offset > view.viewport.to) {
    return Decoration.none;
  }
  const line = view.state.doc.lineAt(offset);
  const at = offset - line.from;
  const token = readerOf(view)
    .tokens(line.number)
    .find((each) => each.from <= at && at < each.to);
  const from = token ? token.from : Math.max(0, Math.min(at, line.length - 1));
  const to = token ? token.to : Math.min(line.length, from + 1);
  return to > from ? Decoration.set(PROBLEM.range(line.from + from, line.from + to)) : Decoration.none;
}

/** The brackets of a line, in order. */
function bracketsOf(view: EditorView, number: number): DataBracket[] {
  const line = view.state.doc.line(number);
  const found: DataBracket[] = [];
  for (const token of readerOf(view).tokens(number)) {
    const char = line.text[token.from];
    if (token.kind === 'punct' && token.to - token.from === 1 && '{}[]'.includes(char)) {
      found.push({ offset: line.from + token.from, char: char as DataBracket['char'] });
    }
  }
  return found;
}

/** The brackets after an opening one, or those before a closing one, the nearest first. */
function* bracketsFrom(view: EditorView, bracket: DataBracket): Iterable<DataBracket> {
  const { doc } = view.state;
  const forward = opensPair(bracket);
  const start = doc.lineAt(bracket.offset).number;
  const { first } = readerOf(view);
  for (let number = start; number >= first && number <= doc.lines; number += forward ? 1 : -1) {
    const line = doc.line(number);
    if ((forward ? line.from - bracket.offset : bracket.offset - line.to) > MAX_PAIR_DISTANCE) {
      return;
    }
    const found = bracketsOf(view, number);
    for (const other of forward ? found : found.reverse()) {
      if (forward ? other.offset > bracket.offset : other.offset < bracket.offset) {
        yield other;
      }
    }
  }
}

/** The bracket just after the caret, else the one just before it, and its partner. */
function bracketMarks(view: EditorView): DecorationSet {
  const { doc, selection } = view.state;
  const language = view.state.field(sourceLanguage);
  if (language !== 'json' && language !== 'yaml') {
    return Decoration.none;
  }
  const caret = selection.main.head;
  const near = bracketsOf(view, doc.lineAt(caret).number);
  const bracket =
    near.find(({ offset }) => offset === caret) ?? near.find(({ offset }) => offset === caret - 1);
  const partner = bracket ? partnerOf(bracket, bracketsFrom(view, bracket)) : null;
  if (!bracket || partner === null) {
    return Decoration.none;
  }
  return Decoration.set(
    [bracket.offset, partner].sort((a, b) => a - b).map((offset) => BRACKET.range(offset, offset + 1)),
  );
}

/** Whether an update changed what the marks are drawn from. */
function redraws({ docChanged, startState, state }: ViewUpdate): boolean {
  return docChanged || startState.field(sourceLanguage) !== state.field(sourceLanguage);
}

/** The marks, for an editor with the `lineReader`. */
export const dataMarks: Extension = [
  problem,
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = problemMark(view);
      }

      update(update: ViewUpdate): void {
        const moved = update.startState.field(problem) !== update.state.field(problem);
        if (moved || update.viewportChanged || redraws(update)) {
          this.decorations = problemMark(update.view);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = bracketMarks(view);
      }

      update(update: ViewUpdate): void {
        if (update.selectionSet || redraws(update)) {
          this.decorations = bracketMarks(update.view);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
];
