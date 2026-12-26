// SPDX-License-Identifier: MIT
// Every check of the built app in headless Chromium, with one command:
// `npm run check:browser`. CI runs it after the three builds.
//
// Each check starts a browser of its own and only reads the builds, so they run
// side by side (scripts/lib/side-by-side.mjs).
//
//   npm run build && npm run build:minimal && npm run build:hosted

import { runSideBySide } from '../lib/side-by-side.mjs';

/** npm scripts, slowest first. */
const CHECKS = [
  // Script injected into the page must not run more script or connect anywhere,
  // and hostile files of every format must stay inert.
  ['security:dynamic'],
  // The offline build opened from file:// renders, with no console or page error.
  ['ui:check'],
  // Both editions save the same edits to the same CSV as the same bytes.
  ['ui:check:minimal'],
];

const failed = await runSideBySide(CHECKS);
if (failed.length > 0) {
  console.error(`check-browser: FAIL: ${failed.join(', ')}`);
  process.exit(1);
}
console.warn(`check-browser: ok: all ${CHECKS.length} browser checks passed`);
