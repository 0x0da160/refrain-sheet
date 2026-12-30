# .github/workflows/CLAUDE.md

Local rules for GitHub Actions workflows. The root
[`CLAUDE.md`](../../CLAUDE.md) still governs. **Any change to a workflow's
permissions, triggers, or secrets is high-risk: get human approval first.**

- **Permissions:** read-only default (`permissions: contents: read`) at the
  top; widen per job, only to what that job needs.
- **Triggers:** `pull_request`, never `pull_request_target`. Never run code
  from a pull request's head in a job that holds a secret or write access.
- **Pinning:** official `actions/*` pinned to a major tag; every third-party
  action pinned to a full commit SHA with a version comment. A downloaded
  tool is pinned by version and verified against a recorded SHA-256
  (see `scripts/build/install-wasm-tools.sh`), never `curl | sh`.
- **Workflows in use:** `ci.yml` and `dependency-review.yml` (pull requests),
  `wasm.yml` (Rust/WASM changes), `scheduled-checks.yml` (weekly: full audit,
  EOL gate, full SBOM, static security scan), `manual-release.yml` → `release.yml`
  (releases; the release commit also files the CHANGELOG.md section and the
  README code statistics, and `release.yml` ends by deleting the GitHub
  Releases of all but the newest versions, never a tag). Don't add
  a workflow that runs on every push or merge unless it gates something; a
  rarely useful job belongs in a manual (`workflow_dispatch`) workflow or in
  the release.
- **Shared steps:** `.github/actions/setup` installs Node.js and the locked
  dependencies; CI's static checks are `npm run check` and its browser checks
  `npm run check:browser`, so a new gate is added to `scripts/check/index.mjs`
  or `scripts/check/browser.mjs`, not to `ci.yml`. The release workflows keep
  their own steps.
- **Names:** a workflow's `name` matches its file name, and every job has a
  `name`.
- **Secrets:** no workflow uses a repository secret. If one is ever needed,
  reference it only as `secrets.<NAME>` in the step that uses it, and never
  transform, echo, or log it.
- **Merges and deploys stay human.** No workflow merges; Pages deploys only
  from the tag-triggered `release.yml`.
- **Logic lives in scripts.** A step that decides something calls a script with
  tests (`scripts/release/eligibility.mjs`), so a `run:` stays a few commands.
- `tests/tooling/release/` asserts release invariants. See
  `knowledge/operations/releasing.md` and
  `knowledge/operations/security-supply-chain.md`.
