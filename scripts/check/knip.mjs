// SPDX-License-Identifier: MIT
// Unused-code gate (Knip), for CI.
//
// Runs `knip --reporter json` with knip.jsonc and fails on any finding that
// is not on the DEFERRED list below — a new unused export, file, type,
// dependency, or binary. It also fails when a DEFERRED entry is no longer
// reported, so the list can never go stale and silently cover a future
// regression under the same name.
//
// Knip's "unused export" means unused in *other files*: most findings are used
// inside their own file, so the fix is dropping `export`, not the code. Delete
// something only after reading every mention of its name in the whole
// repository, strings and lookup tables included; a doc comment is not a use.
// Anything the RSF format, the wasm/ codecs, or saved data depends on is a
// human's decision.
//
// DEFERRED holds findings left in place for that decision, one by one (file +
// issue type + name) rather than through a per-file knip.jsonc ignore, so a
// *new* unused export in the same file is still caught. Give each entry a
// comment saying why it stays; never add one to make CI pass.

import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** `<file>|<issue type>|<name>`. */
const DEFERRED = new Set([]);

const run = spawnSync('npx', ['--no-install', 'knip', '--no-progress', '--reporter', 'json'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error(`check-knip: FAIL: could not parse Knip's JSON output (exit ${run.status})`);
  console.error(run.stderr || run.stdout);
  process.exit(1);
}

const found = new Set();
for (const issue of report.issues) {
  for (const [type, items] of Object.entries(issue)) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const name = Array.isArray(item) ? item.map((d) => d.name).join('+') : item.name;
      found.add(`${issue.file}|${type}|${name}`);
    }
  }
}

const unexpected = [...found].filter((key) => !DEFERRED.has(key)).sort();
const resolved = [...DEFERRED].filter((key) => !found.has(key)).sort();

for (const key of unexpected) console.error(`check-knip: FAIL: new finding ${key}`);
for (const key of resolved) {
  console.error(`check-knip: FAIL: deferred finding no longer reported, remove it from DEFERRED: ${key}`);
}
if (unexpected.length || resolved.length) {
  console.error(
    'check-knip: verify each new finding — unexport or delete dead code, or fix the Knip config for a ' +
      'real usage Knip cannot see (the header of scripts/check/knip.mjs says how).',
  );
  process.exit(1);
}
console.warn(`check-knip: ok: no unused code (${DEFERRED.size} deferred)`);
