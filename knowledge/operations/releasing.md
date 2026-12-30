---
type: operations-concept
title: Releasing
description: How a version is released from the Actions UI or from a checkout, what each path refuses, how an interrupted release resumes, which old Releases are deleted, what the hosted app shows between releases, and why a merge never releases by itself.
sources:
  - resource: ../../.github/workflows/manual-release.yml
  - resource: ../../.github/workflows/release.yml
  - resource: ../../scripts/release/index.mjs
  - resource: ../../scripts/release/eligibility.mjs
  - resource: ../../scripts/release/retention.mjs
status: stable
---

# Releasing

Every release is a deliberate human act. There are two ways to start one, and
both end in the same workflow, `.github/workflows/release.yml`, which verifies
the tag again and publishes the GitHub Release (ZIP, SHA-256, SBOM, signed
provenance) and the GitHub Pages site. No repository secret is needed, only the
run's `GITHUB_TOKEN` and OIDC.

- **From the Actions UI** (the usual way): the **Manual release** workflow,
  `.github/workflows/manual-release.yml`. It needs no checkout, so it works
  from a phone.
- **From a checkout:** `npm run release -- patch | minor | major` on `main`.
  It runs the full checks, bumps the version, commits, and pushes a `vX.Y.Z`
  tag, and the tag starts `release.yml`.

Both run `scripts/release/index.mjs`, so the release commit also files the
`CHANGELOG.md` section and refreshes the code statistics in `README.md`. To
catch up after a release that skipped either, run
`node scripts/release/changelog.mjs sync` or
`node scripts/release/code-stats.mjs` (needs `cloc`) and open a pull request.

## Releasing from the Actions UI

1. Open **Actions**, then **Manual release**, and tap **Run workflow**.
2. Leave `use_latest_merged_pr` ticked to release the newest merged pull
   request. To release an older one, untick it and enter that PR number; every
   run lists the candidates on its own page. Ticking the box _and_ entering a
   number stops the run rather than guessing.
3. Select `patch`, `minor`, or `major`.
4. **Tick `dry_run` and run it that way first,** then read the bilingual
   summary on the run page. `dry_run` defaults to unticked: a run without it
   releases for real.
5. If the summary is correct, run again with `dry_run` unticked, and confirm
   the tag, the GitHub Release and the Pages deployment it links.

### The release source is always one merged pull request

There is deliberately no "release the current tip of `main`" mode. One merged
pull request is the release's authorization and audit trail: it proves the
change was reviewed, that it landed on `main`, and that it is not itself a
`Release vX.Y.Z` commit or a `release/*` branch. `use_latest_merged_pr` changes
only who names the pull request; the same eligibility checks run either way.

### What it refuses

An arbitrary branch, commit SHA, version string, command, or CLI argument; a PR
that is not merged into `main`; a merge commit that is unreachable from `main`
or already in a release; a version whose tag already exists; and two releases at
once (both paths share the `production-release` concurrency group, and a release
in progress is never cancelled). The decision is in
`scripts/release/eligibility.mjs`. The bump type is never read from
Issue or PR text, comments, commits, or labels.

## Releasing from a checkout

Needs only Node.js and git:

```sh
npm run release -- patch             # 0.2.4 -> 0.2.5 (or minor, major)
npm run release -- v1.4.0            # an explicit version
npm run release -- patch --dry-run   # run every check, change nothing
npm run release -- patch --yes       # no confirmation prompt
```

It prints the exact plan and asks for `yes` before it changes anything. It
refuses a detached HEAD, a dirty tree, any branch but `main`, and a branch
behind its upstream, and it never force-pushes or overwrites a tag.

## If a release was interrupted

If the version-bump commit and tag exist but the GitHub Release does not,
running the workflow again for the same pull request completes the publish from
that tag, with no second commit or tag. This works while that version is the
current one: an older one is never published afterwards, because it would
replace the newer one on GitHub Pages. If the Release already exists, the run
reports `already released` and changes nothing. No commit or tag is ever
force-pushed, reset, or deleted.

## Old GitHub Releases are deleted

Only the newest 10 versions keep their GitHub Release, whatever minor version
they belong to: during early development the version numbers mark no line that is
maintained on its own. The number is `KEEP` in `scripts/release/retention.mjs`.
It is a count and not an age, so a pause in releasing never empties the list.

`release.yml` does this last, after the new Release and the Pages site are out.
The version being released, the one GitHub marks as latest, drafts and
pre-releases are never deleted. A failure here leaves the run green, because the
release itself is complete, and the next release deletes what is left. A
`dry_run` lists what would go and deletes nothing.

A deleted Release takes its page, ZIP, SHA-256 and SBOM with it, and they cannot
be restored. The Git tag and the version's release notes in `CHANGELOG.md` or
`docs/changelog/` stay, so the source of every version can still be checked out and built.

## What the hosted app shows between releases

app.refrain-sheet.com is not built by a release. Cloudflare Pages builds the
hosted app from every commit on `main`, so a merged change is online at once,
while the version in `package.json` goes up only with a release. The app says so
by itself: while `CHANGELOG.md` has entries under `[Unreleased]` at build time,
the version is followed by a `+` (`v0.15.1+`, `src/app/version.ts`), and Help >
Release Notes lists those entries first, under that same version. The release
commit files them under the new number, so the build of that commit shows the
plain version again. A release's ZIP and Pages site are built from that commit
and never have the `+`.

Nothing has to be switched by hand. A merge that only changes what no user
notices has no entry and adds no `+`. The version written into saved `.rsf`
files is the plain number (`src/core/app-identity.ts`).

## Why a merge never releases by itself

Whether a change is `patch`, `minor` or `major`, and whether it should be
released at all, is a human judgement: no label, commit convention or other rule
in this repository encodes it, and releasing every merge would also release
documentation and CI changes. A published Release, tag or Pages deployment also
has no non-destructive rollback, so nothing publishes one unattended.

To stop releases entirely, disable `release.yml` in the Actions tab.

## GitHub Pages

`release.yml`'s `deploy-pages` job publishes the hosted build. It needs one
repository setting, made once: **Settings → Pages → Build and deployment →
Source** is **GitHub Actions**.
