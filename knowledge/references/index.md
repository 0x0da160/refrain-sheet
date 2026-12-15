# References

Curated pointers to internal reference material and external specs/standards
this repository relies on. This is mostly an index — each entry is a link
plus one line, and the authoritative content stays where it already lives.
The exception is a short list of design reference notes kept here because
they have no other home; they are research material, not specs.
For the knowledge bundle's own domains, start at
[`knowledge/index.md`](../index.md), not here.

## Internal references

- [`knowledge/index.md`](../index.md) — the knowledge bundle's top-level
  domain map (Architecture, Operations, Formats, Agent loop, Domains, UI).
- [`docs/knip-baseline.md`](../../docs/knip-baseline.md) — the classified
  dead-code (Knip) audit baseline; reproduced with `npx knip`.
- [`docs/proposals/release-automation-gap.md`](../../docs/proposals/release-automation-gap.md) —
  why automatic release-on-merge is not implemented, and the manual release
  path that exists instead.
- [`docs/proposals/continuous-improvement-plan.md`](../../docs/proposals/continuous-improvement-plan.md)
  — a proposal-only roadmap; nothing in it is enabled.
- [`docs/proposals/csv-diff-review.md`](../../docs/proposals/csv-diff-review.md)
  — integration analysis for the "CSV Diff Review" feature request
  (Issue #255); proposal only, no feature code.
- [`docs/proposals/csv-row-deletion.md`](../../docs/proposals/csv-row-deletion.md)
  — design for deleting rows and duplicate rows in a plain CSV while every
  byte outside the deleted rows stays unchanged; proposal only, awaiting
  review.
- [`docs/proposals/feature-ideas-2026-12.md`](../../docs/proposals/feature-ideas-2026-12.md)
  — candidate features as of 2026-12-15 (practical, innovative and
  ambitious), in English and Japanese; an idea list only, nothing approved.
- [`docs/proposals/web-api-candidates-2026-12.md`](../../docs/proposals/web-api-candidates-2026-12.md)
  — 43 advanced web APIs reviewed for fit as of 2026-12-15 (in use, adopt,
  consider, watch, no), checked with Modern Web Guidance and webstatus.dev,
  in English and Japanese; review only, nothing approved.
- [`CHANGELOG.md`](../../CHANGELOG.md) — user-visible change history,
  Keep a Changelog format; it holds the current minor series, and older
  series are archived under [`docs/changelog/`](../../docs/changelog/0.8.md).
- [`THIRD-PARTY-NOTICES.md`](../../THIRD-PARTY-NOTICES.md) — third-party
  license notices for software bundled in the distributed build.
- Agent-workflow skills (`.claude/skills/*/SKILL.md`):
  - [`cleanup-audit`](../../.claude/skills/cleanup-audit/SKILL.md) — run
    Knip and classify findings into `docs/knip-baseline.md`.
  - [`open-pr`](../../.claude/skills/open-pr/SKILL.md) — verify, decide the
    CHANGELOG entry, and open a bilingual pull request that meets the
    `CLAUDE.md` contract.
  - [`safe-delete`](../../.claude/skills/safe-delete/SKILL.md) — delete one
    verified-dead code item in a single small, evidence-documented PR.
  - [`triage-dependencies`](../../.claude/skills/triage-dependencies/SKILL.md)
    — read the weekly maintenance run and the open Dependabot pull requests,
    and report what needs a human (read-only).
  - [`update-dependencies`](../../.claude/skills/update-dependencies/SKILL.md)
    — patch dependencies and toolchains, and run the quarterly EOL review
    against the full SBOM.
  - [`verify-change`](../../.claude/skills/verify-change/SKILL.md) — run the
    confirmed verification commands and report results honestly.
  - [`verify-ui`](../../.claude/skills/verify-ui/SKILL.md) — build the app,
    capture the changed screen at phone and desktop widths, in English and
    Japanese, in each theme, and report what the images show.

## Design reference notes

Kept in this folder. Background for design discussions only — nothing in them
is implemented or adopted by being listed here.

- [Spreadsheet shortcut comparison](spreadsheet-shortcut-comparison.md) —
  Excel for the web vs. Google Sheets vs. LibreOffice Calc keyboard shortcuts, where they
  disagree or collide with the browser, and what each row leaves open for
  Refrain Sheet. Checked against vendor help pages, not hands-on; not a
  spec (the shipped keys are in `src/app/shortcuts.ts`). Canonical text in
  Japanese.

## External references

- [Open Knowledge Format v0.2](https://github.com/GoogleCloudPlatform/open-knowledge-format/blob/main/SPEC.md)
  — the spec this `knowledge/` bundle itself conforms to.
- [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) — the format
  `CHANGELOG.md` follows (same URL cited there).
- [Semantic Versioning](https://semver.org/) — the versioning scheme
  `CHANGELOG.md` cites (same URL cited there).
- [Knip](https://knip.dev) — the unused-code analysis tool behind
  `knip.jsonc` and `docs/knip-baseline.md`.
