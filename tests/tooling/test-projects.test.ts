// SPDX-License-Identifier: MIT
// Guards how the test files are divided between Vitest's pools
// (scripts/lib/test-projects.mjs): none is left out or run twice, and the
// list of exceptions holds no file that is gone or no longer uses jsdom.
import { globSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { jsdomTestFiles, OWN_PROCESS, testProjects } from '../../scripts/lib/test-projects.mjs';

const posix = (path: string) => path.replaceAll('\\', '/');

describe('test projects', () => {
  const [node, dom] = testProjects('.').map((project) => project.test);
  const all = globSync('tests/**/*.test.ts').map(posix).sort();

  it('run every test file exactly once', () => {
    const excluded = new Set(node.exclude);
    const inNode = node.include.flatMap((pattern) => globSync(pattern).map(posix));
    const run = [...inNode.filter((file) => !excluded.has(file)), ...dom.include];
    expect(run.sort()).toEqual(all);
  });

  it('run jsdom files in the dom project, except those that need their own process', () => {
    expect(dom.include.length).toBeGreaterThan(200);
    expect([...dom.include, ...Object.keys(OWN_PROCESS)].sort()).toEqual(jsdomTestFiles('.'));
  });
});
