# Bundle log

## 2026-09-22

**Creation.** Bundle root and the `architecture/` domain created, migrating
`docs/architecture.md` into four focused concepts: `system-overview.md`,
`module-boundaries.md`, `dependency-rules.md`, and `invariants.md`.
`docs/architecture.md` itself was left in place, unedited — it remains the
source of record until a follow-up change adds a transition pointer and
updates in-repo cross-references, per the repository's documentation
migration policy (`CLAUDE.md`).

**`operations/` domain added.** `docs/security.md` migrated into two
concepts (`security-threat-model.md`, `security-supply-chain.md`) and
`docs/performance.md` into two more (`performance-principles.md`,
`performance-measurements.md`, the latter carrying a `stale_after` date
since it holds dated benchmark numbers). Both source docs left in place,
unedited, same as `docs/architecture.md` above.

**`formats/` domain added.** `docs/rsf-format.md` (the largest doc in the
repo, 1399 lines) migrated into `formats/rsf/`: `overview.md` (design
goals, compression, container header, workbook/worksheet model),
`grammar-single-sheet-body.md` and `grammar-workbook-body.md` (the two
container bodies' full version-gated field layouts),
`cross-sheet-references.md`, `values.md` (the formula value model, error
set, date serials), `dynamic-arrays.md` (spill), and `compatibility.md`
(versioning history). While transcribing `compatibility.md`'s version-bump
table, found that the source document's own narrative "Older container
revisions" section skips three real version bumps (wrap-long-rows at body
version 5, and the border-style/comments bumps at versions 10–11) that its
own earlier version-selection sections do document correctly — the table
here is built from those authoritative version-selection sections instead
of the narrative prose, and includes all of them. `docs/rsf-format.md`
itself was left in place, unedited, same as the other migrated docs.

**`agent-loop/` domain added.** `docs/agent-operations.md` (961 lines)
migrated into `knowledge/agent-loop/` — **not** a straight port, unlike
the three domains above. The source document mixes four different kinds
of content under one flat heading structure: durable policy (what Claude
may decide on its own, the bilingual-communication contract), an
operational runbook (how a human runs the loop from a phone), reference
configuration (workflow permissions, model/auth selection), and a
roadmap of features that are explicitly documented as **not enabled**
(auto-merge criteria, scheduled autonomous research). Splitting by kind
rather than by source heading order produced eight concepts:
`lifecycle.md`, `autonomous-execution-policy.md`,
`bilingual-communication.md`, `smartphone-operation.md`,
`notifications.md`, `configuration-and-permissions.md`,
`budget-rollback-and-release.md`, and `roadmap-not-enabled.md`. The last
one carries `status: proposed` rather than `stable` — every other concept
in this bundle so far has described shipped, current behavior, and this
is the bundle's first concept that deliberately does not, so its status
field says so rather than leaving a reader to infer it from the title.
`configuration-and-permissions.md` also carries forward, without
resolving, a discrepancy already recorded in the source document itself:
`main` currently has no branch protection configured, contradicting the
setup steps the same document describes — flagged for the maintainer,
not silently fixed or silently dropped. `docs/agent-operations.md` itself
was left in place, unedited, same as the other migrated docs.

**Transition banners added**, then **legacy docs deleted.** A later change
added a `> **Migrated.**` banner to the top of each of the five source
docs, pointing readers at its `knowledge/` replacement. Once the banners
had been live for a review cycle, a follow-up audit re-verified each
domain against its source doc, closed the handful of real content gaps it
found (the SQL-engine specifics and `@theme` bridging sentence in
`architecture/`, the "Before / after" measurement table and the
`statsAggregate` note in `operations/`, and the label-creation commands
and the "safely testing the loop" walkthrough in `agent-loop/` —
`formats/rsf/` had none), updated every in-repo cross-reference that
pointed at a `docs/*.md` path, and then deleted `docs/architecture.md`,
`docs/security.md`, `docs/performance.md`, `docs/rsf-format.md`, and
`docs/agent-operations.md`. This bundle is now the sole source for that
knowledge; `sources:` frontmatter across these concepts keeps citing the
removed doc paths as historical provenance, not as live links.

