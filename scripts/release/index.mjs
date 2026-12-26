// SPDX-License-Identifier: MIT
// One-command release for Refrain Sheet.
//
//   npm run release -- patch          # 0.2.4 -> 0.2.5
//   npm run release -- minor
//   npm run release -- major
//   npm run release -- v1.4.0         # explicit target version
//   npm run release -- patch --yes    # skip the confirmation prompt (CI)
//   npm run release -- patch --dry-run
//   npm run release -- patch --yes --expect v0.2.5 --checks-passed-at <sha>   # CI, see below
//
// The script, in order:
//   1. validates the repository state and branch policy,
//   2. refuses to run with an unexpected dirty tree,
//   3. runs the full required checks (format, lint, TS tests, Rust tests,
//      security audit, production build, dist/WASM validation),
//   4. computes and validates the new SemVer version,
//   5. synchronizes package.json + package-lock.json (lockfile regenerated
//      through the approved `npm install --package-lock-only` procedure),
//   6. files the CHANGELOG.md `[Unreleased]` entries under the new version
//      (scripts/release/changelog.mjs), moves the previous series' sections
//      into docs/changelog/<MAJOR.MINOR>.md when the version starts a new
//      minor or major series (the committed changelog holds one series only),
//      and refreshes the README.md code statistics
//      (scripts/release/code-stats.mjs, skipped with a warning when `cloc` is not
//      installed), then stages exactly the intended release files,
//   7. creates a clearly formatted release commit,
//   8. creates an annotated strict vMAJOR.MINOR.PATCH tag,
//   9. pushes the commit and the tag to the configured upstream.
//
// Safety: every git/npm call uses argument arrays (never a shell string), so
// nothing is interpolated into a shell. The script stops before any
// destructive or public step if an earlier step failed, never force-pushes,
// never overwrites or deletes tags, and never bypasses hooks. The GitHub
// Actions tag workflow remains responsible for building the GitHub Release and
// deploying Pages once the validated tag is pushed.
//
// Three flags exist for manual-release.yml, whose jobs each check out `main` anew:
//   --expect <tag>              stops before anything runs when the plan is
//                               another version than the one approved.
//   --checks-passed-at <sha>    skips the suite when HEAD is still the commit
//                               the dry run checked. If `main` has moved, the
//                               suite runs again in full.
//   --tests-run-at <sha>        leaves out the unit tests, and only them, when
//                               HEAD is the commit that other jobs of the same
//                               run test. If `main` has moved, they run here.
// release.yml verifies the tagged tree once more before it publishes.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { planArchive, releaseChangelog } from './changelog.mjs';
import { nextVersion, SEMVER } from './version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALLOWED_BRANCH = 'main';

function die(message, recovery) {
  console.error(`\nrelease: ERROR: ${message}`);
  if (recovery) {
    console.error(`\n${recovery}`);
  }
  process.exit(1);
}

/** Run git with an argument array; returns trimmed stdout. Never uses a shell. */
function git(args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch (err) {
    if (allowFail) {
      return null;
    }
    die(`git ${args.join(' ')} failed:\n${err.stderr || err.message}`);
  }
}

/** Run an npm script (checks) with inherited stdio so output streams live. */
function npmRun(script, extra = []) {
  console.warn(`\nrelease: running \`npm run ${script}\`…`);
  try {
    execFileSync('npm', ['run', script, ...extra], { cwd: root, stdio: 'inherit' });
  } catch {
    die(
      `the \`${script}\` check failed. Fix it and re-run the release; nothing was committed, tagged, or pushed.`,
    );
  }
}

function parseArgs(argv) {
  const positionals = [];
  const flags = new Set();
  let remote = 'origin';
  let checksPassedAt = null;
  let testsRunAt = null;
  let expected = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes' || a === '-y') flags.add('yes');
    else if (a === '--dry-run') flags.add('dry-run');
    else if (a === '--remote') remote = argv[++i];
    else if (a.startsWith('--remote=')) remote = a.slice('--remote='.length);
    else if (a === '--checks-passed-at') checksPassedAt = argv[++i] ?? '';
    else if (a === '--tests-run-at') testsRunAt = argv[++i] ?? '';
    else if (a === '--expect') expected = argv[++i] ?? '';
    else positionals.push(a);
  }
  return {
    bump: positionals[0],
    remote,
    checksPassedAt,
    testsRunAt,
    expected,
    yes: flags.has('yes'),
    dryRun: flags.has('dry-run'),
  };
}

