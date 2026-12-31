// SPDX-License-Identifier: MIT
/**
 * Cooperative time-slicing for data-volume-dependent work on the main thread.
 *
 * Long scans (Replace All, large selection statistics) are split into slices
 * bounded by a wall-clock budget and a maximum index count, yielding to the
 * browser between slices (see {@link yieldToBrowser}) so input handling,
 * rendering, and the busy indicator stay live. Slicing only ever wraps *read-only* scan phases;
 * mutations are applied synchronously and atomically after a scan completes,
 * so an abandoned scan can never leave a partially-mutated document.
 */

/** Wall-clock budget per slice (ms) before yielding to the browser. */
const SLICE_BUDGET_MS = 12;

/** Hard cap of indices per slice, so tests and fast machines still yield deterministically. */
const SLICE_MAX_INDICES = 4096;

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** The parts of the Prioritized Task Scheduling API's global `scheduler` used here. */
interface TaskScheduler {
  yield?: () => Promise<void>;
  postTask?: (task: () => void, options: { priority: 'background' }) => Promise<void>;
}

const taskScheduler = (): TaskScheduler | undefined =>
  (globalThis as { scheduler?: TaskScheduler }).scheduler;

/**
 * Yield the main thread so pending input and paints run, then carry on.
 *
 * Uses `scheduler.yield()` where the browser has it (Chromium 129+, Firefox
 * 142+): the scan resumes ahead of other queued tasks, with no added delay.
 * Elsewhere (Safari, Node) it falls back to a `setTimeout(0)` macrotask.
 * That fallback is slower on long scans: browsers clamp a timer set from
 * inside five or more nested timers to at least 4 ms, so every slice after
 * the fifth waits about 4 ms before it starts.
 */
export function yieldToBrowser(): Promise<void> {
  const scheduler = taskScheduler();
  if (typeof scheduler?.yield === 'function') {
    return scheduler.yield();
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Let everything that waits run, then carry on: for work that goes on beside
 * what the user does, such as the search of a large file.
 *
 * `yieldToBrowser` is for work the user waits for. It resumes ahead of other
 * tasks, so no timer of the page runs until the work is over: not the one that
 * takes over typed text, and not the one that starts a search after typing. A
 * background task comes after those. Without the API (Safari, Node) a
 * `setTimeout(0)` macrotask takes its turn among them.
 */
export function yieldInBackground(): Promise<void> {
  const scheduler = taskScheduler();
  if (typeof scheduler?.postTask === 'function') {
    return scheduler.postTask(() => undefined, { priority: 'background' });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Slices for work that is not a run over indices (a scan of a file whose
 * rows are found on the way): call the returned function between steps, and
 * await what it gives, which is null until a slice's time is up.
 */
export function sliceTimer(budgetMs = SLICE_BUDGET_MS): () => Promise<void> | null {
  let start = now();
  return () =>
    now() - start < budgetMs
      ? null
      : yieldToBrowser().then(() => {
          start = now();
        });
}

export interface SliceOptions {
  /** Per-slice wall-clock budget in ms (default {@link SLICE_BUDGET_MS}). */
  budgetMs?: number;
  /** Per-slice index cap (default {@link SLICE_MAX_INDICES}). */
  maxSlice?: number;
  /** Called after each yielded slice with the number of processed indices. */
  onProgress?: (done: number, total: number) => void;
  /** Checked after each yield; return true to abandon the remaining work. */
  shouldStop?: () => boolean;
}

/**
 * Run `work(index)` for every index in `[0, total)`, yielding between slices.
 * Returns true when all indices were processed, false when `shouldStop`
 * cancelled the run. Work processed before a cancellation is not rolled back —
 * callers must treat the scan output as unusable when this returns false.
 */
export async function forEachIndexSliced(
  total: number,
  work: (index: number) => void,
  opts: SliceOptions = {},
): Promise<boolean> {
  const budget = opts.budgetMs ?? SLICE_BUDGET_MS;
  const maxSlice = opts.maxSlice ?? SLICE_MAX_INDICES;
  let i = 0;
  while (i < total) {
    const sliceStart = now();
    const sliceLimit = Math.min(total, i + maxSlice);
    while (i < sliceLimit && now() - sliceStart < budget) {
      work(i);
      i += 1;
    }
    if (i >= total) {
      break;
    }
    opts.onProgress?.(i, total);
    await yieldToBrowser();
    if (opts.shouldStop?.()) {
      return false;
    }
  }
  return true;
}
