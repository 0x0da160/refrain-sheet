// SPDX-License-Identifier: MIT
// How Vitest runs each test file (vite.config.ts, `test.projects`).
//
// Building jsdom's window from nothing costs more than most jsdom tests do, and
// the default pool builds it again for every file. The `vmThreads` pool gives
// each file a fresh window too, in a worker that is already warm, so the jsdom
// files run there. Everything else, the data model and the file formats
// included, keeps the default: a process of its own, with the globals of plain
// Node.js.
//
// Every test file runs exactly once. The `dom` project is a list of files and
// the `node` project is every test file not on it, so a file this module does
// not recognize still runs.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TEST_FILES = 'tests/**/*.test.ts';

/**
 * jsdom files that need a process of their own, and why. In a `vmThreads`
 * worker the window is the global object itself, so it shows only what jsdom
 * implements, and its unforgeable properties cannot be replaced.
 */
export const OWN_PROCESS = {
  // They hash or encrypt with Web Crypto, and jsdom has no `crypto.subtle`.
  'tests/app/commands/change-record.test.ts': 'crypto.subtle',
  'tests/app/commands/compare-record.test.ts': 'crypto.subtle',
  'tests/app/commands/rsf-encrypt.test.ts': 'crypto.subtle',
  'tests/app/commands/rsf-encrypted-open.test.ts': 'crypto.subtle',
  'tests/app/commands/write-file.test.ts': 'crypto.subtle',
  'tests/app/commands/xlsx-drive.test.ts': 'crypto.subtle',
  'tests/app/commands/xlsx-password.test.ts': 'crypto.subtle',
  'tests/app/drive/drive-record.test.ts': 'crypto.subtle',
  'tests/core/csv/change-record-html.test.ts': 'crypto.subtle',
  // They replace `location` with a file:// one.
  'tests/app/saved-csv-checks.test.ts': 'location',
  'tests/app/saved-csv-steps.test.ts': 'location',
  'tests/app/sql-queries.test.ts': 'location',
  // It takes `document` away, as a closed page does.
  'tests/ui/grid/wrap-rows.test.ts': 'document',
};

/**
 * Every test file that asks for jsdom with a `@vitest-environment` comment.
 *
 * @param {string} root the repository
 * @returns {string[]} paths from the root, with forward slashes, sorted
 */
export function jsdomTestFiles(root) {
  return readdirSync(join(root, 'tests'), { recursive: true, encoding: 'utf8' })
    .map((file) => `tests/${file.replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.test.ts'))
    .filter((file) => /^\/\/ @vitest-environment jsdom$/m.test(readFileSync(join(root, file), 'utf8')))
    .sort();
}

/** @param {string} root the repository */
export function testProjects(root) {
  const dom = jsdomTestFiles(root).filter((file) => !(file in OWN_PROCESS));
  return [
    {
      extends: /** @type {const} */ (true),
      test: {
        name: 'node',
        include: [TEST_FILES],
        exclude: dom,
        benchmark: { include: ['bench/**/*.bench.ts'] },
      },
    },
    {
      extends: /** @type {const} */ (true),
      test: {
        name: 'dom',
        include: dom,
        pool: /** @type {const} */ ('vmThreads'),
        // A worker keeps some memory of every file it ran. Past this it is
        // replaced, so four of them stay well inside a 16 GB machine.
        vmMemoryLimit: '2GB',
        // The benchmarks belong to the `node` project alone. Vitest joins a
        // project's lists to the shared ones, so vite.config.ts names none.
        benchmark: { include: [] },
      },
    },
  ];
}
