// SPDX-License-Identifier: MIT
/**
 * Matching two sequences: the rows of two tables, the lines of two texts, or
 * the words of two lines. Everything works on positions, so the callers decide
 * what makes two entries the same.
 *
 * The inputs come from files, so each search has a bound; past it, what is
 * left is matched in order instead of searched.
 */

/** Positions of one entry on the left and the same entry on the right. */
export type Pair = [left: number, right: number];

/** Lets a long run give the browser a turn: null, or a promise to wait for (`sliceTimer`). */
export type Pace = () => Promise<void> | null;

/** After how many rows a long run asks whether to rest. */
const REST_ROWS = 256;

/** Calls `step` for 0 to `count` - 1 with rests between; it stops early where `step` gives false. */
export async function inTurns(count: number, pace: Pace, step: (i: number) => boolean | void): Promise<void> {
  for (let i = 0; i < count; i++) {
    if (step(i) === false) return;
    const wait = i % REST_ROWS === 0 ? pace() : null;
    if (wait) await wait;
  }
}

/** One line of a comparison: an entry on both sides, or on one (the other is -1). */
export interface Placed {
  left: number;
  right: number;
  /** On both sides, but in another order. */
  moved: boolean;
}

/** The largest table one gap may be searched with, and all gaps together. */
const GAP_CELLS = 4_000_000;
const ALL_GAP_CELLS = 40_000_000;
/** The same for finding the entries that are most alike, where each cell costs more. */
const ALIKE_CELLS = 250_000;
const ALL_ALIKE_CELLS = 4_000_000;

/** Marks the entries of the longest run that only goes up. */
function longestRise(values: ArrayLike<number>): Uint8Array {
  const tails: number[] = [];
  const before = new Int32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (values[tails[middle]] < values[i]) low = middle + 1;
      else high = middle;
    }
    before[i] = low > 0 ? tails[low - 1] : -1;
    tails[low] = i;
  }
  const kept = new Uint8Array(values.length);
  for (let i = tails.length > 0 ? tails[tails.length - 1] : -1; i >= 0; i = before[i]) {
    kept[i] = 1;
  }
  return kept;
}

/** Both lists as numbers, the same number for the same text. */
function numbered(left: readonly string[], right: readonly string[]): [Int32Array, Int32Array] {
  const ids = new Map<string, number>();
  const idOf = (text: string): number => {
    let id = ids.get(text);
    if (id === undefined) {
      id = ids.size;
      ids.set(text, id);
    }
    return id;
  };
  return [Int32Array.from(left, idOf), Int32Array.from(right, idOf)];
}

/** Entries that stand exactly once on each side of a gap, kept where their order agrees. */
function anchorsIn(a: Int32Array, b: Int32Array, gap: Gap): Pair[] {
  const seen = new Map<number, { left: number; at: number; right: number; to: number }>();
  for (let i = gap.a0; i < gap.a1; i++) {
    const entry = seen.get(a[i]);
    if (entry) entry.left++;
    else seen.set(a[i], { left: 1, at: i, right: 0, to: -1 });
  }
  for (let j = gap.b0; j < gap.b1; j++) {
    const entry = seen.get(b[j]);
    if (entry) {
      entry.right++;
      entry.to = j;
    }
  }
  const single: Pair[] = [];
  for (const entry of seen.values()) {
    if (entry.left === 1 && entry.right === 1) single.push([entry.at, entry.to]);
  }
  single.sort((x, y) => x[0] - y[0]);
  const kept = longestRise(single.map((pair) => pair[1]));
  return single.filter((_, i) => kept[i] === 1);
}

