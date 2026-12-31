// SPDX-License-Identifier: MIT
/** Long work that can pause: done at once, or in slices with the browser's turn between them. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asPart, runAtOnce, runInSlices, stoppable, type PacedWork } from '../../src/core/paced-work';

/** Work whose result is what was done so far, step by step. */
function* count(steps: number, seen: number[] = []): PacedWork<number[]> {
  for (let i = 0; i < steps; i++) {
    seen.push(i);
    yield (i + 1) / steps;
  }
  return seen;
}

/** Make every look at the clock find the slice over. */
function eachLookEndsTheSlice() {
  let clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('work that can pause', () => {
  it('gives the same result at once and in slices', async () => {
    expect(runAtOnce(count(5))).toEqual([0, 1, 2, 3, 4]);
    expect(await runInSlices(count(5))).toEqual([0, 1, 2, 3, 4]);
  });

  it('lets other things run between two slices, after it told how far it is', async () => {
    eachLookEndsTheSlice();
    const seen: number[] = [];
    const told: number[] = [];
    let turns = 0;
    const timer = setInterval(() => (turns += 1), 0);
    await runInSlices(count(4, seen), (done) => told.push(done));
    clearInterval(timer);
    expect(told).toEqual([0.25, 0.5, 0.75, 1]);
    expect(turns).toBeGreaterThan(0);
  });

  it('does not pause while a slice has time left', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const onProgress = vi.fn();
    await runInSlices(count(100), onProgress);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('never says that less is done than before', async () => {
    eachLookEndsTheSlice();
    // It looks for one thing, does not find it, and looks for another from the start.
    const work = function* (): PacedWork<string> {
      yield* count(3);
      yield* count(2);
      return 'found';
    };
    const told: number[] = [];
    expect(await runInSlices(work(), (done) => told.push(done))).toBe('found');
    expect(told).toEqual([1 / 3, 2 / 3, 1, 1, 1]);
  });

  it('hands on what goes wrong in it', async () => {
    const work = function* (): PacedWork<void> {
      yield 0.5;
      throw new RangeError('too large');
    };
    expect(() => runAtOnce(work())).toThrow('too large');
    await expect(runInSlices(work())).rejects.toThrow('too large');
  });

  it('ends without a result once it is stopped, and only then', async () => {
    eachLookEndsTheSlice();
    const seen: number[] = [];
    let isStopped = false;
    const work = stoppable(count(6, seen), () => isStopped);
    const stopped = runInSlices(work, (done) => {
      isStopped = done >= 0.5;
    });
    expect(await stopped).toBeNull();
    expect(seen).toEqual([0, 1, 2]);
    expect(runAtOnce(stoppable(count(3), () => false))).toEqual([0, 1, 2]);
  });

  it('counts as its part of a larger work', () => {
    const work = asPart(count(2), 0.2, 0.6);
    expect(work.next()).toEqual({ done: false, value: 0.4 });
    expect(work.next()).toEqual({ done: false, value: 0.6 });
    expect(work.next()).toEqual({ done: true, value: [0, 1] });
  });
});
