---
type: architecture-concept
title: Module boundaries
description: The inward-only dependency rule between UI, app, core, and infrastructure, what each layer may and may not do, and how the rule is enforced.
sources:
  - resource: ../../src/core/rsf/document.ts
  - resource: ../../src/core/app-identity.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T11:00:47Z
---

# Module boundaries

See [system-overview.md](system-overview.md) for the four-layer diagram.
The rules that diagram implies:

- **Core modules never import DOM or UI code.** Everything in `src/core/`
  runs unchanged in Node, which is what makes the unit/property tests and
  benchmarks deterministic and fast.
- **The UI never owns business logic.** UI surfaces render state and forward
  user intent to the command layer; every mutation goes through `AppState`
  so all surfaces observe the same state through its typed
  `subscribe`/`emit` events (`tabs` / `active` / `doc` / `selection` /
  `view` / `sheets`). `tabs` is about open _documents_; `sheets` is about the
  _worksheets inside_ the active workbook — two separate surfaces.
- One deliberate exception is measurement: column auto-fit needs real
  rendered text metrics, so `Commands` exposes a narrow `gridActions` port
  that the grid implements. The command still owns the flow; the grid only
  supplies DOM-dependent measurement.
- **Styling is the design system's parts plus where they stand.** What a
  part looks like is written once, in the Refrain Sheet Design System
  (`design-system/`): the generated tokens
  (`foundations/css/foundations.css`, `app/css/app-tokens.css` and
  `app/css/app-surfaces.css`, the single source of every colour, spacing,
  radius, shadow, time and layer value) and one hand-written file per kind of
  part under `app/css/components/`. `src/styles/` holds one file per screen
  and says only where a part stands and how much room it has, besides the
  look of the grid and of documents. `src/styles/index.css` loads all of it
  in order. The parts are in the cascade layer `components` and the screens
  in none, so a screen can place a part without a fight over specificity; it
  does not restyle one, which `npm run check:design` checks. The elements of
  a part come from `src/ui/components/` (a button from `button.ts`, never
  from `el('button')`: lint-enforced). There is no utility-class library and
  no component framework.

## Enforcement

The inward-only rule has no exceptions and is enforced mechanically:
`eslint.config.js` forbids `src/core/` from importing `src/app/` or
`src/ui/` (and from using DOM globals), and `src/app/` from importing
`src/ui/`; `tests/tooling/architecture.test.ts` fails on any runtime import cycle
in `src/`. The application identity that `.rsf` metadata records
(`APP_NAME`, `APP_VERSION`) lives in `src/core/app-identity.ts` for this
reason — it was previously imported by `src/core/rsf/document.ts` from
`src/app/version.ts`, the tree's only `core/` → `app/` import.

## Layout and naming

The directory structure itself is part of the contract, enforced by
`npm run check:layout` (`scripts/check/layout.mjs`):

- A module is a file **or** a directory, never both. When a module grows
  helpers, it becomes `x/index.ts` plus siblings (`src/app/commands/`,
  `src/app/state/`, `src/ui/grid/`, `src/ui/dialogs/`), so a directory's
  entry point is always its `index.ts`.
- A folder says the area, so a file name does not repeat it: `csv/check.ts`,
  not `csv-check.ts`. Five files of one folder that begin with the same word
  are an area of their own and fail the check until they get a folder.
- The interfaces the command layer needs from outside are in
  `src/app/ports/`, and keep `-port` in their names: a file there names what is
  on the other side.
- Stylesheets are named after the UI module they style
  (`src/ui/tab-bar.ts` → `src/styles/tab-bar.css`) and are all loaded, in
  order, by `src/styles/index.css`.
- Tests mirror `src/`: the test of `src/core/csv/check.ts` is
  `tests/core/csv/check.test.ts`, and a test of several modules stands in the
  folder they share. Beside `tests/core/`, `tests/app/` and `tests/ui/` there
  are `tests/tooling/` (scripts, workflows, repository rules), `tests/site/`
  (the landing site), `tests/support/` (shared helpers) and `tests/fixtures/`.
- Scripts are grouped by role:
  `scripts/build/`, `scripts/check/`, `scripts/release/`, `scripts/lib/`,
  `scripts/ui-check/`, `scripts/bench/`.
- File names are kebab-case; generated output lives in `src/generated/`.
