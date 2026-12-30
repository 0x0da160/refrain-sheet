// SPDX-License-Identifier: MIT
import { vi } from 'vitest';

/**
 * Lets a second go by on the page's clock, so that the next run of a command
 * is a press of its own and not the last one again (`CommandSpec.once`).
 * `vi.restoreAllMocks()` sets the clock right again.
 */
export function pauseBetweenPresses(): void {
  const now = performance.now() + 1000;
  const real = Date.now();
  vi.spyOn(performance, 'now').mockImplementation(() => now + (Date.now() - real));
}
