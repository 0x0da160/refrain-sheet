// SPDX-License-Identifier: MIT
// Whether a merged pull request may be released, for the validate job of
// .github/workflows/manual-release.yml. It reads GitHub and git and changes
// nothing.
//
//   USE_LATEST=true RELEASE_TYPE=patch node scripts/release/eligibility.mjs
//
// The decision goes to $GITHUB_OUTPUT (to the terminal outside Actions):
//
//   mode   release            nothing stands in the way
//          complete           the tag is there, the GitHub Release is not
//          already-released   a release contains the change
//          stop               refused; reason_en and reason_ja say why
//   pr_number, merge_sha, and tag (of the release, new or not), once known
//
// A refusal exits with 0, so that the workflow can write its summary first and
// then fail. An error (no network, no package.json) exits with 1 and no mode.
//
// Every value reaches git and gh as an argument of its own, never through a
// shell.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextVersion } from './version.mjs';

/**
 * @typedef {object} Inputs
 * @property {string} prNumber free text from the form
 * @property {boolean} useLatest take the newest merged pull request
 * @property {string} releaseType
 * @property {string} repository `owner/name`
 * @property {string} branch the production branch
 * @property {string} currentVersion
 */

/**
 * Run git or gh and give its trimmed output, or null when it fails.
 * @typedef {(args: string[]) => string | null} Run
 */

/**
 * @typedef {object} Decision
 * @property {'release' | 'complete' | 'already-released' | 'stop'} mode
 * @property {string} [pr_number]
 * @property {string} [merge_sha]
 * @property {string} [tag]
 * @property {string} [reason_en]
 * @property {string} [reason_ja]
 */

/**
 * The pull requests merged into the production branch, the last merged first.
 * gh lists them in the order they were opened, which is not the same.
 *
 * @param {Pick<Inputs, 'repository' | 'branch'>} inputs
 * @param {Run} gh
 * @returns {Array<{ number: number; title: string; mergedAt: string }>}
 */
export function mergedPullRequests({ repository, branch }, gh) {
  const list = gh([
    ...['pr', 'list', '--repo', repository, '--base', branch, '--state', 'merged'],
    ...['--limit', '20', '--json', 'number,title,mergedAt'],
  ]);
  if (!list) return [];
  return JSON.parse(list).sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
}

/**
 * @param {Inputs} inputs
 * @param {{ git: Run; gh: Run }} run
 * @returns {Decision}
 */
