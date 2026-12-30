// SPDX-License-Identifier: MIT
/** Marks what Find found in the code editor's text: every match on the screen, and the current one. */
import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  type EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { TextRange } from '../find/marks';

/** The matches in the text, from its start to its end, and the index of the current one (-1 for none). */
interface Found {
  readonly ranges: readonly TextRange[];
  readonly current: number;
}

const NOTHING: Found = { ranges: [], current: -1 };

/** Mark these matches in place of those marked before. */
export const setFound = StateEffect.define<Found>();

const found = StateField.define<Found>({
  create: () => NOTHING,
  update(value, transaction) {
    const next = transaction.effects.find((effect) => effect.is(setFound));
    // Typing moves the text under the marks, so they go until Find sets them again.
    return next ? next.value : transaction.docChanged ? NOTHING : value;
  },
});

const HIT = Decoration.mark({ tagName: 'mark', class: 'find-hit' });
const CURRENT_HIT = Decoration.mark({ tagName: 'mark', class: 'find-hit find-hit-current' });

/** The index of the first of `ranges` that ends after `offset`. */
function firstAfter(ranges: readonly TextRange[], offset: number): number {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle].end > offset) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

function draw(view: EditorView): DecorationSet {
  const { ranges, current } = view.state.field(found);
  const marks = new RangeSetBuilder<Decoration>();
  let next = 0;
  for (const { from, to } of view.visibleRanges) {
    next = Math.max(next, firstAfter(ranges, from));
    for (; next < ranges.length && ranges[next].start < to; next += 1) {
      const { start, end } = ranges[next];
      if (end > start && end <= view.state.doc.length) {
        marks.add(start, end, next === current ? CURRENT_HIT : HIT);
      }
    }
  }
  return marks.finish();
}

/** The marks, for the matches `setFound` tells. */
export const foundMarks: Extension = [
  found,
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = draw(view);
      }

      update(update: ViewUpdate): void {
        if (update.viewportChanged || update.startState.field(found) !== update.state.field(found)) {
          this.decorations = draw(update.view);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
];