**`domains/` domain added.** A new domain, not a migration of an existing
`docs/*.md` file: `README.md` (the current, exhaustively maintained
product spec) is the primary source for eight concepts covering
user-facing spreadsheet/CSV-editor behavior that `architecture/`,
`operations/`, and `formats/rsf/` don't already own —
`csv-preservation-guarantee.md`, `workbook-and-worksheet-lifecycle.md`,
`formulas-and-references.md`, `formula-functions-and-errors.md`,
`dynamic-arrays-and-spilling.md`, `undo-redo-and-history.md`,
`import-export-and-conversion.md`, and
`version-history-and-snapshots.md`. Each claim was cross-checked against
the relevant `src/core/` module (`lossless-document.ts`/`serializer.ts`/
`encoding.ts`, `worksheet.ts`/`rsf-document.ts`, `formula.ts` and the
`formula-*.ts` family, `spill.ts`, `history.ts`, `csv-export.ts`/
`json-import.ts`/`json-export.ts`/`xlsx-import.ts`/`xlsx-export.ts`)
rather than transcribed from the README alone; the XLSX import/export and
version-history Preview behavior predate this repo's `CHANGELOG.md`
window or were added after the README's original migrated-docs baseline,
so those two concepts also cite `CHANGELOG.md` entries and the export
source modules directly. Several concepts deliberately link outward
instead of duplicating: worksheet kinds and the two tab strips defer to
`architecture/system-overview.md`'s existing "Workbooks and worksheets"
section for the code-level model; the spill bounds table and RSF
body-version tables defer to `formats/rsf/dynamic-arrays.md` and
`formats/rsf/compatibility.md`; the atomic-history and sort-is-view-state
guarantees defer to `architecture/invariants.md`. `domains/index.md` is a
reserved index with no frontmatter, matching `architecture/index.md`'s
pattern.

**`ui/` domain added.** A new domain, not a migration of an existing
`docs/` file — no prior document covered interaction/presentation
behavior end to end. Ten concepts built primarily from `README.md`'s
~1960-line product spec: `editing-and-ime.md`, `selection-and-navigation.md`,
`copy-paste-fill-and-flash-fill.md`, `find-replace-and-goto.md`,
`column-resize-and-autofit.md`, `view-formatting-and-panels.md`,
`tabs-and-worksheet-strip.md`, `accessibility.md`, and
`theming-and-visual-system.md` link out to `architecture/` (command flow,
module boundaries, invariants) rather than repeating it. Two concepts
required grounding beyond the README:

- `mobile-and-touch.md` — the README barely mentions touch, so this concept
  is built directly from `src/styles/mobile-layout.css`, `src/ui/dom.ts`,
  `src/ui/grid.ts`'s pointer-event handling, and the mobile/touch test
  suite (`tests/grid-touch.test.ts`, `tests/mobile-input-focus.test.ts`,
  `tests/mobile-menu.test.ts`, `tests/mobile-zoom.test.ts`,
  `tests/side-panel-mobile-dock.test.ts`) rather than invented from thin
  prose; it is deliberately shorter than its siblings for that reason.
- `theming-and-visual-system.md` — while grounding the "Theme (light /
  dark)" section, found that `README.md` describes only System default /
  Light / Dark and says new users start on System default, but
  `src/app/theme.ts` defines a fourth `'hybrid'` choice that is actually
  `DEFAULT_THEME`, confirmed by CHANGELOG entries for issues #363 and
  #393. Documented from the code and CHANGELOG, with the README gap
  flagged in-file for a maintainer to reconcile, rather than silently
  fixed or silently dropped — same treatment as the branch-protection
  discrepancy above.

`view-formatting-and-panels.md` similarly flags, rather than resolves, a
second stale line: `README.md`'s own "Limitations" section still says
"Sorting and filtering are not available in this version," contradicting
the detailed Filtering (RSF) / Sorting (RSF) sections earlier in the same
document.

## 2026-09-22 (later)

