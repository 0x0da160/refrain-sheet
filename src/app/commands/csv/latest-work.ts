// SPDX-License-Identifier: MIT
import { runInSlices, stoppable, type PacedWork } from '../../../core/paced-work';

/**
 * The work whose result a dialog shows while its options change. Only the
 * latest is of use: a newer one stops the one before, and so does the end of
 * the dialog.
 */
export class LatestWork {
  private latest = 0;
  private isEnded = false;

  /** The result of `work`, or null when it was stopped, or `isOver` said that nobody needs it any more. */
  async run<T>(work: PacedWork<T>, isOver: () => boolean): Promise<T | null> {
    const mine = ++this.latest;
    const isStopped = (): boolean => this.isEnded || mine !== this.latest || isOver();
    const result = await runInSlices(stoppable(work, isStopped));
    return isStopped() ? null : result;
  }

  /** Ends it: the work under way stops, and none is done after this. */
  stop(): void {
    this.isEnded = true;
  }
}
