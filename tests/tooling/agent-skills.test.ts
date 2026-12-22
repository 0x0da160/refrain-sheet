// SPDX-License-Identifier: MIT
/**
 * Coding agents run the commands their skills name, with the rights of the
 * person or the runner they work for. So a command that downloads a package
 * to run it names an exact version: with `@latest`, or with no version, a
 * release nobody here has seen would run the moment it is published.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Packages that `npm ci` has installed from the lockfile, so `npx` downloads nothing. */
const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
  devDependencies: Record<string, string>;
};
const INSTALLED = new Set(Object.keys(manifest.devDependencies));

/** `npx`, `pnpx`, `bunx`, `pnpm dlx`, `yarn dlx` or `npm exec`, its options, and the package. */
const RUNNER =
  /\b(?:npx|pnpx|bunx|(?:pnpm|yarn) dlx|npm exec)((?: +--?[a-z][\w-]*)*) +((?:@[\w.-]+\/)?[a-z][\w.-]*(?:@[\w.-]+)?)/g;

function markdownFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => join(folder, name));
}

function unpinned(text: string): string[] {
  return [...text.matchAll(RUNNER)]
    .filter(([, , name]) => !INSTALLED.has(name) && !/.@\d+\.\d+\.\d+$/.test(name))
    .map(([command]) => command);
}

describe('agent skills', () => {
  it('names an exact version in every command that runs a package from the registry', () => {
    const found = [...markdownFiles('.claude'), 'CLAUDE.md'].flatMap((file) =>
      unpinned(readFileSync(file, 'utf8')).map((command) => `${file}: ${command}`),
    );
    expect(found).toEqual([]);
  });

  it('tells a pinned command from others', () => {
    expect(
      unpinned('npx -y tool@latest x; npx tool; npx --yes @scope/tool@next; pnpm dlx tool'),
    ).toHaveLength(4);
    expect(unpinned('npx -y tool@1.2.3 x; npx --no-install vitest run; npx @scope/tool@1.0.0')).toEqual([]);
  });

  it('pipes no download into a shell', () => {
    const piped = /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/;
    expect(markdownFiles('.claude').filter((file) => piped.test(readFileSync(file, 'utf8')))).toEqual([]);
  });
});
