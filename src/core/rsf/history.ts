// SPDX-License-Identifier: MIT
/**
 * The versions a workbook keeps, in memory and as the `history` of a `.rsf`
 * file (knowledge/formats/rsf/json-document.md). In both, one version is what
 * turns the version after it into it, so a save that changes a few cells adds
 * a few bytes, not a second copy of the workbook, and opening a file does not
 * rebuild what nobody has asked to see.
 */
import { applyJsonDelta, DeltaBudget, diffJson, type Json } from '../workbook/history-delta';
import { withLooks } from './looks';

/**
 * One version: the workbook as it was at one past successful save. Its
 * workbook has no history of its own, so history can never nest, and is
 * validated only when it is previewed or restored (`decodeRsfHistorySnapshot`).
 */
export class RsfHistorySnapshot {
  /** The version (or the document) this one is told from, and what turns that into this one. */
  private from: { next: RsfHistorySnapshot; delta: Json } | null = null;

  /** `workbook` is the workbook's JSON tree, which nothing changes from now on. */
  constructor(
    /** When it was captured (ms since epoch: the save time). */
    readonly timestamp: number,
    private held: Json,
  ) {}

  /** The version that `delta` turns `next` into. */
  static from(timestamp: number, next: RsfHistorySnapshot, delta: Json): RsfHistorySnapshot {
    const snapshot = new RsfHistorySnapshot(timestamp, null);
    snapshot.from = { next, delta };
    return snapshot;
  }

  /** The workbook's JSON tree. Throws `HistoryDeltaError` when a delta of the file does not fit. */
  workbook(): Json {
    const deltas: Json[] = [];
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the versions after this one, one by one
    let at: RsfHistorySnapshot = this;
    while (at.from) {
      deltas.push(at.from.delta);
      at = at.from.next;
    }
    const budget = new DeltaBudget();
    let tree = at.held;
    while (deltas.length > 0) {
      tree = applyJsonDelta(tree, deltas.pop(), budget);
    }
    return tree;
  }

  /** What turns the workbook of `next` into this one's (an empty change when they are the same). */
  deltaFrom(next: RsfHistorySnapshot): Json {
    return this.from?.next === next ? this.from.delta : deltaOf(next.workbook(), this.workbook());
  }

  /** From now on this version is told from `next`, a later one, and holds no workbook of its own. */
  tellFrom(next: RsfHistorySnapshot): void {
    this.from = { next, delta: this.deltaFrom(next) };
    this.held = null;
  }
}

/** What turns `base` into `target`, for a file: an empty change when they are the same. */
export function deltaOf(base: Json, target: Json): Json {
  return diffJson(base, target) ?? { o: {} };
}

/**
 * The versions of a version 1 file, which say a style for every cell, told
 * with `looks`: a save tells the newest from the document, and would otherwise
 * write every style of it out in full.
 */
export function historyWithLooks(snapshots: readonly RsfHistorySnapshot[]): RsfHistorySnapshot[] {
  const known = new WeakMap<object, Json>();
  const out: RsfHistorySnapshot[] = [];
  let next: { snapshot: RsfHistorySnapshot; tree: Json } | null = null;
  for (let i = snapshots.length - 1; i >= 0; i--) {
    const tree = withLooks(snapshots[i].workbook(), known);
    const { timestamp } = snapshots[i];
    const snapshot: RsfHistorySnapshot = next
      ? RsfHistorySnapshot.from(timestamp, next.snapshot, deltaOf(next.tree, tree))
      : new RsfHistorySnapshot(timestamp, tree);
    out.unshift(snapshot);
    next = { snapshot, tree };
  }
  return out;
}
