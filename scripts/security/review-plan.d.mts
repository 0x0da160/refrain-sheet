// SPDX-License-Identifier: MIT
export interface ReviewUnit {
  id: string;
  /** 1 reads input from outside or enforces a boundary, 2 builds on tier 1, 3 the rest. */
  tier: 1 | 2 | 3;
  paths: string[];
  look: string;
  last: { commit: string; date: string; depth: 'full' | 'targeted' } | null;
}
export interface ReviewLedger {
  reviewWithinDays: Record<string, number>;
  units: ReviewUnit[];
  outside: Array<{ path: string; why: string }>;
}
export declare function assignFiles(
  ledger: ReviewLedger,
  files: readonly string[],
): { filesOf: Map<string, string[]>; errors: string[] };
export declare function planReview(
  ledger: ReviewLedger,
  filesOf: ReadonlyMap<string, string[]>,
  changedSince: (commit: string) => ReadonlySet<string> | null,
  today: string,
): Array<ReviewUnit & { files: string[]; changed: string[]; ageDays: number; due: boolean }>;
export declare function readLedger(): { ledger: ReviewLedger; files: string[] };
