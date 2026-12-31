// SPDX-License-Identifier: MIT
/**
 * Long work that can pause. It is written once, as a generator, and serves
 * both who can wait for it ({@link runInSlices}: the browser has its turn in
 * between, so the screen goes on and shows how far the work is) and who needs
 * the result at once ({@link runAtOnce}).
 */
import { sliceTimer } from './scheduler';

/** Gives, whenever it can pause, how much of the work is done (0 to 1), and the result at the end. */
export type PacedWork<T> = Generator<number, T, void>;

/** Do all of `work` now. */
export function runAtOnce<T>(work: PacedWork<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) {
      return step.value;
    }
  }
}

/** Do `work` in slices, with the browser's turn between them. `onProgress` is told before each turn how much is done. */
export async function runInSlices<T>(work: PacedWork<T>, onProgress?: (done: number) => void): Promise<T> {
  const pause = sliceTimer();
  let done = 0;
  for (;;) {
    const step = work.next();
    if (step.done) {
      return step.value;
    }
    // Work that looks through the same thing twice starts again at 0.
    done = Math.max(done, step.value);
    const turn = pause();
    if (turn !== null) {
      onProgress?.(done);
      await turn;
    }
  }
}

/** `work`, which ends with null once `isStopped` says so where it can pause. */
export function* stoppable<T>(work: PacedWork<T>, isStopped: () => boolean): PacedWork<T | null> {
  for (;;) {
    const step = work.next();
    if (step.done) {
      return step.value;
    }
    yield step.value;
    if (isStopped()) {
      return null;
    }
  }
}

/** `work` as one part of a larger one, which it takes from `from` to `to`. */
export function* asPart<T>(work: PacedWork<T>, from: number, to: number): PacedWork<T> {
  for (;;) {
    const step = work.next();
    if (step.done) {
      return step.value;
    }
    yield from + (to - from) * step.value;
  }
}
