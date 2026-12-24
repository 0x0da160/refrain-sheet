// SPDX-License-Identifier: MIT
// Guards the AI review ledger (docs/security-review.json) and the plan made
// from it (scripts/security/review-plan.mjs): every tracked file is in a review
// unit or named as outside the review, and a change or age makes a unit due.
import { describe, expect, it } from 'vitest';
import {
  assignFiles,
  planReview,
  readLedger,
  type ReviewLedger,
  type ReviewUnit,
} from '../../scripts/security/review-plan.mjs';

const unit = (id: string, paths: string[], tier: 1 | 2 | 3 = 1): ReviewUnit => ({
  id,
  tier,
  paths,
  look: 'x',
  last: { commit: 'c1', date: '2026-12-01', depth: 'full' },
});
const ledger: ReviewLedger = {
  reviewWithinDays: { '1': 92, '2': 183, '3': 366 },
  units: [unit('ui', ['src/ui/'], 2), unit('decoders', ['src/ui/open.ts', 'src/core/rsf-*'])],
  outside: [{ path: 'docs/', why: 'text' }],
};

describe('assigning files to units', () => {
  it('gives a file to the most specific path', () => {
    const { filesOf, errors } = assignFiles(ledger, [
      'src/ui/a.ts',
      'src/ui/open.ts',
      'src/core/rsf-x.ts',
      'docs/a.md',
    ]);
    expect(errors).toEqual([]);
    expect(filesOf.get('ui')).toEqual(['src/ui/a.ts']);
    expect(filesOf.get('decoders')).toEqual(['src/ui/open.ts', 'src/core/rsf-x.ts']);
  });

  it('reports a file no unit covers, and a path that covers nothing', () => {
    const { errors } = assignFiles(ledger, ['src/ui/a.ts', 'src/ui/open.ts', 'src/new/b.ts']);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('src/new/b.ts');
    expect(errors[1]).toContain('src/core/rsf-*');
  });

  it('covers every tracked file of this repository', () => {
    const { ledger: committed, files } = readLedger();
    expect(assignFiles(committed, files).errors).toEqual([]);
    for (const { look, last } of committed.units) {
      expect(look).not.toBe('');
      expect(last === null || /^[0-9a-f]{40}$/.test(last.commit)).toBe(true);
    }
  });
});

describe('planning the next review', () => {
  const files = new Map([
    ['ui', ['src/ui/a.ts', 'src/ui/b.ts']],
    ['decoders', ['src/ui/open.ts']],
  ]);
  const plan = (changed: ReadonlySet<string> | null, today = '2026-12-22', of = ledger) =>
    planReview(of, files, () => changed, today).map(({ id, due, changed: list }) => ({ id, due, list }));

  it('puts the highest risk first and lists only what changed', () => {
    expect(plan(new Set(['src/ui/b.ts']))).toEqual([
      { id: 'decoders', due: false, list: [] },
      { id: 'ui', due: true, list: ['src/ui/b.ts'] },
    ]);
  });

  it('makes a unit due by age, sooner for a higher tier', () => {
    expect(plan(new Set(), '2027-03-05').map(({ due }) => due)).toEqual([true, false]);
    expect(plan(new Set(), '2027-07-05').map(({ due }) => due)).toEqual([true, true]);
  });

  it('counts everything as changed when the last review is unknown', () => {
    expect(plan(null)[1].list).toEqual(['src/ui/a.ts', 'src/ui/b.ts']);
    const never = { ...ledger, units: ledger.units.map((u) => ({ ...u, last: null })) };
    expect(plan(new Set(), '2026-12-22', never).every(({ due }) => due)).toBe(true);
  });
});