export function decide(inputs, { git, gh }) {
  const { useLatest, releaseType, repository, branch, currentVersion } = inputs;
  /** @type {Omit<Decision, 'mode'>} */
  const known = {};
  /** @returns {Decision} */
  const stop = (reason_en, reason_ja) => ({ ...known, mode: 'stop', reason_en, reason_ja });
  const contains = (commit, ancestor) => git(['merge-base', '--is-ancestor', ancestor, commit]) !== null;
  const hasRelease = (tag) => {
    const list = gh(['release', 'list', '--repo', repository, '--limit', '30', '--json', 'tagName']);
    if (list === null) throw new Error('the GitHub Releases cannot be listed');
    return JSON.parse(list).some(({ tagName }) => tagName === tag);
  };

  if (!['patch', 'minor', 'major'].includes(releaseType)) {
    return stop('Unsupported release type.', 'サポートされていないリリース種別です。');
  }

  // `useLatest` decides only where the number comes from. Every check below
  // applies to it just as to a typed one.
  let number = inputs.prNumber;
  if (useLatest) {
    if (number) {
      return stop(
        `Both a PR number and 'release the newest merged PR' were given; refusing to guess which was meant. Untick the box to release #${number}, or clear the number to release the newest.`,
        `PR 番号と「最新のマージ済み PR をリリース」の両方が指定されています。どちらの意図かを推測することはしません。#${number} をリリースする場合はチェックを外し、最新をリリースする場合は番号を空にしてください。`,
      );
    }
    number = String(mergedPullRequests(inputs, gh)[0]?.number ?? '');
    if (!number) {
      return stop(
        `No pull request merged into \`${branch}\` was found, so there is nothing to release.`,
        `\`${branch}\` にマージ済みのプルリクエストが見つからないため、リリース対象がありません。`,
      );
    }
  }
  if (!/^[0-9]+$/.test(number)) {
    return stop(
      "Enter the merged PR number, or tick 'release the newest merged PR'.",
      'マージ済みの PR 番号を入力するか、「最新のマージ済み PR をリリース」にチェックを入れてください。',
    );
  }
  known.pr_number = number;

  const view = gh([
    ...['pr', 'view', number, '--repo', repository],
    ...['--json', 'state,mergeCommit,baseRefName,headRefName,title'],
  ]);
  if (!view) {
    return stop(
      `PR #${number} does not exist in this repository.`,
      `PR #${number} はこのリポジトリに存在しません。`,
    );
  }
  const { state, mergeCommit, baseRefName: base, headRefName: head, title } = JSON.parse(view);
  if (state !== 'MERGED') {
    return stop(
      `PR #${number} is ${state}, not MERGED. Only a merged pull request can be released.`,
      `PR #${number} の状態は ${state} でありマージ済みではありません。リリースできるのはマージ済みの PR のみです。`,
    );
  }
  if (base !== branch) {
    return stop(
      `PR #${number} targeted \`${base}\`, not the production branch \`${branch}\`.`,
      `PR #${number} のベースは \`${base}\` で、本番ブランチ \`${branch}\` ではありません。`,
    );
  }
  const source = mergeCommit?.oid;
  if (!source) {
    return stop(
      `PR #${number} has no merge commit SHA.`,
      `PR #${number} にマージコミットの SHA がありません。`,
    );
  }
  if (!contains(`origin/${branch}`, source)) {
    return stop(
      `The merge commit is not reachable from \`${branch}\`.`,
      `マージコミットが \`${branch}\` から到達できません。`,
    );
  }
  known.merge_sha = source;

  // What a release itself leaves behind is not a change to release.
  if (head.startsWith('release/')) {
    return stop(
      `PR #${number} comes from a \`release/*\` branch; release automation output is not itself releasable.`,
      `PR #${number} は \`release/*\` ブランチ由来です。リリース自動化の成果物自体はリリース対象になりません。`,
    );
  }
  if (title.startsWith('Release v')) {
    return stop(
      `PR #${number} is a release commit, not a change to release.`,
      `PR #${number} はリリースコミットであり、リリース対象の変更ではありません。`,
    );
  }

  // A change has shipped when a version tag stands on a commit that contains it.
  const tags = (...conditions) => {
    const list = git(['tag', '--list', 'v*', '--sort=creatordate', ...conditions]);
    if (list === null) throw new Error('the version tags cannot be listed');
    return list.split('\n').filter(Boolean);
  };
  const [shipped] = tags('--contains', source);
  if (shipped) {
    // The commit and the tag come before the GitHub Release, so a release that
    // broke off has the tag only. That can be finished while it is the current
    // version; publishing an older one would put it on the site again.
    const published = shipped !== `v${currentVersion}` || hasRelease(shipped);
    if (published) return { ...known, mode: 'already-released', tag: shipped };
    return { ...known, mode: 'complete', tag: shipped };
  }

  known.tag = `v${nextVersion(currentVersion, releaseType)}`;
  if (tags().includes(known.tag)) {
    return stop(
      `Tag \`${known.tag}\` already exists, on a commit that does not contain this change. Nothing was modified; a human must resolve this.`,
      `タグ \`${known.tag}\` は既に存在しますが、そのコミットにこの変更は含まれていません。何も変更していません。人間による対応が必要です。`,
    );
  }
  return { ...known, mode: 'release' };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  /** @returns {Run} */
  const runner = (command) => (args) => {
    try {
      return execFileSync(command, args, {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch (error) {
      if (error.code === 'ENOENT') throw error;
      return null;
    }
  };
  const run = { git: runner('git'), gh: runner('gh') };
  const env = (name) => (process.env[name] ?? '').trim();
  const inputs = {
    prNumber: env('PR_NUMBER'),
    useLatest: env('USE_LATEST') === 'true',
    releaseType: env('RELEASE_TYPE'),
    repository: env('GITHUB_REPOSITORY'),
    branch: env('PRODUCTION_BRANCH') || 'main',
    currentVersion: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
  };

  // For the run page: what is about to be released, and a number to type for an
  // older pull request.
  const recent = mergedPullRequests(inputs, run.gh).slice(0, 5);
  console.warn(`Most recently merged pull requests into ${inputs.branch}:`);
  for (const { number, title, mergedAt } of recent) console.warn(`#${number}  ${mergedAt}  ${title}`);

  const decision = decide(inputs, run);
  if (decision.mode === 'stop') console.warn(`::error::${decision.reason_en}`);
  else console.warn(`::notice::PR #${decision.pr_number}: ${decision.mode}, ${decision.tag}`);
  const output = Object.entries(decision)
    .map(([name, value]) => `${name}=${value.replace(/[\r\n]+/g, ' ')}\n`)
    .join('');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  else process.stdout.write(output);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
