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
  domain map (Architecture, Operations, Formats, Domains, UI).
- [`docs/backlog.md`](../../docs/backlog.md) — ideas written down but not
  built, in English and Japanese; nothing in it is approved.
- [`CHANGELOG.md`](../../CHANGELOG.md) — user-visible change history,
  Keep a Changelog format; it holds the current minor series, and older
  series are archived under [`docs/changelog/`](../../docs/changelog/0.8.md).
- [`THIRD-PARTY-NOTICES.md`](../../THIRD-PARTY-NOTICES.md) — third-party
  license notices for software bundled in the distributed build.
- Agent-workflow skills (`.claude/skills/*/SKILL.md`):
  - [`open-pr`](../../.claude/skills/open-pr/SKILL.md) — verify, decide the
    CHANGELOG entry, and open a bilingual pull request that meets the
    `CLAUDE.md` contract.
  - [`triage-dependencies`](../../.claude/skills/triage-dependencies/SKILL.md)
    — read the weekly scheduled checks run and the open Dependabot pull requests,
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
  `knip.jsonc` and `npm run check:knip`.
