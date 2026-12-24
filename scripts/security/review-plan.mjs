// SPDX-License-Identifier: MIT
// What the next AI security review has to read (the security-audit skill).
//
// docs/security-review.json divides the repository into review units, each
// with a risk tier and the commit, date and depth of its last review. This
// prints the units that are due, highest risk first, and the files that
// changed in each since then, so a review is complete without rereading
// everything and nobody has to remember what was covered:
//
//   npm run security:review-plan                 units due, with changed files
//   npm run security:review-plan -- --all        every unit
//
// A unit is due when a file in it changed since its last review, or when that
// review is older than its tier allows. Fails only when the ledger itself is
// wrong: a tracked file in no unit, or a unit that matches nothing.
// tests/tooling/security-review-plan.test.ts holds the committed ledger to
// that, so a new directory cannot stay outside the review.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @typedef {object} ReviewUnit
 * @property {string} id
 * @property {1 | 2 | 3} tier 1 reads input from outside or enforces a boundary, 2 builds on tier 1, 3 the rest.
 * @property {string[]} paths
 * @property {string} look
 * @property {{ commit: string; date: string; depth: 'full' | 'targeted' } | null} last
 */

/**
 * @typedef {object} ReviewLedger
 * @property {Record<string, number>} reviewWithinDays
 * @property {ReviewUnit[]} units
 * @property {Array<{ path: string; why: string }>} outside
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;

/** Whether `path` (a file, a directory ending in `/`, or a name prefix ending in `*`) covers `file`. */
function covers(path, file) {
  if (path.endsWith('*')) return file.startsWith(path.slice(0, -1));
  return path.endsWith('/') ? file.startsWith(path) : file === path;
}

/**
 * Which unit each file belongs to: the one with the longest matching path, so
 * a directory can be one unit and a file inside it another.
 * @returns {{ filesOf: Map<string, string[]>, errors: string[] }}
 */
export function assignFiles(ledger, files) {
  const errors = [];
  const entries = ledger.units.flatMap((unit) => unit.paths.map((path) => ({ unit: unit.id, path })));
  const used = new Set();
  const filesOf = new Map(ledger.units.map((unit) => [unit.id, []]));
  for (const file of files) {
    let best = null;
    for (const entry of entries) {
      if (covers(entry.path, file) && entry.path.length > (best?.path.length ?? 0)) best = entry;
    }
    if (best) {
      used.add(best);
      filesOf.get(best.unit).push(file);
    } else if (!ledger.outside.some(({ path }) => covers(path, file))) {
      errors.push(`${file}: in no review unit; add it to one in docs/security-review.json`);
    }
  }
  for (const entry of entries) {
    if (!used.has(entry)) errors.push(`${entry.unit}: ${entry.path} matches no file of its own`);
  }
  return { filesOf, errors };
}

/**
 * The state of every unit, highest risk first. `changedSince(commit)` lists
 * the files changed since that commit, or null when it is not in this clone.
 *
 * @param {ReviewLedger} ledger
 * @param {ReadonlyMap<string, string[]>} filesOf
 * @param {(commit: string) => ReadonlySet<string> | null} changedSince
 * @param {string} today
 * @returns {Array<ReviewUnit & { files: string[]; changed: string[]; ageDays: number; due: boolean }>}
 */
export function planReview(ledger, filesOf, changedSince, today) {
  return ledger.units
    .map((unit) => {
      const { last } = unit;
      const files = filesOf.get(unit.id);
      const changes = last ? changedSince(last.commit) : null;
      // An unknown commit says nothing about what changed, so everything counts as changed.
      const changed = changes === null ? files : files.filter((file) => changes.has(file));
      const ageDays = last ? Math.floor((Date.parse(today) - Date.parse(last.date)) / DAY_MS) : Infinity;
      const limitDays = ledger.reviewWithinDays[unit.tier];
      return { ...unit, files, changed, ageDays, due: changed.length > 0 || ageDays > limitDays };
    })
    .sort((a, b) => a.tier - b.tier);
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

/**
 * The committed ledger and every tracked file, as {@link assignFiles} takes them.
 *
 * @returns {{ ledger: ReviewLedger; files: string[] }}
 */
export function readLedger() {
  return {
    ledger: JSON.parse(readFileSync(join(root, 'docs', 'security-review.json'), 'utf8')),
    files: git('ls-files').split('\n').filter(Boolean),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { ledger, files } = readLedger();
  const { filesOf, errors } = assignFiles(ledger, files);
  const seen = new Map();
  const changedSince = (commit) => {
    if (!seen.has(commit)) {
      try {
        seen.set(commit, new Set(git('diff', '--name-only', commit).split('\n').filter(Boolean)));
      } catch {
        console.error(`security-review-plan: commit ${commit} is not in this clone (git fetch --unshallow)`);
        seen.set(commit, null);
      }
    }
    return seen.get(commit);
  };
  const plan = planReview(ledger, filesOf, changedSince, new Date().toISOString().slice(0, 10));
  const shown = process.argv.includes('--all') ? plan : plan.filter((unit) => unit.due);
  for (const unit of shown) {
    const last = unit.last ? `${unit.last.date}, ${unit.last.depth}` : 'never';
    console.warn(
      `tier ${unit.tier}  ${unit.id}: ${unit.due ? 'due' : 'up to date'}; last review ${last}; ` +
        `${unit.changed.length} of ${unit.files.length} files changed since`,
    );
    if (unit.due) for (const file of unit.changed) console.warn(`    ${file}`);
  }
  for (const error of errors) console.error(`security-review-plan: FAIL: ${error}`);
  if (errors.length > 0) process.exit(1);
  console.warn(`security-review-plan: ${plan.filter((unit) => unit.due).length} of ${plan.length} units due`);
}
