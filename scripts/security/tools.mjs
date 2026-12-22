// SPDX-License-Identifier: MIT
// Fetches the scanners `npm run security:scan` runs, pinned in ./tools.json.
//
// Each is one released binary, downloaded over HTTPS, checked against the
// recorded SHA-256 before anything reads it, and kept in
// node_modules/.cache/ (never tracked). A platform without a pinned binary is
// reported as an error rather than skipped, so a scan never looks complete
// when it was not: on macOS or Windows, run it in the project's container.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cache = join(here, '..', '..', 'node_modules', '.cache', 'refrain-security');
const TOOLS = JSON.parse(readFileSync(join(here, 'tools.json'), 'utf8'));

/** The path of the pinned tool `name`, downloading and verifying it the first time. */
export function toolPath(name) {
  const tool = TOOLS[name];
  const platform = `${process.platform}-${process.arch}`;
  const asset = tool.assets[platform];
  if (!asset) {
    throw new Error(
      `${name} ${tool.version} is not pinned for ${platform}; run this in the container (docker compose run --rm app …)`,
    );
  }
  // The digest is in the name, so changing a pin can never reuse the old file.
  const installed = join(cache, `${name}-${tool.version}-${asset.sha256.slice(0, 12)}`);
  if (existsSync(installed)) return installed;

  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(join(cache, 'download-'));
  try {
    const file = join(work, 'asset');
    execFileSync('curl', ['--proto', '=https', '--tlsv1.2', '-sSfL', '--retry', '3', '-o', file, asset.url]);
    const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (digest !== asset.sha256) {
      throw new Error(`${name}: SHA-256 mismatch: ${asset.url} is ${digest}, expected ${asset.sha256}`);
    }
    let binary = file;
    if (tool.member) {
      execFileSync('tar', ['-xzf', file, '-C', work, tool.member]);
      binary = join(work, tool.member);
    }
    chmodSync(binary, 0o755);
    renameSync(binary, installed);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return installed;
}
