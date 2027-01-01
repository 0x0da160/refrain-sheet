// SPDX-License-Identifier: MIT
/**
 * One long look through a file, for a panel that lists what is in it. It is
 * done in slices, and dropped when the file changes meanwhile. What it found
 * is kept with the state of the file it is about: a small file is looked
 * through again at every change, a larger one only when the user asks to.
 */
import { LARGE_OP_CELLS } from '../app/commands/shared';
import type { EditorDocument } from '../core/editor-document';
import { type PacedWork, runInSlices, stoppable } from '../core/paced-work';

interface Looked<T> {
  subject: object;
  revision: number;
  seen: T;
}

/** What can be shown now. */
interface LookState<T> {
  /** What the last look found, or null before the first one is done. */
  seen: T | null;
  isLooking: boolean;
  /** Whether `seen` is about an earlier state of a file that is not looked through again by itself. */
  isStale: boolean;
}

export class FileLook<T> {
  private looked: Looked<T> | null = null;
  private running: object | null = null;
  private token = 0;

  /** `onProgress` is told how much is done (0 to 1), `onEnd` that there is something else to show. */
  constructor(
    private readonly onProgress: (done: number) => void,
    private readonly onEnd: () => void,
  ) {}

  /** What is known of `subject`, a part of `doc` with so many `cells`; `work` starts when that is not enough. */
  at(doc: EditorDocument, subject: object, cells: number, work: () => PacedWork<T>): LookState<T> {
    if (this.looked?.subject !== subject) {
      this.looked = null;
    }
    const isCurrent = this.looked?.revision === doc.revisionCounter;
    const isLooking = !isCurrent && !(this.looked && cells > LARGE_OP_CELLS);
    if (isLooking && this.running !== subject) {
      void this.look(doc, subject, work());
    }
    return { seen: this.looked?.seen ?? null, isLooking, isStale: !isCurrent && !isLooking };
  }

  /** Stop looking; that shows nothing more. */
  stop(): void {
    this.token += 1;
    this.running = null;
  }

  /** Forget what was found, so that the next {@link at} looks again. */
  forget(): void {
    this.looked = null;
  }

  private async look(doc: EditorDocument, subject: object, work: PacedWork<T>): Promise<void> {
    this.stop();
    const token = this.token;
    const revision = doc.revisionCounter;
    // A change meanwhile makes what was read so far describe no one state of the file.
    const isStopped = (): boolean => token !== this.token || doc.revisionCounter !== revision;
    this.running = subject;
    const seen = await runInSlices(stoppable(work, isStopped), (done) => {
      if (token === this.token) {
        this.onProgress(done);
      }
    });
    if (token !== this.token) {
      return;
    }
    this.running = null;
    if (seen && !isStopped()) {
      this.looked = { subject, revision, seen };
    }
    this.onEnd();
  }
}