**`references/` domain added.** A single reserved index,
`references/index.md`, not a multi-concept domain — there was not enough
distinct material to justify a split. It curates pointers rather than
prose: internal reference-shaped files (`docs/knip-baseline.md`,
`docs/release-automation-gap.md`, `docs/continuous-improvement-plan.md`,
`docs/csv-diff-review-proposal.md`, `CHANGELOG.md`,
`THIRD-PARTY-NOTICES.md`, and the seven `.claude/skills/*/SKILL.md`
agent-workflow skills) plus external specs/standards actually cited in the
codebase (Open Knowledge Format v0.2, Keep a Changelog, Semantic
Versioning, and Knip — each verified by grep before listing). Deliberately
left out: `sql.js`, already covered as a dependency in
`operations/security-supply-chain.md`; `cloc`, a stats tool rather than a
spec the project implements or follows; and routine GitHub/tooling config
(`.github/labels.yml`, `.github/ISSUE_TEMPLATE/`, `knip.jsonc`) that isn't
itself reference material.

**`decisions/` domain added — small, after an audit that mostly said
"already covered."** Five candidate decisions were investigated against
the standing bar of "only decisions that would otherwise be rediscovered
repeatedly, grounded in code/tests/an authoritative source, no filler":

- **No WASM formula evaluator / no formula worker** —
  `architecture/dependency-rules.md`'s own "Why no Rust/WASM formula
  evaluator, and no formula worker" section is already a self-contained
  decision record (what was considered, why rejected, where to look if
  profiling changes the answer). Adding a `decisions/` file would only
  restate it under a different `type:`. **Skipped, duplicate.**
- **WASM/JS boundary scope** —
  `operations/performance-principles.md`'s "Deliberate non-optimizations"
  and "WASM-offload candidates surveyed, not adopted (Issue #408)"
  sections already give per-candidate rationale in more detail than a
  general framework could add without restating them. **Skipped,
  duplicate.**
- **RSF versioning/compatibility policy** —
  `formats/rsf/compatibility.md` and `formats/rsf/overview.md` already
  state the "reject-don't-guess" and "keep the common case maximally
  compatible" rationale inline, and the bump-only-when-triggering-data
  pattern is documented, not just observed. **Skipped, duplicate.**
- **sql.js over a hand-written SQL parser** — the replacement and its
  reason (joins/subqueries/real SQL functions while staying local) are
  already recorded in `CHANGELOG.md`'s 0.7.11 entry and
  `architecture/system-overview.md`'s SQL engine section in enough detail
  that a decision record would add little. **Skipped, duplicate.**
- **No UI framework** — genuinely not stated as a decision anywhere;
  `architecture/module-boundaries.md` only records the fact in passing.
  Grounded instead by combining two real, separately-documented policies —
  `operations/security-supply-chain.md`'s general dependency-minimalism
  policy, and the grid's hand-rolled `LayoutSignature`-gated repaint path
  in `src/ui/grid.ts` (the same reason `module-boundaries.md` gives for
  excluding the grid from the Tailwind migration) — since neither doc
  states the UI-framework question directly. **Added** as
  `decisions/no-ui-framework.md`.

`decisions/index.md` is a reserved index with no frontmatter, matching the
other domain indexes, and explicitly says most rationale already lives
inline in the other domains rather than here.

## 2026-09-23

**Repository structural cleanup.** Corrected the production-dependency
count (four, including `lucide`) in `operations/security-supply-chain.md`
and `decisions/no-ui-framework.md`. Resolved the one documented layering
exception in `architecture/module-boundaries.md` (the app identity moved to
`src/core/app-identity.ts`) and recorded how the layering rule is now
enforced. Documented the frozen `.rsf` fixture corpus in
`formats/rsf/compatibility.md`, that the Drive client is compiled out of the
offline build in `operations/security-threat-model.md`, and `UiPort`'s new
home in `architecture/system-overview.md`. Removed the repeated "migrated
from `docs/…`" notes from the root and domain indexes (history stays here),
so the files every task reads first carry only navigation.
`scripts/check-knowledge-frontmatter.mjs` now also checks relative links,
repository paths, and `stale_after` dates.

**Workflow cleanup.** Removed the dormant Issue-driven agent-loop workflows
(`issue-triage`, `prepare-issue-spec`, `implement-issue`, `review-pr`,
`close-loop`) and `code-stats.yml`; noted the removal in
`agent-loop/index.md` and `agent-loop/lifecycle.md` and updated the CI
permission model and pinning policy in `operations/security-supply-chain.md`.
Release commits now carry the CHANGELOG.md section and README code
statistics; the manual `release-docs.yml` workflow catches either up.