/** A stretch of both sides still to be matched, ends excluded. */
interface Gap {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

/** The longest common run of a small gap, by the textbook table. */
function searchGap(a: Int32Array, b: Int32Array, gap: Gap, out: Pair[]): void {
  const rows = gap.a1 - gap.a0;
  const cols = gap.b1 - gap.b0;
  const width = cols + 1;
  const best = new Uint16Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      best[i * width + j] =
        a[gap.a0 + i] === b[gap.b0 + j]
          ? best[(i + 1) * width + j + 1] + 1
          : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < rows && j < cols;) {
    if (a[gap.a0 + i] === b[gap.b0 + j]) out.push([gap.a0 + i++, gap.b0 + j++]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
}

/**
 * The entries that are the same on both sides, in an order that holds on both.
 * Entries found once on each side split the lists into gaps, and each gap is
 * searched on its own.
 */
export async function matchSame(
  left: readonly string[],
  right: readonly string[],
  pace: Pace = () => null,
): Promise<Pair[]> {
  const out: Pair[] = [];
  for (const gap of openGaps(left, right, out)) {
    const wait = gap && pace();
    if (wait) await wait;
  }
  return out.sort((x, y) => x[0] - y[0]);
}

/** {@link matchSame} for short lists (the words of a line), without waiting. */
export function matchSameNow(left: readonly string[], right: readonly string[]): Pair[] {
  const out: Pair[] = [];
  const gaps = openGaps(left, right, out);
  while (!gaps.next().done);
  return out.sort((x, y) => x[0] - y[0]);
}

/** Matches gap after gap into `out`, stopping after each so the caller can rest. */
function* openGaps(left: readonly string[], right: readonly string[], out: Pair[]): Generator<Gap> {
  const [a, b] = numbered(left, right);
  const work: Gap[] = [{ a0: 0, a1: a.length, b0: 0, b1: b.length }];
  let spent = 0;
  for (let gap = work.pop(); gap; gap = work.pop()) {
    while (gap.a0 < gap.a1 && gap.b0 < gap.b1 && a[gap.a0] === b[gap.b0]) out.push([gap.a0++, gap.b0++]);
    while (gap.a0 < gap.a1 && gap.b0 < gap.b1 && a[gap.a1 - 1] === b[gap.b1 - 1])
      out.push([--gap.a1, --gap.b1]);
    if (gap.a0 === gap.a1 || gap.b0 === gap.b1) continue;
    const anchors = anchorsIn(a, b, gap);
    if (anchors.length > 0) {
      let { a0, b0 } = gap;
      for (const [i, j] of anchors) {
        out.push([i, j]);
        work.push({ a0, a1: i, b0, b1: j });
        a0 = i + 1;
        b0 = j + 1;
      }
      work.push({ a0, a1: gap.a1, b0, b1: gap.b1 });
      yield gap;
      continue;
    }
    const cells = (gap.a1 - gap.a0) * (gap.b1 - gap.b0);
    if (cells <= GAP_CELLS && spent + cells <= ALL_GAP_CELLS) {
      spent += cells;
      searchGap(a, b, gap, out);
      yield gap;
    }
  }
}

/** Pairs the entries of one gap so that the sum of their likeness is the largest. */
function pairAlike(
  at: Pair,
  rows: number,
  cols: number,
  alike: (left: number, right: number) => number,
  out: Pair[],
): void {
  const width = cols + 1;
  const best = new Float32Array((rows + 1) * width);
  const likeness = new Float32Array(rows * cols);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      const s = alike(at[0] + i, at[1] + j);
      likeness[i * cols + j] = s;
      best[i * width + j] = Math.max(
        best[(i + 1) * width + j],
        best[i * width + j + 1],
        s > 0.5 ? best[(i + 1) * width + j + 1] + s : 0,
      );
    }
  }
  for (let i = 0, j = 0; i < rows && j < cols;) {
    const s = likeness[i * cols + j];
    const value = best[i * width + j];
    if (s > 0.5 && value === Math.fround(best[(i + 1) * width + j + 1] + s))
      out.push([at[0] + i++, at[1] + j++]);
    else if (value === best[(i + 1) * width + j]) i++;
    else j++;
  }
}

/**
 * `pairs` (in order), with what is left between them paired by likeness:
 * `alike` says how much two entries have in common, from 0 to 1.
 */
export async function pairSimilar(
  pairs: readonly Pair[],
  leftCount: number,
  rightCount: number,
  alike: (left: number, right: number) => number,
  pace: Pace = () => null,
): Promise<Pair[]> {
  const all = pairs.slice();
  let left = 0;
  let right = 0;
  let spent = 0;
  for (const [i, j] of [...pairs, [leftCount, rightCount]]) {
    const rows = i - left;
    const cols = j - right;
    if (rows > 0 && cols > 0) {
      if (rows * cols > ALIKE_CELLS || spent + rows * cols > ALL_ALIKE_CELLS) {
        for (let k = 0; k < Math.min(rows, cols); k++) all.push([left + k, right + k]);
      } else {
        spent += rows * cols;
        pairAlike([left, right], rows, cols, alike, all);
      }
      const wait = pace();
      if (wait) await wait;
    }
    left = i + 1;
    right = j + 1;
  }
  return all.sort((x, y) => x[1] - y[1]);
}

/**
 * One order through both sides: the right side's, with what only the left has
 * put where it stood. `pairs` is ordered by its right positions. Pairs whose
 * order changed are marked as moved, as few of them as possible.
 */
export function weave(pairs: readonly Pair[], leftCount: number, rightCount: number): Placed[] {
  const kept = longestRise(pairs.map((pair) => pair[0]));
  const used = new Uint8Array(leftCount);
  const leftOf = new Int32Array(rightCount).fill(-1);
  const moved = new Uint8Array(rightCount);
  pairs.forEach(([i, j], n) => {
    used[i] = 1;
    leftOf[j] = i;
    moved[j] = kept[n] ? 0 : 1;
  });
  // What was removed stands before what was added in its place.
  const removedBefore = new Int32Array(rightCount);
  for (let j = rightCount - 1, end = leftCount; j >= 0; j--) {
    if (leftOf[j] >= 0 && !moved[j]) end = leftOf[j];
    removedBefore[j] = end;
  }
  const placed: Placed[] = [];
  let next = 0;
  const removedUpTo = (end: number): void => {
    for (; next < end; next++) {
      if (!used[next]) placed.push({ left: next, right: -1, moved: false });
    }
  };
  for (let j = 0; j < rightCount; j++) {
    removedUpTo(removedBefore[j]);
    placed.push({ left: leftOf[j], right: j, moved: moved[j] === 1 });
  }
  removedUpTo(leftCount);
  return placed;
}