/**
 * `git diff --cached --name-only` lists staged paths alphabetically, so
 * package-lock.json (hyphen sorts before dot) comes before package.json.
 * Validate the staged set independent of order: only the version files, the
 * changelog and its per-series archives (`docs/changelog/<MAJOR.MINOR>.md`,
 * written when a new series starts), and the README (code statistics) may be
 * staged, and package.json must be among them.
 *
 * @param {string} staged
 * @returns {boolean}
 */
export function isStagedFilesAllowed(staged) {
  const stagedFiles = staged.split('\n').filter(Boolean).sort();
  const allowed = ['CHANGELOG.md', 'README.md', 'package-lock.json', 'package.json'];
  const changelogArchive = /^docs\/changelog\/\d+\.\d+\.md$/;
  return (
    stagedFiles.length > 0 &&
    stagedFiles.every((file) => allowed.includes(file) || changelogArchive.test(file)) &&
    stagedFiles.includes('package.json')
  );
}

function computeVersion(current, bump) {
  if (!bump) {
    die('missing release argument. Use one of: patch | minor | major | vX.Y.Z');
  }
  // Explicit target version (with or without a leading `v`).
  const explicit = bump.startsWith('v') ? bump.slice(1) : /^\d+\.\d+\.\d+$/.test(bump) ? bump : null;
  if (explicit) {
    if (!SEMVER.test(explicit)) {
      die(`explicit version "${bump}" is not a strict MAJOR.MINOR.PATCH SemVer`);
    }
    return explicit;
  }
  try {
    return nextVersion(current, bump);
  } catch (err) {
    die(err.message);
  }
}

