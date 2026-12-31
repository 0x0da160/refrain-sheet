// SPDX-License-Identifier: MIT
/**
 * Runs the search of Find beside everything else: a `SearchRun`
 * (`src/core/search-run.ts`) is read a few milliseconds at a time, so typing,
 * scrolling and closing come first, however large the file is.
 *
 * The first part is read at once. Most files are smaller than that, so their
 * result is there without a flicker, and in a larger one the rows the user is
 * looking at come first.
 *
 * A move (`go`) that needs rows not read yet has them read before all others,
 * and waits for them. It must not lead away from what the user turns to
 * meanwhile, so `FindBar` drops it (`dropMove`) once they do something else.
 */
import { yieldInBackground } from '../../core/scheduler';
import type { CompiledQuery } from '../../core/search';
import {
  SearchRun,
  type Direction,
  type Nearest,
  type Place,
  type Scan,
  type SearchCount,
  type SearchedSheet,
} from '../../core/search-run';

/** How long one part is read: less than a frame of 16 ms, which leaves time to draw it. */
const PART_MS = 12;
/** How long a search goes on before it is said to be reading, and then between two such reports. */
const REPORT_MS = 150;

interface Move {
  readonly from: Place;
  readonly direction: Direction;
  readonly arrive: (found: Nearest | null) => void;
}

export interface FindSearchEvents {
  /** There is something new to show. Never called before `start`, `go` or `goOn` returns. */
  report(): void;
  /** The document was changed, so what was found no longer holds: search again. */
  outdated(): void;
}

export class FindSearch {
  private run: SearchRun | null = null;
  private isCurrent: () => boolean = () => true;
  private move: Move | null = null;
  private stopped = false;
  /** How many times reading was started: only the last one goes on. */
  private starts = 0;
  /** When the reading began, or was last reported on. */
  private readingSince = 0;
  private reportedAt = 0;

  constructor(private readonly events: FindSearchEvents) {}

  /** The matches found so far; null while nothing is searched. */
  get found(): SearchRun | null {
    return this.run;
  }

  /** Rows are being read for the count, or a move waits for its rows. */
  get reading(): boolean {
    return this.run !== null && (this.move !== null || (!this.stopped && !this.run.ended));
  }

  /** It has been reading long enough to say so. */
  get isSlow(): boolean {
    return this.reading && performance.now() - this.readingSince >= REPORT_MS;
  }

  get scan(): Scan<SearchCount> | null {
    const result = this.run?.result() ?? null;
    return result && !result.complete && result.why === 'reading' && !this.reading
      ? { ...result, why: 'cancelled' }
      : result;
  }

  /**
   * Search `sheets`, the rows from `near` on first. `isCurrent` says whether the
   * document is still as it was; once it is not, nothing more of it is read.
   */
  start(
    sheets: readonly SearchedSheet[],
    query: Extract<CompiledQuery, { ok: true }>,
    near: Place,
    isCurrent: () => boolean,
  ): void {
    this.clear();
    this.run = new SearchRun(sheets, query);
    this.isCurrent = isCurrent;
    this.beginReading();
    void this.readOn(near);
  }

  /**
   * Find the nearest match from `from` on, and hand it to `arrive`, or null when
   * there is none. A move still waiting for its rows is forgotten.
   */
  go(from: Place, direction: Direction, arrive: (found: Nearest | null) => void): void {
    if (!this.reading) {
      this.beginReading();
    }
    this.move = { from, direction, arrive };
    void this.readOn();
  }

  /** Stop reading for the count. A later move still reads the rows it needs. */
  stop(): void {
    this.stopped = true;
    this.move = null;
  }

  /** Go on after `stop`. It is known to take a while by then, so it says so at once. */
  goOn(): void {
    if (this.stopped) {
      this.stopped = false;
      this.beginReading();
      this.readingSince -= REPORT_MS;
      void this.readOn();
    }
  }

  dropMove(): void {
    this.move = null;
  }

  /** Read nothing until `resume`: other work goes first. */
  pause(): void {
    this.starts += 1;
  }

  resume(): void {
    if (this.reading && this.isCurrent()) {
      void this.readOn();
    }
  }

  clear(): void {
    this.run = null;
    this.move = null;
    this.stopped = false;
    this.starts += 1;
  }

  private beginReading(): void {
    this.readingSince = performance.now();
    this.reportedAt = this.readingSince;
  }

  private async readOn(near?: Place): Promise<void> {
    const start = ++this.starts;
    this.readPart(near);
    while (this.reading) {
      await yieldInBackground();
      if (start !== this.starts) {
        return;
      }
      if (!this.isCurrent()) {
        this.events.outdated();
        return;
      }
      const hasArrived = this.readPart();
      const now = performance.now();
      if (hasArrived || !this.reading || now - this.reportedAt >= REPORT_MS) {
        this.reportedAt = now;
        this.events.report();
      }
    }
  }

  /** Read for a few milliseconds: from `near` on, or what the move needs, then the rest. Whether the move has arrived. */
  private readPart(near?: Place): boolean {
    const run = this.run!;
    const end = performance.now() + PART_MS;
    const more = (): boolean => performance.now() < end;
    let from = near;
    let hasArrived = false;
    // A part reads something in any case, also when finding out what took all its time.
    do {
      const { move } = this;
      const start = move?.from ?? from;
      const found = start ? run.find(start, move?.direction ?? 1) : null;
      from = undefined;
      if (found?.kind === 'gap') {
        run.read(more, found);
      } else if (move) {
        this.move = null;
        hasArrived = true;
        move.arrive(found);
      } else if (this.reading) {
        run.read(more);
      } else {
        break;
      }
    } while (more());
    return hasArrived;
  }
}