## 2026-09-25

**IP risk policy added.** A Japanese-language policy on pursuing an
Excel-familiar feel without reproducing Excel's visual expression, assets,
branding, or proprietary behavior was edited into
`decisions/ip-risk-policy.md` (English summary, canonical Japanese text):
unresolvable citation markers were replaced with a numbered reference list,
the landing-page reference was pointed at `site/template.html`, and the
escalation conditions were tied to the root `CLAUDE.md` "High-risk changes"
rule, which now names third-party IP risk. Linked from `decisions/index.md`,
the bundle root, `ui/index.md`, and `src/ui/CLAUDE.md`.

**Spreadsheet shortcut comparison added.** A Japanese design memo comparing
Excel for the web and LibreOffice Calc keyboard shortcuts was edited into
`references/spreadsheet-shortcut-comparison.md` (English summary, canonical
Japanese text). It is a reference note, not a decision, so it went under
`references/` rather than `decisions/`; the references index now allows such
notes alongside its links. The edit dropped references to a local text file
and to an earlier draft, carries a `stale_after` date because the vendor pages
change, and adds how the table relates to the shipped shortcut rules in
`src/app/shortcuts.ts` and to `decisions/ip-risk-policy.md`. Linked from the
references index, the bundle root, `ui/index.md`, and `src/ui/CLAUDE.md`.

**Shortcut review against the comparison reference.** Added grid-scoped
Ctrl+H / Ctrl+G / Ctrl+E, F3 / Shift+F3 while the Find bar is open, F9, and
Ctrl+Alt+PageDown / PageUp. Updated `ui/accessibility.md` (key-ownership
rule), `ui/find-replace-and-goto.md`, `ui/selection-and-navigation.md`,
`ui/copy-paste-fill-and-flash-fill.md`, the worksheet-switching tables, and
added an adoption table to `references/spreadsheet-shortcut-comparison.md`.

**Spreadsheet keys always win; Find and Replace side panel.** Ctrl+F / Ctrl+H
(Cmd+Shift+H on macOS) / Ctrl+G / Ctrl+E and F3 / Shift+F3 are now the app's
wherever focus is, not only in the grid. Find and Replace became one side
panel with Find Next and Find All (a clickable result list). Updated
`ui/find-replace-and-goto.md`, `ui/accessibility.md`,
`ui/selection-and-navigation.md`, `ui/copy-paste-fill-and-flash-fill.md`,
`ui/mobile-and-touch.md`, `ui/view-formatting-and-panels.md`,
`architecture/system-overview.md`, and the adoption table in
`references/spreadsheet-shortcut-comparison.md`.

## 2026-09-26

**Google Sheets added to the shortcut comparison.** The owner's revised memo
added Google Sheets (default PC shortcuts) between Excel for the web and
LibreOffice Calc. `references/spreadsheet-shortcut-comparison.md` now
compares three products and adds rows the memo raised (paste values vs.
paste formatting on `Ctrl + Shift + V`, fill down/right, borders, clear
formatting, Google's `F4` / `F9` / `Ctrl + E` meanings, sheet switching on
`Alt + ↓/↑`). Rows from the earlier Excel/Calc check that the memo dropped
were kept. The English summary's stale "grid-only Ctrl+F/H/G/E" wording was
corrected to "always the app's", and the adoption table gained Cut, Fill
Down, and Paste Values rows.

**Grid movement keys and three more shortcuts.** Tab / Shift+Tab now move
right / left with a cell selected (falling through to the browser at the
row edge, so there is no keyboard trap), Shift+Enter moves up, and
Shift+F11 / Ctrl+/ / Ctrl+\ insert a worksheet, show the shortcut list, and
clear formatting. Updated `ui/selection-and-navigation.md`,
`ui/accessibility.md`, and the adoption table in
`references/spreadsheet-shortcut-comparison.md`.

