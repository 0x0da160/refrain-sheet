// SPDX-License-Identifier: MIT
// Every static check, with one command: `npm run check`.
//
// CI's Static checks job runs exactly this, so a change that passes here
// passes there. The checks only read the tree, so they run side by side
// (scripts/lib/side-by-side.mjs).
//
// Not here, because they need more than the committed files: the type-check
// and build, the tests, the browser checks, `check:changelog` (reads the pull
// request) and `audit:ci` (asks the npm registry).

import { runSideBySide } from '../lib/side-by-side.mjs';

/** npm scripts, slowest first so the last one to start is never the long one. */
const CHECKS = [
  ['lint'],
  ['format:check'],
  ['check:knip'],
  ['check:references'],
  ['check:knowledge'],
  // An EOL date that passed is a warning here: it depends on the day, not on
  // the change. The weekly scheduled-checks.yml run fails on it.
  ['check:eol', '--overdue-as-warning'],
  ['check:layout'],
  ['check:design'],
  ['check:contrast'],
  ['check:versions'],
  ['check:generated'],
];

const failed = await runSideBySide(CHECKS);
if (failed.length > 0) {
  console.error(`check: FAIL: ${failed.join(', ')}`);
  process.exit(1);
}
console.warn(`check: ok: all ${CHECKS.length} static checks passed`);
