---
type: operations-concept
title: Dependency lifecycle — patching cadence and EOL management
description: How often dependencies and toolchains are updated, how end of life is tracked from the full SBOM, and which gates enforce both (Dependabot, check:eol, the weekly maintenance workflow, the session-start hook).
sources:
  - resource: ../../scripts/release/sbom.mjs
  - resource: ../../scripts/check/eol.mjs
  - resource: ../../docs/eol-register.json
  - resource: ../../docs/eol-plan.md
  - resource: ../../.github/dependabot.yml
  - resource: ../../.github/workflows/scheduled-checks.yml
status: stable
generated:
  by: claude-code
  at: 2026-09-26T12:00:00Z
---

# Dependency lifecycle — patching cadence and EOL management

Complements [security-supply-chain.md](security-supply-chain.md), which
says _what_ may be installed and _how_ (exact pins, lockfiles,
`--ignore-scripts`). This concept says _how often_ it is updated and _how
end of life is caught before it arrives_.

## Two cadences

| Cadence       | What                                                                                                                                                                                                                                               | Driven by                                                                                                                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Weekly**    | Patch and minor updates of npm packages, Cargo crates, GitHub Actions and the Docker base image; any security advisory as soon as it is known (do not wait for the week).                                                                          | Dependabot (`.github/dependabot.yml`: grouped patch/minor PRs, a 3-day cooldown after each release) and `.github/workflows/scheduled-checks.yml` (full `npm audit`, `npm outdated` summary, full SBOM artifact). |
| **Quarterly** | The EOL review: every entry of `docs/eol-register.json` re-checked against upstream, majors that are due taken (or planned with a date), `docs/eol-plan.md` rewritten, `reviewed` bumped. Also the Rust toolchain, wasm-pack and wasm-bindgen-cli. | `npm run check:eol` fails once `reviewed` is older than `reviewIntervalDays` (92).                                                                                                                               |

Majors are not deferred by default: take a major when its ecosystem
supports it (peers, engines) and the full verification suite passes. When
it cannot be taken yet, record why and a due date as the entry's `plan`.
When upstream publishes a side-by-side path, take the new major and plan
only the remaining shim (e.g. TypeScript 7, below).

## The full SBOM is the inventory

`npm run sbom` (the release artifact) lists only the production npm tree.
`npm run sbom:full` (`scripts/release/sbom.mjs`) writes a CycloneDX 1.5 document
covering everything that builds, tests, or ships the app: every npm package
in the lockfile, every Rust crate in `wasm/Cargo.lock`, the toolchains
(Node.js lines from the Dockerfile and every workflow, the Debian base
image, Rust, rustup, wasm-pack, wasm-bindgen-cli) and every GitHub Action.
Each component carries `refrain:scope` (`direct`, `toolchain`,
`transitive`), `refrain:cycle`, and the committed files that pin it.

## The EOL register and its gate

`docs/eol-register.json` holds one entry per `direct` or `toolchain`
component, keyed `<ecosystem>:<name>@<cycle>` (cycle = SemVer major, or
`0.minor` below 1): the upstream `eol` date (or `null` for rolling
releases where only the newest line is supported), a one-line `support`
note, and an optional `plan` (`action` + `due`). `npm run check:eol`
(`scripts/check/eol.mjs`) builds the SBOM in memory and fails when:

- a component has no entry, or an entry matches nothing (a major upgrade
  must move its entry to the new cycle);
- a component is past its `eol`, or within `warnWithinDays` (180) of it
  without a plan;
- a plan's `due` date has passed;
- the quarterly review is overdue.

The first rule is structural and blocks pull requests (ci.yml). The other
three depend on the date, not on the change, so pull-request CI reports
them as warnings (`--overdue-as-warning`) and the weekly `scheduled-checks.yml` run
fails on them. The session-start hook runs the check with `--no-fail`, so
every Claude Code session starts knowing what is overdue.

## Rules that are easy to get wrong

- **Pinned together:** the Rust channel lives in `rust-toolchain.toml`; the
  rustup, wasm-pack and wasm-bindgen-cli versions and SHA-256 sums in
  `wasm/toolchain.env`. The Docker image, `.github/workflows/wasm.yml` and the
  session-start hook all install from those two files with
  `scripts/build/install-wasm-tools.sh`. The `wasm-bindgen` crate must equal
  wasm-bindgen-cli. Change them in one commit and rebuild the payload
  (`npm run build:wasm`); wasm.yml proves byte-reproducibility.
- **Generated payloads:** a `sql.js` bump needs `npm run build:sqljs`
  (`check:generated`); a Cargo bump needs `npm run build:wasm`. The frozen
  `.rsf` fixtures pin the codecs' compressed output, so a codec upgrade
  that changes the bytes is caught by `tests/core/rsf/fixtures.test.ts`.
- **Lockfile-only resolution:** agents do not run `npm install`; edit
  `package.json`, then `npm update --package-lock-only --ignore-scripts`,
  then `npm ci --ignore-scripts`. The committed `.npmrc` sets
  `min-release-age=3`, so that resolution skips anything published less
  than three days ago, the same wait as Dependabot's `cooldown` (npm 11.10+;
  Node.js 24 ships npm 11). A security fix that cannot wait passes
  `--min-release-age=0` to that one command, noted in the pull request.
- **Overrides:** an `overrides` entry in `package.json` is a stopgap for a
  published advisory in dev tooling, pinned exactly like every other
  dependency. Prefer a real upgrade within the dependents' declared ranges
  (`npm update <pkg> --package-lock-only --ignore-scripts`) and add an
  override only when no dependent's range admits a fixed release. An exact
  pin freezes the version, so a later advisory against the pinned release
  cannot be fixed by an update: remove the override as soon as every
  dependent resolves a fixed release without it, and look for that at each
  quarterly review. (The `minimatch@11.0.3` pin, added for
  GHSA-g3hv-75wg-m249 while eslint still declared `^10`, was removed once
  eslint, `@eslint/config-array` and `@typescript-eslint/typescript-estree`
  declared `^11` and 11.0.3 itself fell under GHSA-cf2h-pxjq-68xw.)
- **Two TypeScripts (npm aliases):** `tsc` is TypeScript 7, installed as
  `"@typescript/native": "npm:typescript@^7…"`. TypeScript 7.0 ships no
  JavaScript API, so `typescript` is an alias of TypeScript's compatibility
  package `@typescript/typescript6` (the 6.0 API, `tsc6`) for typescript-eslint,
  as the 7.0 announcement recommends. Never move `typescript` itself to 7.x
  while typescript-eslint requires `<6.1.0`. npm checks only the version of an
  installed alias, not its package name, so changing an alias's target needs
  the old `node_modules/<alias>` entry deleted from `package-lock.json` before
  `npm update <alias> --package-lock-only --ignore-scripts`. The SBOM tracks an
  alias under its real package name (`npm:typescript@7`,
  `npm:@typescript/typescript6@6`).
- **Release and deploy workflows** (`release.yml`,
  `manual-release.yml`) are high-risk: their action and Node.js upgrades are
  planned in the register and need human approval.
- **Notices:** `THIRD-PARTY-NOTICES.md` records exact versions of runtime
  dependencies and linked crates (`tests/tooling/third-party-notices.test.ts`).