**F4 reference toggle and number format keys.** F4 while typing a formula
cycles the reference at the caret through A1 / $A$1 / A$1 / $A1
(`src/core/formula/ref-toggle.ts`), and Ctrl+Shift+1 / 4 / 5 apply number,
currency, and percent presets. Updated `ui/editing-and-ime.md`,
`ui/view-formatting-and-panels.md`, and the adoption table in
`references/spreadsheet-shortcut-comparison.md`.

**Cut.** Added Edit > Cut / Ctrl+X: copy, then clear the source cells as
one history entry; pasting is an ordinary paste. Documented in
`ui/copy-paste-fill-and-flash-fill.md` and marked adopted in
`references/spreadsheet-shortcut-comparison.md`.

**Ctrl+Arrow data-edge jumps.** Added Ctrl+Arrow / Ctrl+Shift+Arrow in the
grid (`src/ui/grid/data-edge.ts`). Documented in
`ui/selection-and-navigation.md` and marked adopted in
`references/spreadsheet-shortcut-comparison.md`.

**F4 / F7 / F8 unbound (owner decision).** The owner chose to remove the
non-standard bindings: F4 (New), F7 / Shift+F7 (worksheet switching), and
F8 (Close Tab). New and Close Tab are menu-only; worksheet switching keeps
Ctrl+Alt+PageDown / PageUp. Updated `ui/tabs-and-worksheet-strip.md`,
`ui/editing-and-ime.md`, `domains/workbook-and-worksheet-lifecycle.md`,
and the adoption table in `references/spreadsheet-shortcut-comparison.md`.

**Shortcut final pass.** Added Paste Values / Paste Formatting (Edit >
Paste Special; Ctrl+Shift+V runs Paste Values by default, switchable
in File > Settings…), Ctrl+; / Ctrl+Shift+; date and time entry, the
number-format presets on the Format menu, Ctrl+Enter (apply and stay), and
screenful PageUp / PageDown; the shortcut list is grouped and
platform-specific. Updated `ui/copy-paste-fill-and-flash-fill.md`,
`ui/editing-and-ime.md`, `ui/selection-and-navigation.md`, and the adoption
table in `references/spreadsheet-shortcut-comparison.md`.

**UI writing and wording rules.** Added `ui/ui-writing-and-wording.md`
from an owner-supplied draft: principles, notation defaults, recommended
terms, situational examples, and the review checklist for in-app strings
(canonical text in Japanese). The draft's landing-page paths were
corrected to `site/i18n.js` and the generated `landing/` pages, and its
"reconcile with the real strings first" step was done: §7 records the
current `src/locales/ja.json` strings that differ from the rules, to be
fixed one focused change at a time. Linked from `ui/index.md`,
`src/ui/CLAUDE.md`, and the root `CLAUDE.md`.

**Dependency lifecycle.** Added `operations/dependency-lifecycle.md`: the
weekly patching and quarterly EOL-review cadences, the full SBOM
(`scripts/sbom.mjs`, `npm run sbom:full`) as the inventory, and the
`docs/eol-register.json` gate (`npm run check:eol`) with its enforcement
points (ci.yml, the weekly `maintenance.yml`, Dependabot, the
session-start hook). Linked from `operations/index.md`, the root
`CLAUDE.md`, and `security-supply-chain.md`, whose Actions-pinning example
and workflow list were brought up to date.

**Landing page renewal.** The landing site was rebuilt around the approved
requirements (`docs/lp-renewal-requirements.md`): `site/template.html` is
now a skeleton that includes one partial per section from `site/partials/`,
and the hero demo draws the real app screen from the app's own strings and
tokens (design system D-42). `decisions/ip-risk-policy.md` now points at
the FAQ partial, which carries the "not an Excel replacement / no Excel
compatibility guarantee" statements the policy relies on; the old
comparison table is gone.

**Repository layout reorganized.** Directory modules replace the
file-plus-directory pairs (`src/app/commands/index.ts`,
`src/app/state/index.ts`, `src/ui/grid/index.ts`, `src/ui/dialogs/index.ts`);
`src/wasm-gen/` became `src/generated/`; stylesheets were renamed after
their UI modules and loaded from `src/styles/index.css`; tests moved into
`tests/{core,app,ui,tooling,site}/` and scripts into
`scripts/{build,check,release,lib,ui-check}/`; proposals moved to
`docs/proposals/`. `design-system/1.0.0/` and every committed copy of a
design-system master were removed — the builds read the masters directly.
Paths across the bundle were updated; the new rules are recorded in
`architecture/module-boundaries.md` ("Layout and naming") and enforced by
`npm run check:layout`.

