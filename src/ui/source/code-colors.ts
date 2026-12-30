// SPDX-License-Identifier: MIT
/** Colours the lines of the code editor's text that are on the screen, by what `./line-reader.ts` reads in them. */
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  Decoration,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';
import type { DataToken } from '../../core/source/data-syntax';
import { readerOf, sourceLanguage } from './line-reader';

/** The class of each kind of token (colours in `syntax.css`). */
const TOKEN_CLASS: Record<DataToken['kind'], string> = {
  key: 'syn-key',
  string: 'syn-string',
  number: 'syn-number',
  literal: 'syn-literal',
  punct: 'syn-punct',
  comment: 'syn-comment',
  anchor: 'syn-anchor',
  tag: 'syn-anchor',
  marker: 'syn-marker',
  plain: 'syn-plain',
  keyword: 'syn-key',
  variable: 'syn-anchor',
  alert: 'syn-alert',
};

const MARK = Object.fromEntries(
  Object.entries(TOKEN_CLASS).map(([kind, className]) => [kind, Decoration.mark({ class: className })]),
);

function draw(view: EditorView): DecorationSet {
  if (view.state.field(sourceLanguage) === null) {
    return Decoration.none;
  }
  const { doc } = view.state;
  const reader = readerOf(view);
  const marks = new RangeSetBuilder<Decoration>();
  // A very long line is on the screen in part: what is left out lies between two ranges.
  for (const { from, to } of view.visibleRanges) {
    for (let line = doc.lineAt(from); ; line = doc.line(line.number + 1)) {
      for (const token of reader.tokens(line.number)) {
        const start = Math.max(from, line.from + token.from);
        const end = Math.min(to, line.from + token.to);
        if (end > start) {
          marks.add(start, end, MARK[token.kind]);
        }
      }
      if (line.to >= to) {
        break;
      }
    }
  }
  return marks.finish();
}

/** The colours, for an editor with the `lineReader`. */
export const codeColors: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = draw(view);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.field(sourceLanguage) !== update.state.field(sourceLanguage)
      ) {
        this.decorations = draw(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
