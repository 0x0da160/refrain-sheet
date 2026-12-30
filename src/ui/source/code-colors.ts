// SPDX-License-Identifier: MIT
/**
 * Colours the code editor's text by its language, with the app's own readers
 * (`src/core/source/code-syntax.ts`). Only the lines on the screen are read,
 * so the length of the text does not matter.
 */
import { RangeSetBuilder, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import {
  Decoration,
  type EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { tokenizeCodeLine, type CodeLanguage } from '../../core/source/code-syntax';
import { START_STATE, type DataLineState } from '../../core/source/data-syntax';
import { TOKEN_CLASS } from './code-layer';

/** Lines read at once, to know what is open (a comment, a string) where the screen starts. */
const MAX_READ_AHEAD = 20_000;

/** Past `MAX_READ_AHEAD`, reading starts this many lines before the screen, as if nothing were open there. */
const NEARBY_LINES = 500;

/** A longer line is not coloured: it would be read again at each typed character. */
const MAX_COLORED_LINE = 20_000;

const MARK = Object.fromEntries(
  Object.entries(TOKEN_CLASS).map(([kind, className]) => [kind, Decoration.mark({ class: className })]),
);

/** Colour the text by another language, or not at all (null). */
export const setCodeLanguage = StateEffect.define<CodeLanguage | null>();

const codeLanguage = StateField.define<CodeLanguage | null>({
  create: () => null,
  update: (language, transaction) =>
    transaction.effects.reduce((now, effect) => (effect.is(setCodeLanguage) ? effect.value : now), language),
});

class CodeColors {
  decorations: DecorationSet;
  /** What the line before each line leaves open, as far down as read: `open[0]` is line 1's. */
  private readonly open: DataLineState[] = [START_STATE];

  constructor(view: EditorView) {
    this.decorations = this.draw(view);
  }

  update(update: ViewUpdate): void {
    const changed = update.startState.field(codeLanguage) !== update.state.field(codeLanguage);
    if (changed) {
      this.open.length = 1;
    } else if (update.docChanged) {
      this.open.length = Math.min(this.open.length, firstChangedLine(update));
    }
    if (changed || update.docChanged || update.viewportChanged) {
      this.decorations = this.draw(update.view);
    }
  }

  private draw(view: EditorView): DecorationSet {
    const language = view.state.field(codeLanguage);
    if (language === null) {
      return Decoration.none;
    }
    const { doc } = view.state;
    const marks = new RangeSetBuilder<Decoration>();
    let drawn = 0;
    for (const { from, to } of view.visibleRanges) {
      const first = Math.max(doc.lineAt(from).number, drawn + 1);
      drawn = Math.max(drawn, doc.lineAt(to).number);
      this.readLines(language, doc, first, drawn, marks);
    }
    return marks.finish();
  }

  /** Reads on to `last`, and marks the lines from `first`. */
  private readLines(
    language: CodeLanguage,
    doc: Text,
    first: number,
    last: number,
    marks: RangeSetBuilder<Decoration>,
  ): void {
    const near = first - this.open.length <= MAX_READ_AHEAD;
    let at = near ? Math.min(first, this.open.length) : first - NEARBY_LINES;
    let state = near ? this.open[at - 1] : START_STATE;
    for (; at <= last; at += 1) {
      const line = doc.line(at);
      if (line.length <= MAX_COLORED_LINE) {
        const read = tokenizeCodeLine(language, line.text, state);
        state = read.state;
        for (const token of at >= first ? read.tokens : []) {
          if (token.to > token.from) {
            marks.add(line.from + token.from, line.from + token.to, MARK[token.kind]);
          }
        }
      }
      if (near) {
        this.open[at] = state;
      }
    }
  }
}

/** The first line whose text an update changed. */
function firstChangedLine(update: ViewUpdate): number {
  let first = update.startState.doc.length;
  update.changes.iterChangedRanges((from) => {
    first = Math.min(first, from);
  });
  return update.startState.doc.lineAt(first).number;
}

/** The colours, for a text whose language `setCodeLanguage` tells. */
export const codeColors: Extension = [
  codeLanguage,
  ViewPlugin.fromClass(CodeColors, { decorations: (plugin) => plugin.decorations }),
];
