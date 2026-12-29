# Contributing to Refrain Sheet

日本語の Issue と pull request も歓迎します。日本語だけで書いて構いません。

Issues and pull requests are welcome in English or Japanese; no translation is
needed. Report a vulnerability privately, as [SECURITY.md](SECURITY.md)
describes.

## Setting up

You need Node.js 22.22.2+, 24.15.0+ or 26+ (`engines` in `package.json`; CI and
Docker use 24) with npm, or Docker alone.

```sh
npm ci --ignore-scripts   # exact locked dependencies, no lifecycle scripts
npm run dev               # Vite dev server
```

Changes to `wasm/` also need the pinned Rust toolchain:
`scripts/build/install-wasm-tools.sh <directory on your PATH>` installs it
(x86_64 Linux, with rustup present), and the Docker image has it.

### Docker

`Dockerfile` and `compose.yaml` hold the same toolchain CI uses. Dependencies
live in a named volume, never in the host tree.

```sh
docker compose run --rm app npm ci --ignore-scripts
docker compose run --rm app npm run check
docker compose run --rm app npm run build   # writes dist/ to the host
docker compose up dev                       # dev server on http://localhost:5173
```

## Checks

CI runs these on every pull request; run them before you open one.

```sh
npm run check        # format, lint and every other static check, side by side
npm run test         # unit, property-based and jsdom UI tests (Vitest)
npm run build        # type-check and production build into dist/
npm run check:dist   # dist/ is self-contained: embedded WASM, no network
npm run ui:check     # opens dist/ in headless Chromium and fails on any error
npm run test:rust    # only when wasm/ changed
```

`npm run format` fixes the formatting. `npm run ui:check` needs a Chromium that
`--ignore-scripts` does not download: run
`npx --no-install playwright install --with-deps chromium` once (the Docker image
has it). Every other command, with what it is for, is in the table in
[CLAUDE.md](CLAUDE.md).

## Project layout

The code is organized in strict layers — core/domain (`src/core/`, fully
DOM-independent), application (`src/app/`), UI (`src/ui/`), and
infrastructure (the WASM bridge, generated bindings, and build scripts) —
with dependencies flowing inward only, and every user command dispatching
through a single typed command layer. The full engineering map (layer
diagram, command/data flow, the WASM boundary, and the invariants every
change must preserve) is documented in
[knowledge/architecture/index.md](knowledge/architecture/index.md).

```text
src/
  core/       csv/ (the lossless CSV document), workbook/ (the workbook and
              worksheets), rsf/ (the .rsf file codec), formula/, interchange/
              (XLSX, JSON), markdown/, pivot/, sql/, source/ — DOM-independent
  app/        state/ (tabs & app state), commands/ (the typed command layer),
              ports/ (what it needs from the UI), prefs/, file access, i18n
  ui/         shell/ (puts the screen together), grid/, menu-bar/, dialogs/,
              components/ (the shared parts), one folder or file per surface
  styles/     hand-written CSS, one file per UI module, loaded in order by
              styles/index.css
  locales/    en.json, ja.json (identical key sets)
  generated/  generated: embedded WASM (Base64; packed by the build) + wasm-bindgen glue
wasm/         Rust crate compiled to WebAssembly (CSV core, compression,
              stats/search primitives); toolchain pinned by rust-toolchain.toml
tests/        core/, app/, ui/ (each test stands where the module it tests
              stands in src/), tooling/ (scripts, workflows, repository rules),
              site/, support/ (shared helpers); fixtures/rsf/ is the frozen
              .rsf compatibility corpus. Which files share a process, and the
              jsdom files that cannot: scripts/lib/test-projects.mjs
bench/        reproducible performance benchmarks (npm run bench)
scripts/      build/, check/, release/, security/, ui-check/, bench/ and shared
              lib/ (npm run …)
site/         the separate static marketing site, plain JS (npm run build:landing)
knowledge/    the OKF knowledge bundle (architecture, operations, formats,
              domains, ui, references, decisions)
docs/         machine-checked ledgers (EOL register, security reviews and
              accepted scan findings), older changelogs, and the backlog
design-system/  Refrain Sheet Design System; the single
              source of brand artwork and design tokens for the app and the
              landing site
```

Menu actions, keyboard shortcuts, context menus, and drag & drop all pass
through the single command layer in `src/app/commands/index.ts`.

## Pull requests

- One focused change per pull request. The description follows the
  [template](.github/pull_request_template.md).
- A pull request that changes `src/` or `wasm/src/` adds an entry under
  `Unreleased` in [`CHANGELOG.md`](CHANGELOG.md) saying what a user would
  notice, in English with a `- ja:` line in Japanese under it: the app shows
  both under Help > Release Notes. When nobody would notice (a refactor, a
  test), put `Changelog: not-needed` in the description instead.
- Text the app shows is in both `src/locales/en.json` and `src/locales/ja.json`,
  with the same keys.
- A person reviews and merges; nothing merges by itself.

The coding rules, for people and agents alike, are in [CLAUDE.md](CLAUDE.md) and
the `CLAUDE.md` beside the code they govern.

## Versioning and the changelog

The application version follows **Semantic Versioning** and is defined in
exactly one place, `package.json`; `src/core/app-identity.ts` imports it, so no
app-visible string hard-codes a number. `npm run check:versions` fails if
`package.json` and `package-lock.json` drift apart, and CI runs it on every
push. The internal Rust/WASM core crate (`wasm/Cargo.toml`) has its own
independent version and is intentionally not tied to the app version.

A release retitles the `Unreleased` section of [`CHANGELOG.md`](CHANGELOG.md) to
the new version and date. The file holds only the current minor series; the
release commit that starts a new one archives the older series, unchanged, in
[`docs/changelog/`](docs/changelog/) (`npm run changelog:archive` does the same
by hand).

The hosted app is deployed with every merge, ahead of the version number. While
`Unreleased` has entries, it shows a `+` behind its version and lists them first
in the release notes.

Releases are made by the maintainer:
[knowledge/operations/releasing.md](knowledge/operations/releasing.md).
