// SPDX-License-Identifier: MIT
// Runs npm scripts side by side and reports each in turn. Used by the static
// checks (scripts/check/index.mjs) and the browser checks (scripts/check/browser.mjs).
//
// A failure never stops the others. A script that passed prints one line, plus
// its GitHub annotations (`::warning …`); one that failed prints its findings.

import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

/** @returns {Promise<boolean>} whether the script passed */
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

/**
 * @param {string[][]} scripts npm scripts with their arguments, slowest first so
 *   that the last one to start is never the long one
 * @returns {Promise<string[]>} the names of those that failed
 */
export async function runSideBySide(scripts) {
  const waiting = [...scripts];
  const failed = [];
  await Promise.all(
    Array.from({ length: Math.min(availableParallelism(), scripts.length) }, async () => {
      for (let script = waiting.shift(); script; script = waiting.shift()) {
        if (!(await run(script))) failed.push(script[0]);
      }
    }),
  );
  return failed;
}
