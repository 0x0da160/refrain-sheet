// SPDX-License-Identifier: MIT
/**
 * The one pass over the changes of many cursors
 * (`src/ui/source/change-at-cursors.ts`) against CodeMirror's own
 * `changeByRange`, which it stands in for: the same text, the same cursors,
 * and every position of the old text at the same place in the new one.
 */
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';

const itsOwn = EditorState.prototype.changeByRange;

beforeAll(async () => {
  await import('../../../src/ui/source/change-at-cursors');
});

type Change = Parameters<EditorState['changeByRange']>[0];

/** What is done at one cursor: the text replaced reaches `before` and `after` past what is selected. */
interface Step {
  readonly before: number;
  readonly after: number;
  readonly insert: string;
  /** Where the cursor is afterwards, from the start of the text put in; -1 leaves it, and the text, alone. */
  readonly caret: number;
  readonly selects: boolean;
}

const TEXT = 'one\ntwo\n\n\nthree four\n  five\n';

const step: fc.Arbitrary<Step> = fc.record({
  before: fc.integer({ min: 0, max: 2 }),
  after: fc.integer({ min: 0, max: 2 }),
  insert: fc.constantFrom('', 'x', 'ab\n', '  '),
  caret: fc.integer({ min: -1, max: 3 }),
  selects: fc.boolean(),
});

const selected = fc.array(
  fc.tuple(fc.integer({ min: 0, max: TEXT.length }), fc.integer({ min: 0, max: 3 }), fc.boolean()),
  { minLength: 1, maxLength: 8 },
);

function stateWith(ranges: ReadonlyArray<readonly [at: number, length: number, back: boolean]>): EditorState {
  const made = ranges.map(([at, length, back]) => {
    const to = Math.min(at + length, TEXT.length);
    return back ? EditorSelection.range(to, at) : EditorSelection.range(at, to);
  });
  return EditorState.create({
    doc: TEXT,
    selection: EditorSelection.create(made, made.length - 1),
    extensions: EditorState.allowMultipleSelections.of(true),
  });
}

/** Counts its calls, as CodeMirror's paste does. */
function doing(steps: readonly Step[]): Change {
  let calls = 0;
  return (range: SelectionRange) => {
    const { before, after, insert, caret, selects } = steps[calls++ % steps.length];
    if (caret < 0) {
      return { range };
    }
    const from = Math.max(range.from - before, 0);
    const to = Math.min(range.to + after, TEXT.length);
    const head = from + Math.min(caret, insert.length);
    return {
      changes: { from, to, insert },
      range: selects ? EditorSelection.range(from, head) : EditorSelection.cursor(head, -1),
    };
  };
}

function outcome(state: EditorState, by: typeof itsOwn, steps: readonly Step[]): unknown {
  const { changes, selection } = by.call(state, doing(steps));
  const places = Array.from(TEXT + '.', (_, at) => [changes.mapPos(at, -1), changes.mapPos(at, 1)]);
  return {
    text: changes.apply(state.doc).toString(),
    cursors: selection.ranges.map((r) => [r.anchor, r.head, r.assoc]),
    places,
  };
}

describe('changes at many cursors in one pass', () => {
  it('come out as CodeMirror’s own, wherever the cursors are and whatever is done at them', async () => {
    await fc.assert(
      fc.property(selected, fc.array(step, { minLength: 1, maxLength: 8 }), (ranges, steps) => {
        const state = stateWith(ranges);
        expect(outcome(state, EditorState.prototype.changeByRange, steps)).toEqual(
          outcome(state, itsOwn, steps),
        );
      }),
      { numRuns: 2_000 },
    );
  });

  it('take a moment with 10,000 cursors', () => {
    const lines = Array.from({ length: 10_000 }, (_, i) => i * 4);
    const state = EditorState.create({
      doc: 'abc\n'.repeat(lines.length),
      selection: EditorSelection.create(lines.map((at) => EditorSelection.cursor(at))),
      extensions: EditorState.allowMultipleSelections.of(true),
    });
    const started = performance.now();
    const { state: after } = state.update(state.replaceSelection('x'));
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(after.doc.line(10_000).text).toBe('xabc');
    expect(after.selection.ranges[9_999].head).toBe(9_999 * 5 + 1);
  });
});