function hasCloc() {
  try {
    execFileSync('cloc', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise((resolve) => rl.question(question, resolve));
    return answer.trim().toLowerCase() === 'yes';
  } finally {
    rl.close();
  }
}

async function main() {
  const { bump, remote, checksPassedAt, testsRunAt, expected, yes, dryRun } = parseArgs(
    process.argv.slice(2),
  );
  if (checksPassedAt !== null && !/^[0-9a-f]{40}$/.test(checksPassedAt)) {
    die('--checks-passed-at needs the full 40-character commit SHA the checks ran on.');
  }
  if (testsRunAt !== null && !(dryRun && /^[0-9a-f]{40}$/.test(testsRunAt))) {
    die('--tests-run-at goes with --dry-run, and needs the full 40-character commit SHA.');
  }

  // ----- 1. Repository state and branch policy -----
  if (git(['rev-parse', '--is-inside-work-tree'], { allowFail: true }) !== 'true') {
    die('not inside a git repository.');
  }
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch === 'HEAD') {
    die('HEAD is detached. Check out the release branch first.');
  }
  if (branch !== ALLOWED_BRANCH) {
    die(`releases must run from "${ALLOWED_BRANCH}", not "${branch}".`);
  }
  const remotes = (git(['remote']) || '').split('\n').filter(Boolean);
  if (!remotes.includes(remote)) {
    die(`remote "${remote}" is not configured. Remotes: ${remotes.join(', ') || '(none)'}`);
  }

  // ----- 2. Clean tree (no unrelated changes before we stage version files) -----
  const dirty = git(['status', '--porcelain']);
  if (dirty) {
    die(
      'the working tree has uncommitted changes. Commit or stash them first so the release commit contains only the version bump.\n\n' +
        dirty,
    );
  }

  // Up-to-date check against upstream (never release behind the remote).
  git(['fetch', remote, ALLOWED_BRANCH]);
  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { allowFail: true });
  if (upstream) {
    const behind = git(['rev-list', '--count', `HEAD..${upstream}`]);
    if (behind !== '0') {
      die(`local ${branch} is ${behind} commit(s) behind ${upstream}. Pull first.`);
    }
  } else {
    console.warn(`release: note: ${branch} has no upstream; the push will set it.`);
  }

  // ----- 4. Compute and validate the target version -----
  const pkgPath = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const current = pkg.version;
  const version = computeVersion(current, bump);
  const tag = `v${version}`;

  if (expected !== null && tag !== expected) {
    die(`the plan is ${tag}, but ${expected || '(nothing)'} was approved. Nothing was changed.`);
  }
  if (version === current && !bump.startsWith('v')) {
    die(`computed version ${version} equals the current version.`);
  }
  // Tag must not already exist locally or on the remote.
  if (git(['tag', '--list', tag])) {
    die(`tag ${tag} already exists locally. Releases never overwrite tags.`);
  }
  if (git(['ls-remote', '--tags', remote, tag])) {
    die(`tag ${tag} already exists on ${remote}. Releases never overwrite tags.`);
  }

  const commitMessage = `Release ${tag}`;
  console.warn(
    [
      '',
      'release: plan',
      `  branch:  ${branch}`,
      `  remote:  ${remote}`,
      `  version: ${current} -> ${version}`,
      `  commit:  ${commitMessage}`,
      `  tag:     ${tag} (annotated)`,
      dryRun ? '  mode:    DRY RUN (no changes will be made)' : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );

  const changelogDate = new Date().toISOString().slice(0, 10);
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  const archiveDir = join(root, 'docs', 'changelog');
  let filedChangelog;
  let archive;
  try {
    filedChangelog = releaseChangelog(changelog, version, changelogDate);
    // A new minor or major series moves the previous one out, in this same
    // commit: release.yml tests the tagged tree, and the committed changelog
    // must hold the current series only (tests/tooling/changelog.test.ts).
    archive = planArchive(filedChangelog ?? changelog, version, archiveDir);
  } catch (err) {
    die(`CHANGELOG.md cannot be updated: ${err.message}`);
  }
  console.warn(
    `  changelog: ${
      filedChangelog ? `[Unreleased] -> [${version}] - ${changelogDate}` : 'no pending entries (no section)'
    }`,
  );
  const archiveFiles = Object.keys(archive.files).map((file) => relative(root, file).split('\\').join('/'));
  if (archiveFiles.length > 0) {
    console.warn(`  archive: older series -> ${archiveFiles.join(', ')}`);
  }

  // ----- 3. Full required checks BEFORE any mutation -----
  const head = git(['rev-parse', 'HEAD']);
  if (head === checksPassedAt) {
    console.warn(`\nrelease: required checks already passed on ${head.slice(0, 12)}; not repeating them.`);
  } else {
    if (checksPassedAt !== null) {
      console.warn(`\nrelease: ${branch} moved since the checks passed; running them again.`);
    }
    npmRun('check:versions');
    npmRun('format:check');
    npmRun('lint');
    if (head === testsRunAt) {
      console.warn(
        `\nrelease: the unit tests of ${head.slice(0, 12)} run in other jobs; not running them here.`,
      );
    } else {
      npmRun('test');
    }
    npmRun('test:rust');
    npmRun('audit:ci');
    npmRun('build');
    npmRun('check:dist');
    // Both artifacts must be valid before a release is cut: Pages gets the
    // hosted build, the release ZIP gets the offline one (knowledge/operations/security-threat-model.md).
    npmRun('build:hosted');
    npmRun('check:dist:hosted');
  }

  if (dryRun) {
    console.warn('\nrelease: dry run complete — all checks passed. No files were changed.');
    return;
  }

  // ----- Confirmation gate before any staging/commit/tag/push -----
  if (!yes) {
    const proceed = await confirm(
      `\nType "yes" to bump to ${version}, commit "${commitMessage}", tag ${tag}, and push to ${remote}: `,
    );
    if (!proceed) {
      die('aborted by user. Nothing was changed.');
    }
  }

  // ----- 5. Synchronize version sources -----
  pkg.version = version;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  // Regenerate the lockfile through the approved reproducible procedure only.
  // `--no-audit` skips npm's informational report, which does not change the
  // lockfile and can take over a minute; the audit gate is `audit:ci` above.
  try {
    execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit'], {
      cwd: root,
      stdio: 'inherit',
    });
  } catch {
    // Roll back the package.json change so the tree is left clean.
    git(['checkout', '--', 'package.json'], { allowFail: true });
    die('failed to regenerate package-lock.json. package.json was restored; nothing was committed.');
  }
  // Confirm the two version sources now agree before committing.
  npmRun('check:versions', ['--', '--tag', tag]);

  // ----- 6. Release notes and code statistics, then stage -----
  const releaseFiles = ['package.json', 'package-lock.json'];
  if (filedChangelog || archiveFiles.length > 0) {
    writeFileSync(join(root, 'CHANGELOG.md'), archive.changelog);
    releaseFiles.push('CHANGELOG.md');
  }
  if (filedChangelog) {
    console.warn(`release: filed the [Unreleased] changelog entries under [${version}].`);
  }
  if (archiveFiles.length > 0) {
    mkdirSync(archiveDir, { recursive: true });
    for (const [file, body] of Object.entries(archive.files)) writeFileSync(file, body);
    releaseFiles.push(...archiveFiles);
    console.warn(`release: archived the previous series' changelog into ${archiveFiles.join(', ')}.`);
  }
  if (hasCloc()) {
    try {
      execFileSync(process.execPath, [join(root, 'scripts', 'release', 'code-stats.mjs')], {
        cwd: root,
        stdio: 'inherit',
      });
    } catch {
      die('updating the README.md code statistics failed. Nothing was committed.');
    }
    releaseFiles.push('README.md');
  } else {
    console.warn('release: note: `cloc` is not installed; README.md code statistics were left as they are.');
  }
  git(['add', '--', ...releaseFiles]);
  const staged = git(['diff', '--cached', '--name-only']);
  if (!isStagedFilesAllowed(staged)) {
    die(`unexpected staged files:\n${staged}\nAborting before commit.`);
  }

  // ----- 7. Release commit -----
  git(['commit', '-m', commitMessage]);
  const commitSha = git(['rev-parse', 'HEAD']);
  console.warn(`release: committed ${commitSha.slice(0, 12)} "${commitMessage}"`);

  // ----- 8. Annotated tag (only after the commit succeeded) -----
  git(['tag', '-a', tag, '-m', `Refrain Sheet ${tag}`]);
  console.warn(`release: created annotated tag ${tag}`);

  // ----- 9. Push commit, then tag (never with --force) -----
  const recovery =
    `The release commit and tag exist LOCALLY but were not pushed. To finish:\n` +
    `  git push ${remote} ${branch}\n` +
    `  git push ${remote} ${tag}\n` +
    `To undo the local release instead:\n` +
    `  git tag -d ${tag}\n` +
    `  git reset --hard HEAD~1`;

  try {
    execFileSync('git', ['push', remote, branch], { cwd: root, stdio: 'inherit' });
  } catch {
    die('failed to push the release commit.', recovery);
  }
  try {
    execFileSync('git', ['push', remote, tag], { cwd: root, stdio: 'inherit' });
  } catch {
    die(
      'the commit was pushed but pushing the tag failed.',
      `Finish with:\n  git push ${remote} ${tag}\nTo undo the local tag:\n  git tag -d ${tag}`,
    );
  }

  console.warn(
    `\nrelease: done. Pushed ${commitMessage} and ${tag} to ${remote}.\n` +
      `The GitHub Actions release workflow now validates the tag, publishes the\n` +
      `GitHub Release (ZIP + SHA-256 + SBOM + provenance), and deploys Pages.`,
  );
}

// Only run as the release CLI when invoked directly (e.g. `node scripts/release/index.mjs`),
// not when imported — this lets tests exercise pure helpers like isStagedFilesAllowed
// without triggering the real git/npm side effects in `main`.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => die(err?.stack || String(err)));
}
