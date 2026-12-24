// SPDX-License-Identifier: MIT
// Every static check, with one command: `npm run check`.
//
// CI's Static checks job runs exactly this, so a change that passes here
// passes there. The checks only read the tree, so they run side by side, and a
// failure never stops the others. A check that passed prints one line, plus its
// GitHub annotations (`::warning …`); one that failed prints its findings.
//
// Not here, because they need more than the committed files: the type-check
// and build, the tests, the browser checks, `check:changelog` (reads the pull
// request) and `audit:ci` (asks the npm registry).

import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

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

/** @returns {Promise<boolean>} whether the check passed */
function run([name, ...args]) {
  return new Promise((resolve) => {
    const child = spawn('npm', ['run', '--silent', name, '--', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => (output += `${error.message}\n`));
    child.on('close', (code) => {
      const passed = code === 0;
      console.warn(`${passed ? 'ok  ' : 'FAIL'} ${name}`);
      for (const line of output.split('\n')) {
        if (line.startsWith('::')) console.warn(line);
        else if (!passed && line && !line.includes(': ok: ')) console.warn(`     ${line}`);
      }
      resolve(passed);
    });
  });
}

const waiting = [...CHECKS];
const failed = [];
await Promise.all(
  Array.from({ length: Math.min(availableParallelism(), CHECKS.length) }, async () => {
    for (let check = waiting.shift(); check; check = waiting.shift()) {
      if (!(await run(check))) failed.push(check[0]);
    }
  }),
);

if (failed.length > 0) {
  console.error(`check: FAIL: ${failed.join(', ')}`);
  process.exit(1);
}
console.warn(`check: ok: all ${CHECKS.length} static checks passed`);
