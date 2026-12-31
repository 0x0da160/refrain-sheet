# Operations

Security policy, supply-chain controls, releases, communication, and
performance engineering for Refrain Sheet.

- [Security threat model](security-threat-model.md) — the offline-by-design
  guarantee, the Google Drive sync exception's exact scope, the trust
  boundaries and controls table, and how the formula engine treats every
  input as hostile.
- [Security supply-chain controls](security-supply-chain.md) — dependency
  policy, lockfile enforcement, npm hardening, CI permission model, Actions
  pinning, and release security controls.
- [Security assessment](security-assessment.md) — how vulnerabilities are
  looked for (static scan, dynamic browser attacks, AI code review,
  live-site check), when each runs, and how a finding is rated, reported
  privately and closed.
- [Dependency lifecycle](dependency-lifecycle.md) — weekly patching,
  the quarterly EOL review, the full SBOM as inventory, and the
  `check:eol` gate on `docs/eol-register.json`.
- [Releasing](releasing.md) — how a version is released from the Actions UI
  or a checkout, what each path refuses, and why a merge never releases by
  itself.
- [Bilingual communication](bilingual-communication.md) — English first,
  then Japanese, in every human-facing message an agent writes.
- [Performance principles](performance-principles.md) — the responsiveness
  principles, the "what is optimized where" map, and the deliberate
  non-optimizations (including the WASM-offload candidates survey from
  Issue #408).
- [Performance measurements](performance-measurements.md) — how to
  reproduce the benchmark suite, and the measured numbers for a specific
  revision, with those of large CSV files in a browser. Time-sensitive:
  re-run `npm run bench` or `npm run bench:large-csv` before relying on the
  numbers for a new decision.
- [Million-row demo workbook and browser benchmark](million-row-demo.md) —
  the deterministic sales-analysis workbook (one million detail rows), how
  to generate it, the real-operation browser benchmark, and the
  before/after numbers of the 2026-11 recalculation work. Time-sensitive.
