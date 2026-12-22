---
type: operations-concept
title: Security assessment — how vulnerabilities are looked for
description: The four layers of the vulnerability assessment (static analysis, dynamic testing, AI code review, live-site check), what each covers and cannot, when each runs, and how a finding is rated, reported and closed.
sources:
  - resource: ../../scripts/security/scan.mjs
  - resource: ../../scripts/security/dynamic.mjs
  - resource: ../../scripts/security/live.mjs
  - resource: ../../scripts/security/review-plan.mjs
  - resource: ../../docs/security-accepted.json
  - resource: ../../docs/security-review.json
  - resource: ../../.claude/skills/security-audit/SKILL.md
status: stable
generated:
  by: claude-code
  at: 2026-12-22T14:00:00Z
---

# Security assessment — how vulnerabilities are looked for

[security-threat-model.md](security-threat-model.md) says what must hold,
and [security-supply-chain.md](security-supply-chain.md) which controls
hold it. This concept says how the project keeps checking that they do,
across the whole repository: application, WASM core, landing site, build
scripts, workflows, dependencies, git history and assistant configuration.

## The four layers

| Layer           | Question it answers                                                           | Command                                                | Runs                                           |
| --------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------- |
| Static analysis | Does the source, the history or a dependency contain a known kind of mistake? | `npm run lint`, `npm run security:scan`                | Every pull request (lint); weekly (scan)       |
| Dynamic testing | Do the defences hold in a real browser when attacked?                         | `npm run security:dynamic`                             | Every pull request                             |
| AI code review  | Is there a flaw no rule describes?                                            | `npm run security:review-plan`, `security-audit` skill | Quarterly, and after a change to a tier 1 unit |
| Live-site check | Does the deployed site keep the guarantees the build made?                    | `npm run security:live`                                | After a release, and in each audit             |

No layer replaces another. A scanner finds patterns and misses logic; a
browser test proves a defence and says nothing about code it does not
reach; a review finds logic and is only as good as its last reading.

### Static analysis

- **Lint** (`eslint.config.js`) refuses HTML sinks everywhere in `src/`,
  and every network API outside `src/app/drive/`.
- **`npm run security:scan`** runs three scanners, pinned by version and
  SHA-256 in `scripts/security/tools.json`: gitleaks over the whole git
  history, OSV-Scanner over the npm and Rust lockfiles, and zizmor over
  `.github/`.
- **`dependency-review.yml`, `npm run audit:ci` and `check:dist`** are the
  gates that existed before; see
  [security-supply-chain.md](security-supply-chain.md).
- **CodeQL and Semgrep** are run by hand in an audit (the skill has the
  commands). They are slower and noisier, so they inform a review instead
  of gating a merge.

`security:scan` fails on anything `docs/security-accepted.json` does not
list. That file holds only false positives and choices a written policy
covers, each with a reason and a date to look at it again. An entry whose
finding is gone, or whose date has passed, fails too. A scanner that could
not run is a failure, never a pass.

### Dynamic testing

`npm run security:dynamic` attacks the offline, minimal and hosted builds
in Chromium:

1. **Injection probes** (`scripts/security/probes.mjs`) assume an attacker
   already runs script in the page, and try every way to connect out or run
   more. The same probes first run on a page without a policy, where each
   must succeed, so a probe that stopped working cannot pass for a defence.
2. **Hostile files** (`scripts/security/hostile-files.mjs`) are dropped on
   the window: markup, script links, external entities, scripted pictures,
   prototype keys, alias expansion, false sizes and cut-short files. Each
   must open and show its content as text, or be refused; none may run
   script, connect, add an active element, throw, or keep the page busy.

A server on the same machine counts what arrives, so "nothing connected"
is measured. `tests/core/hostile-input.test.ts` feeds the same files, and
thousands of damaged variants, to the decoders alone.

### AI code review

`docs/security-review.json` divides the repository into review units. Each
has a tier, what to look for, and the commit, date and depth of its last
review:

| Tier | What is in it                                               | Reviewed at least every |
| ---- | ----------------------------------------------------------- | ----------------------- |
| 1    | Reads input from outside, or enforces a boundary            | 92 days                 |
| 2    | Builds on tier 1: the interface, commands, the landing site | 183 days                |
| 3    | The rest: core logic, styles, tools, generated code         | 366 days                |

`npm run security:review-plan` lists the units that are due and the files
changed in each since its last review. A tracked file in no unit fails
`npm run test`, so new code cannot stay outside. The review itself is the
`security-audit` skill.

### Live-site check

`npm run security:live` makes a few ordinary requests to the project's own
two sites and compares what the hosting serves with what the build
intended. It never scans, sends payloads or touches another host.

## Handling a finding

1. **Confirm it.** Reproduce it with the smallest input, in the built
   application where possible. What could not be reproduced is reported as
   unconfirmed, with the reason.
2. **Rate it** by what an attacker gains and what the user must do first:

   | Severity | Meaning here                                                                                                 | Aim to fix within |
   | -------- | ------------------------------------------------------------------------------------------------------------ | ----------------- |
   | Critical | Opening a file or page runs an attacker's code or sends user data out; or a release can be replaced          | At once           |
   | High     | The same behind an unusual but realistic step; encrypted content or a credential exposed                     | 7 days            |
   | Medium   | A defence layer fails while another still holds; a file makes the application unusable or loses unsaved work | 30 days           |
   | Low      | Hardening; needs a mistake elsewhere to matter                                                               | Next release      |

3. **Report it privately** to the maintainer. This repository is public, so
   an open finding never appears in an Issue, a pull request, a commit, a
   committed file or a CI log. `security-reports/` is ignored by git, and
   scheduled runs print counts per rule only.
4. **Fix it with its test.** The pull request that fixes it adds the input
   to the hostile files or a unit test, and looks for the same mistake
   elsewhere.

## What this does not cover

- Browsers other than Chromium in the dynamic check. Firefox and Safari
  apply the same policy, except where the threat model notes otherwise.
- Google's own scripts, the hosting provider and GitHub.
- A person's browser extensions, device, or a password they shared.
- Unknown flaws in general. A clean run means these checks found nothing,
  not that nothing is there.
