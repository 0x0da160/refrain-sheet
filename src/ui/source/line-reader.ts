// SPDX-License-Identifier: MIT
/**
 * Reads the lines of the code editor's text into their tokens, with the app's
 * own readers (`src/core/source/data-syntax.ts`, `src/core/source/code-syntax.ts`).
 * What a line means can depend on the lines above it (an open comment or
 * string), so it keeps what each line read leaves open. Only the lines asked
 * for, and those above them, are read: the length of the text does not matter.
 */
import { StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { tokenizeCodeLine, type CodeLanguage } from '../../core/source/code-syntax';
import {
  START_STATE,
  tokenizeDataLine,
  type DataLanguage,
  type DataLineState,
  type DataToken,
} from '../../core/source/data-syntax';

export type SourceLanguage = DataLanguage | CodeLanguage;

/** Lines read at once, to know what is open where the line asked for starts. */
const MAX_READ_AHEAD = 20_000;

/** Past `MAX_READ_AHEAD`, reading starts this many lines before the one asked for, as if nothing were open there. */
const NEARBY_LINES = 500;

/** A longer line has no tokens: it would be read again at each typed character. */
const MAX_LINE = 256 * 1024;

/** The tokens of this many lines are kept until the text changes. */
const MAX_KEPT = 2_000;

/** Read the text as another language, or as none (null). */
export const setSourceLanguage = StateEffect.define<SourceLanguage | null>();

export const sourceLanguage = StateField.define<SourceLanguage | null>({
  create: () => null,
  update: (language, transaction) =>
    transaction.effects.reduce(
      (now, effect) => (effect.is(setSourceLanguage) ? effect.value : now),
      language,
    ),
});

class LineReader {
  /** The first line whose tokens can be told without starting again further up. */
  first = 1;
  /** What the line before each line leaves open, from `first` as far down as read. */
  private open: DataLineState[] = [START_STATE];
  private readonly kept = new Map<number, readonly DataToken[]>();

  constructor(private readonly view: EditorView) {}

  update(update: ViewUpdate): void {
    if (update.startState.field(sourceLanguage) !== update.state.field(sourceLanguage)) {
      this.startAt(1);
    } else if (update.docChanged) {
      const changed = firstChangedLine(update);
      if (changed < this.first) {
        this.startAt(1);
      } else {
        this.open.length = Math.min(this.open.length, changed - this.first + 1);
        this.kept.clear();
      }
    }
  }

  private startAt(line: number): void {
    this.first = line;
    this.open = [START_STATE];
    this.kept.clear();
  }

  /** The tokens of a line (from 1), in order; none for a text without a language. */
  tokens(line: number): readonly DataToken[] {
    const { doc } = this.view.state;
    const language = this.view.state.field(sourceLanguage);
    const kept = this.kept.get(line);
    if (kept || language === null) {
      return kept ?? [];
    }
    if (line < this.first || line - this.first - this.open.length >= MAX_READ_AHEAD) {
      this.startAt(line <= MAX_READ_AHEAD ? 1 : line - NEARBY_LINES);
    }
    if (this.kept.size >= MAX_KEPT) {
      this.kept.clear();
    }
    let tokens: readonly DataToken[] = [];
    for (let at = Math.min(line, this.first + this.open.length - 1); at <= line; at += 1) {
      tokens = this.readLine(language, doc, at);
    }
    this.kept.set(line, tokens);
    return tokens;
  }

  private readLine(language: SourceLanguage, doc: Text, at: number): readonly DataToken[] {
    const { text } = doc.line(at);
    const state = this.open[at - this.first];
    const read =
      text.length > MAX_LINE
        ? { tokens: [], state }
        : language === 'json' || language === 'yaml'
          ? tokenizeDataLine(language, text, state)
          : tokenizeCodeLine(language, text, state);
    this.open[at - this.first + 1] = read.state;
    return read.tokens;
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

const reader = ViewPlugin.fromClass(LineReader);

/** The reader of the editor's lines, up to date with its text. */
export function readerOf(view: EditorView): LineReader {
  return view.plugin(reader)!;
}

/** The reader, for a text whose language `setSourceLanguage` tells. */
export const lineReader: Extension = [sourceLanguage, reader];
