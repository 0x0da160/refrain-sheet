// SPDX-License-Identifier: MIT
/**
 * How the time-slicer yields to the browser: through `scheduler.yield()` where
 * the browser has it, else a `setTimeout(0)` macrotask (Safari, Node). The
 * slicing itself is covered in `tests/ui/grid/perf.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forEachIndexSliced, sliceTimer, yieldInBackground, yieldToBrowser } from '../../src/core/scheduler';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('yieldToBrowser', () => {
  it('returns scheduler.yield(), called on the scheduler, where the browser has it', () => {
    const resumed = Promise.resolve();
    const scheduler = {
      yield(this: unknown): Promise<void> {
        // A native scheduler.yield() throws "Illegal invocation" when called detached.
        expect(this).toBe(scheduler);
        return resumed;
      },
    };
    const spy = vi.spyOn(scheduler, 'yield');
    vi.stubGlobal('scheduler', scheduler);
    expect(yieldToBrowser()).toBe(resumed);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('falls back to a setTimeout(0) macrotask without a scheduler', async () => {
    vi.stubGlobal('scheduler', undefined);
    vi.useFakeTimers();
    let resumed = false;
    const done = yieldToBrowser().then(() => {
      resumed = true;
    });
    await Promise.resolve();
    expect(resumed).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    await done;
    expect(resumed).toBe(true);
  });

  it('falls back to a setTimeout(0) macrotask when the scheduler has no yield()', async () => {
    vi.stubGlobal('scheduler', { postTask: () => Promise.resolve() });
    vi.useFakeTimers();
    let resumed = false;
    const done = yieldToBrowser().then(() => {
      resumed = true;
    });
    await Promise.resolve();
    expect(resumed).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    await done;
    expect(resumed).toBe(true);
  });
});

describe('yieldInBackground', () => {
  it('waits for a background task of the scheduler, which comes after the timers of the page', async () => {
    const scheduler = {
      yield: vi.fn(() => Promise.resolve()),
      postTask: vi.fn((task: () => void) => Promise.resolve().then(task)),
    };
    vi.stubGlobal('scheduler', scheduler);
    await yieldInBackground();
    expect(scheduler.postTask).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      priority: 'background',
    });
    expect(scheduler.yield).not.toHaveBeenCalled();
  });

  it('takes its turn among the timers without a scheduler', async () => {
    vi.stubGlobal('scheduler', undefined);
    vi.useFakeTimers();
    const order: string[] = [];
    setTimeout(() => order.push('timer'), 0);
    const done = yieldInBackground().then(() => order.push('resumed'));
    await vi.advanceTimersByTimeAsync(0);
    await done;
    expect(order).toEqual(['timer', 'resumed']);
  });
});

describe('forEachIndexSliced with scheduler.yield()', () => {
  it('yields through scheduler.yield() once between slices and never after the last', async () => {
    const scheduler = { yield: vi.fn(() => Promise.resolve()) };
    vi.stubGlobal('scheduler', scheduler);
    const seen: number[] = [];
    // 10 indices, 3 per slice: slices end at 3, 6 and 9, then 10 finishes the run.
    const ok = await forEachIndexSliced(10, (i) => seen.push(i), { maxSlice: 3 });
    expect(ok).toBe(true);
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(scheduler.yield).toHaveBeenCalledTimes(3);
  });
});

describe('sliceTimer', () => {
  it('yields only once a slice has taken its time, then starts the next one', async () => {
    let time = 0;
    vi.stubGlobal('performance', { now: () => time });
    const pause = sliceTimer(10);
    expect(pause()).toBeNull();
    time = 10;
    const wait = pause();
    expect(wait).not.toBeNull();
    time = 15;
    await wait;
    time = 24;
    expect(pause()).toBeNull();
    time = 25;
    expect(pause()).not.toBeNull();
  });
});
