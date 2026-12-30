// SPDX-License-Identifier: MIT
/**
 * How each line of a file with mixed line endings ends, in a column beside
 * the line numbers (View > Show Invisible Characters): beside the text, so
 * that the odd ones stand out in a long file and no line gets longer.
 */
import { StateEffect, StateField, type Extension, type Transaction } from '@codemirror/state';
import { gutter, GutterMarker } from '@codemirror/view';
import type { LineEnding } from '../../core/interchange/text-file';
import { el } from '../dom';

interface LineEndings {
  /** How each line ends, from the first; the last one ends with the text. */
  readonly each: readonly LineEnding[];
  /** The one most lines have. */
  readonly usual: LineEnding;
}

/** Shows these in place of those before. */
export const setLineEndings = StateEffect.define<LineEndings>();

/**
 * The endings after an edit, until they are worked out again from the file: a
 * line keeps its own, and a new one ends as the line above it does. That is
 * what a save does too, unless a line was moved or pasted from elsewhere.
 */
function afterEdit(endings: LineEndings, { startState, state, changes }: Transaction): LineEndings {
  const { each, usual } = endings;
  const next: LineEnding[] = [];
  let read = 0;
  let isMoved = false;
  changes.iterChanges((fromA, toA, fromB, toB) => {
    const lastA = startState.doc.lineAt(toA);
    const lastB = state.doc.lineAt(toB);
    const first = startState.doc.lineAt(fromA).number - 1;
    const last = lastA.number - 1;
    const lines = lastB.number - state.doc.lineAt(fromB).number + 1;
    isMoved ||= lines !== last - first + 1;
    for (; read < first; read += 1) {
      next.push(each[read]);
    }
    // An edit that stops where a line starts leaves that line whole, with its own ending.
    const isLastWhole = lastA.from === toA && lastB.from === toB;
    const edited = isLastWhole ? last : last + 1;
    // Where two edits meet in a line, the first one has written its ending.
    for (let line = read - first; line < lines; line += 1) {
      const from = isLastWhole && line === lines - 1 ? last : first + line < edited ? first + line : -1;
      next.push(each[from] ?? next[next.length - 1] ?? usual);
    }
    read = last + 1;
  });
  if (!isMoved) {
    return endings;
  }
  for (; read < each.length; read += 1) {
    next.push(each[read]);
  }
  return { each: next.slice(0, state.doc.lines - 1), usual };
}

class EndingMarker extends GutterMarker {
  constructor(
    private readonly ending: LineEnding,
    private readonly isOdd: boolean,
  ) {
    super();
  }

  override eq(other: EndingMarker): boolean {
    return other.ending === this.ending && other.isOdd === this.isOdd;
  }

  override toDOM(): Node {
    return el('span', {
      className: this.isOdd ? 'line-ending is-odd' : 'line-ending',
      text: this.ending.toUpperCase(),
    });
  }
}

const shown = StateField.define<LineEndings>({
  create: () => ({ each: [], usual: 'lf' }),
  update(value, transaction) {
    const next = transaction.effects.find((effect) => effect.is(setLineEndings));
    return next ? next.value : transaction.docChanged ? afterEdit(value, transaction) : value;
  },
});

/** The column, showing what `setLineEndings` tells. */
export const lineEndingGutter: Extension = [
  shown,
  gutter({
    class: 'cm-line-endings',
    lineMarker(view, { from }) {
      const { each, usual } = view.state.field(shown);
      const ending = each[view.state.doc.lineAt(from).number - 1] as LineEnding | undefined;
      return ending ? new EndingMarker(ending, ending !== usual) : null;
    },
    lineMarkerChange: (update) => update.startState.field(shown) !== update.state.field(shown),
    initialSpacer: () => new EndingMarker('crlf', true),
  }),
];