**Structural refactoring (proposal R0–R9).** `src/core/` is grouped into
`csv/`, `formula/`, `workbook/`, and `interchange/`; the formula engine is
split into tokenizer/parser/evaluator/rewrite modules with one function
file per group, and its rank order is enforced by
`tests/tooling/architecture.test.ts`. `RsfDocument` extends a `Workbook`
base with `RecalcEngine`, `SheetRegistry`, and `VersionHistory`
collaborators. Commands are declared once in `src/app/commands/catalog/`;
the grid is a `GridCore` plus collaborators; `main.ts` became `ui/shell/`.
Paths across the bundle were updated (`architecture/dependency-rules.md`,
`system-overview.md`, the domain and RSF format files); the outcome is
recorded in `docs/proposals/structural-refactoring-plan.md`.

## 2026-11-02

**Skill cleanup.** Removed the four dormant Issue-driven agent-loop skills
(`triage-issue`, `prepare-issue-spec`, `implement-issue`, `review-pr`) from
`.claude/skills/`; the workflows they served had been removed on
2026-09-23. The other four skills (`cleanup-audit`, `safe-delete`,
`update-dependencies`, `verify-change`) are unchanged. Updated the status
note in `agent-loop/index.md`, the skills list in `references/index.md`, and
the one path reference in `agent-loop/budget-rollback-and-release.md`.

## 2026-11-03

**`open-pr` skill.** Added `.claude/skills/open-pr/SKILL.md`, which turns
finished work into a pull request that meets the `CLAUDE.md` contract: run
`verify-change` on the final commit, decide the `CHANGELOG.md` entry (or the
`Changelog: not-needed` opt-out), check for high-risk areas, and write the
English-then-Japanese body. Listed it in `references/index.md`.

**`triage-dependencies` skill.** Added
`.claude/skills/triage-dependencies/SKILL.md`, a read-only weekly look at the
latest `maintenance.yml` run and the open Dependabot pull requests. It sorts
what it finds into security, patch/minor, major, and coming-due items and
reports what each needs from a human; it never merges, comments, or changes a
branch. Listed it in `references/index.md`.

**`verify-ui` skill.** Added `.claude/skills/verify-ui/SKILL.md`, the visual
check that `npm run ui:check` does not give: build the app, capture the
screen a change affects at phone and desktop widths, in English and Japanese,
in the light, dark, and hybrid looks, open every image, and report what it
shows. The images stay outside the repository. It also records how to launch
the app (a built single file opened over `file://`). Listed it in
`references/index.md`.

## 2026-11-15

**Recalculation follows the change; million-row demo and browser benchmark.**
Added `operations/million-row-demo.md` (the deterministic sales-analysis
workbook, its generator, the real-operation browser benchmark and the
before/after numbers) and linked it from `operations/index.md`. Rewrote
"Workbook-wide recalculation" in `architecture/invariants.md`: a cell change
now drops only the results that can read that cell, with the cases that
still recompute everything listed there. `architecture/dependency-rules.md`,
`architecture/system-overview.md`, `architecture/module-boundaries.md` and
`operations/performance-principles.md` name the new modules and
`scripts/bench/`.

**Filter header rows count apart; million-row results.** A filter's header row
no longer counts against `MAX_FILTER_ROWS`, so a whole million-row sheet with a
header can be filtered (`src/core/workbook/filter.ts`, `src/app/commands/filter.ts`).
This changes which `.rsf` files the reader accepts, so it is a separate commit for
review. `operations/million-row-demo.md` now has a same-batch comparison with
v0.9.40, and every step passes at one million rows in all three runs.

**Filter bound keeps the JSON document version at 1.** Earlier releases drop a
filter over a whole million-row sheet with a header row and warn the user; they
do not refuse the file. Raising `version` would make them refuse the whole
workbook instead, so `formats/rsf/compatibility.md` records the rule and the
version stays 1.

