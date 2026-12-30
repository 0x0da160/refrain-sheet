// SPDX-License-Identifier: MIT
// Which GitHub Releases are old enough to delete, for release.yml, which then
// deletes them, and for the dry run of manual-release.yml, which only shows
// them. It reads GitHub and changes nothing.
//
//   TAG=v0.15.2 GITHUB_REPOSITORY=owner/name node scripts/release/retention.mjs
//
// TAG is the version being released; in a dry run it does not exist yet. The
// tags to delete go to $GITHUB_OUTPUT as `tags`, separated by spaces, and a
// bilingual list to $GITHUB_STEP_SUMMARY (both to the terminal outside Actions).
//
// The script imports no other file of the repository: release.yml checks out
// this file only.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** How many of the newest versions keep their GitHub Release. */
export const KEEP = 10;

const VERSION_TAG = /^v\d+\.\d+\.\d+$/;

/**
 * The versions whose Release goes, the newest first. Drafts, pre-releases and
 * tags of any other form are neither counted nor deleted.
 *
 * @param {Array<{ tagName: string; isDraft: boolean; isPrerelease: boolean; isLatest: boolean }>} releases
 * @param {string} current the tag being released, which is always kept
 * @returns {string[]}
 */
export function expired(releases, current) {
  if (!VERSION_TAG.test(current)) throw new Error(`"${current}" is not a vX.Y.Z tag`);
  const versions = releases.filter(
    ({ tagName, isDraft, isPrerelease }) => VERSION_TAG.test(tagName) && !isDraft && !isPrerelease,
  );
  const latest = versions.filter(({ isLatest }) => isLatest).map(({ tagName }) => tagName);
  // By number, not by date: v0.10.0 is newer than v0.9.46.
  return [...new Set([current, ...versions.map(({ tagName }) => tagName)])]
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .slice(KEEP)
    .filter((tag) => tag !== current && !latest.includes(tag));
}

/**
 * @param {string[]} tags
 * @returns {string} Markdown
 */
export function report(tags) {
  const list = tags.map((tag) => `\`${tag}\``).join(', ');
  return `## Old GitHub Releases / 古い GitHub Release

- English: the newest ${KEEP} versions are kept. To delete with this release: ${list || 'none'}. Git tags stay.
- 日本語: 新しい順に ${KEEP} 件を残します。今回のリリースで削除する対象: ${list || 'なし'}。Git タグは残ります。
`;
}

function main() {
  const { TAG = '', GITHUB_REPOSITORY = '', GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const releases = execFileSync(
    'gh',
    [
      ...['release', 'list', '--repo', GITHUB_REPOSITORY, '--limit', '1000'],
      ...['--json', 'tagName,isDraft,isPrerelease,isLatest'],
    ],
    { encoding: 'utf8' },
  );
  const tags = expired(JSON.parse(releases), TAG);
  const output = `tags=${tags.join(' ')}\n`;
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, output);
  else process.stdout.write(output);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, report(tags));
  else process.stdout.write(report(tags));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