## 2026-12-07

**`ui/task-measurements.md` added.** The UI overhaul measures its phases by
twelve representative tasks; the new concept describes the tasks, the
counting rules, the keystroke-level model behind the time estimate, and the
values measured before the overhaul, with a `stale_after` date since they are
dated numbers. Linked from `ui/index.md`.

## 2026-12-10

**How-to guides in `ui/ui-writing-and-wording.md`.** The list of where copy
is edited now names the landing site's how-to guides: one template per guide
and language under `site/guides/`, their sample files in
`site/guides/catalog.js`, and the test that keeps both in line with the app.

## 2026-12-14

**`decisions/ai-assistant-frozen.md` added; the AI assistant removed.** The
hosted build's in-browser AI assistant was removed after the shipped models
and LFM2.5-230M all failed a ten-question evaluation. The new decision
records the evaluation, what was removed, and what to check before a
revival, and is linked from `decisions/index.md`.
`operations/security-threat-model.md` replaces its AI assistant exception
with a short note that the grants are gone.

**Wording review in `ui/ui-writing-and-wording.md`.** A new §3.1 says where
each kind of text goes (always shown with the point first, folded behind
"More details", or once in Help > Terms and How It Works or Formula and
Function Help) and gives per-type targets for labels, notes, notifications,
errors and help. §4 adds 版 (a recorded file state) against バージョン (the
app's version), ブラウザ and 読み取れない文字. §6 names the `yomiyasu` skill
as an optional check of Japanese wording, and §7, now a record of every
review, adds the 2026-12-14 one with its before-and-after counts.

## 2026-12-15

**Formatting rules in `ui/ui-writing-and-wording.md`.** A new §3.2 says how
explanatory text is formatted so it can be scanned: the `**…**` and
`` `…` `` marks a catalog value may carry, key combinations and menu
locations drawn as key caps and a chip without any mark, the four callout
kinds (impact, warning, background, undo tip) and when to use each, and the
icons on notifications, help topics, Getting Started steps and the "what
changes when saved" list. What is read never changes (`t()` drops the
marks). §7 records the 2026-12-15 review that applied them, and the
design system records the components as D-61.

**Yielding in `operations/performance-principles.md`.** The time-slicer
now yields with `scheduler.yield()` where the browser has it, falling back
to `setTimeout(0)`; the principle records why (the 4 ms clamp on nested
timers) and the 2026-12-15 measurement.

## 2026-12-22

**The new look, motion and saving in `ui/`.** `theming-and-visual-system.md`
gains two sections: the "paper" look behind a setting (which tokens a
component uses so it fits both looks, where the shapes that differ live, and
when each goes), and motion (what may move, for how long, and what never
does). Its corner radii, the place of toasts, and the design system's version
(2.10.0) are brought up to date, and so are the toasts in
`mobile-and-touch.md` and `ui-writing-and-wording.md`, the settings list and
the save note in `view-formatting-and-panels.md`, the grouped results in
`menus-and-action-search.md`, and the home screen in
`tabs-and-worksheet-strip.md`. The design system records the decisions as
D-62 to D-68.

**The paper look by default, two swatch palettes and touch focus in `ui/`.**
`theming-and-visual-system.md` describes the look as the default, the three
ways to show a state and the grouped fonts, and no longer describes density.
`mobile-and-touch.md` and `accessibility.md` replace the `readOnly` focus
technique with focusing what opened, and `view-formatting-and-panels.md`
covers the color picker's two palettes, the Details table and the fixed
height of Settings. The design system (3.0.0) records the decisions as D-69
to D-77.

**XLSX with formulas, looks and objects in `domains/`.**
`import-export-and-conversion.md` describes what an `.xlsx` file keeps in each
direction, the check of formulas against the results stored in the file, and
the lists of what a conversion leaves out; it no longer calls the format
"values only". `operations/security-threat-model.md` names the controls for
the parts now read, `operations/performance-principles.md` has the
measurement, and `ui/column-resize-and-autofit.md` says that a file's own
column widths are kept.

**`operations/security-assessment.md` added.** How the project looks for its
own vulnerabilities: a static scan (`npm run security:scan`), attacks on the
built application in a browser (`npm run security:dynamic`), an AI code review
driven by a ledger of review units (`docs/security-review.json` and the
`security-audit` skill), and a passive check of the live sites
(`npm run security:live`); with the severity scale and the rule that an open
finding is reported privately. `security-supply-chain.md` points to it and
describes the weekly scan job.

**The cells of `.xlsx` files in Rust.** `operations/performance-principles.md` has a
section on what moved to the Rust core, why, and the measurements before and
after; the entry that called XLSX parsing a candidate not adopted is gone.
`architecture/system-overview.md` and `domains/import-export-and-conversion.md`
name the new modules and the TypeScript ones used without WebAssembly.

**Limits against slow input, and response headers in `operations/`.**
`security-threat-model.md` gains three sections: how a regular expression
that a user or a file supplies is kept from freezing the window
(`src/core/pattern/`), the limits that keep reading time in proportion to the
file, and the response headers of the hosted sites
(`scripts/lib/site-headers.mjs`); its table adds the exported `.xlsx` files
and the opened text files. `security-supply-chain.md` describes the release
workflow's three jobs, and `domains/import-export-and-conversion.md` says
which formulas an export writes as values.

**Saving into an `.xlsx` file.** `domains/import-export-and-conversion.md` has a
section on how a save changes the opened file in place, what it does not write,
and which files open as a new `.rsf` instead; XLSX import no longer follows the
"import to a new tab" pattern. `architecture/system-overview.md` names the link a
tab keeps to its file, and `operations/security-threat-model.md` covers files that
are saved into.

## 2026-12-23

**One set of parts and one look in `ui/`.** `theming-and-visual-system.md`
no longer describes two looks: it says where a part's look is defined, the
four kinds of button, the shared states, the one tooltip and the gate
(`npm run check:design`). `architecture/module-boundaries.md` describes the
split between the design system's parts and the screens that place them, now
that Tailwind is gone, and `decisions/no-ui-framework.md` follows it.
`accessibility.md` says how the parts reach touch sizes by their tokens, and
`editing-and-ime.md`, `view-formatting-and-panels.md` and
`ui-writing-and-wording.md` drop the previous look and the files that moved.
The design system (4.0.0) records the decisions as D-78 to D-84.

**Rows, columns and sheets saved into an `.xlsx` file.** In
`domains/import-export-and-conversion.md`, the section on saving into the opened
file says how a change of places is written before the cells are, what follows a
formula's rules and what stays with its cells, and what still stands in the way.

**Merged cells.** `ui/merged-cells.md` is new: the rule that no value is hidden
or deleted without a word, and what follows from it for selecting, writing,
copying, moving, sorting, printing and saving. `formats/rsf/json-document.md` and
`compatibility.md` describe the optional key `mergedCells`.

## 2026-12-24

**Hidden rows, columns and sheets.** `ui/hidden-rows-columns-and-sheets.md` is
new: hiding only takes something out of sight, the app always says that it is
hidden, and it is something else than what a filter leaves out.
`formats/rsf/json-document.md` and `compatibility.md` describe the optional keys
`hiddenRows`, `hiddenColumns` and `hidden`.

**Links in cells.** `ui/links-in-cells.md` is new: which links are opened and
which are only shown, why the bar is at a corner of the cell, and what follows a
link and what it follows. `operations/security-threat-model.md` has them as a way
in, and `formats/rsf/json-document.md` and `compatibility.md` describe the
optional key `links`.

**Tables.** `ui/tables.md` is new: a table is a look over its cells and never
writes to them, so whatever shows a cell asks for its shown look and whatever
changes one asks for its own. `formats/rsf/json-document.md` and
`compatibility.md` describe the optional key `tables`.

**Making and changing tables.** `ui/tables.md` says how Insert > Table… finds the
cells of a new table and what its looks are made of, and what a changed table of
an `.xlsx` file means for the formulas that name it.

**Subtotals.** `domains/formula-functions-and-errors.md` has a section on
`SUBTOTAL`, the one function whose result changes when rows are hidden or shown:
who says which rows those are, and when that is worked out.
