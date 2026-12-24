# Refrain Sheet

A local-first, format-preserving CSV and spreadsheet editor.

**[Open the app / アプリを開く](https://app.refrain-sheet.com/)** (no install or sign-in) ·
**[Releases](https://github.com/0x0da160/refrain-sheet/releases/)** (offline version) ·
How to open the offline version: [English](https://refrain-sheet.com/en/#offline) /
[日本語](https://refrain-sheet.com/#offline)

<a href="https://app.refrain-sheet.com/"><img alt="Refrain Sheet in a browser: a Shift_JIS CSV opens protected, Start Editing is pressed, one cell in the remarks column is typed, and only that cell is highlighted." src="docs/readme/refrain-sheet-demo.gif" width="760"></a>

Refrain Sheet is a local-first, offline CSV and spreadsheet editor that runs
directly from a local HTML file. It preserves CSV files as faithfully as
possible while supporting lightweight spreadsheet editing through RSF.
Open `index.html` directly in a browser; no installation, server, account,
or network connection is required.

“Refrain” means refraining from touching your original CSV unnecessarily.
Edit field values while preserving everything else as faithfully as possible:
delimiters, quoting, surrounding whitespace, line endings, encodings, byte
order marks, undecodable bytes, and malformed regions. Spreadsheet-only
features (formulas, structural edits, per-document metadata) are provided
through **RSF (Refrain Sheet Format)**. The exact byte-preservation
guarantee and its documented exceptions are in
[`knowledge/domains/csv-preservation-guarantee.md`](knowledge/domains/csv-preservation-guarantee.md).

ローカルで動く、書式保持CSV・スプレッドシートエディタです。
CSVのフィールド値だけを編集し、区切り文字、引用符、空白、改行コード、文字コード、
BOM、不正なCSV領域などを可能な限り保持します。

[`CHANGELOG.md`](CHANGELOG.md) tracks notable user-visible changes by version.
**Help > About** shows the version you are running.

## Detailed knowledge

This README is an entry point, not a reference manual. Durable, detailed
knowledge — architecture, security, performance, the RSF file format,
core spreadsheet/CSV domain behavior, and UI/interaction behavior — lives
in the [`knowledge/`](knowledge/index.md)
[OKF v0.2](https://github.com/GoogleCloudPlatform/open-knowledge-format/blob/main/SPEC.md)
bundle:

- [Architecture](knowledge/architecture/index.md) — layers, dependency
  direction, the formula engine's structure, and cross-cutting invariants.
- [Operations](knowledge/operations/index.md) — the security threat model,
  supply-chain controls, and performance principles/measurements.
- [Formats](knowledge/formats/index.md) — the full `.rsf` file
  specification (Zstandard-compressed JSON).
- [Domains](knowledge/domains/index.md) — core spreadsheet/CSV-editor
  behavior: the preservation guarantee, workbook/worksheet lifecycle,
  formulas and references, functions and errors, dynamic arrays, undo/
  redo, import/export/conversion, and version history.
- [UI](knowledge/ui/index.md) — interaction and presentation behavior:
  editing and IME safety, selection/navigation, copy/paste/fill, find and
  replace, column resize/auto-fit, view formatting and dockable panels,
  tabs, mobile/touch, accessibility, and theming.

## Features

- **Byte-identical CSV preservation.** An unedited save writes the loaded
  bytes verbatim; edits reserialize only the changed field ranges, and
  deleting whole rows removes only those rows' bytes.
  Supports UTF-8, UTF-16, Shift_JIS/CP932, and EUC-JP.
- **Spreadsheet mode via RSF.** Formulas (210 functions, cross-sheet
  references, dynamic arrays), multiple worksheets (including Markdown/
  JSON/YAML/plain-text worksheets), filtering, sorting, data validation,
  conditional formatting, cell formatting, a local read-only SQL query
  view, and in-file version history with restore/preview.
- **JSON Lines as a table.** A `.jsonl` or `.ndjson` file opens with one row
  for each line, and a save rewrites only the values you edited.
- **XLSX files edited in place.** A save writes what you changed (values,
  formulas, formatting, merged cells, links, tables, column widths, comments,
  filters, validation and formatting rules, pictures, shapes, charts, and
  rows, columns, and sheets inserted, deleted, moved, renamed, hidden, or
  shown) into the `.xlsx` file and keeps the rest of it, including what the
  app does not show (pivot tables, macros). Changes the file cannot hold are
  listed before saving and can be kept in a new `.rsf` file.
- **Import and export.** CSV, TSV, JSON, JSON Lines, and XLSX import and
  export. XLSX files keep formulas, formatting, comments, pictures, and
  charts in both directions, and a list says what could not be kept; the
  other exports hold values only. Markdown, JSON, YAML, and text files also
  open directly in their editors and save back to the same file.
- **Keyboard, mobile/touch, and accessibility support.** IME-safe editing
  from the first keystroke, full keyboard operability, ARIA labeling
  throughout, and a touch-adapted mobile layout.
- **Light / Dark / Hybrid themes.** System default, Light, Dark, or
  Hybrid (the UI follows the system color-scheme preference while the
  spreadsheet grid stays light) — **Hybrid is the default for new
  installs**.
- **Offline and secure by design.** No runtime network access, no
  `eval`/dynamic code, a sandboxed formula engine, and an embedded
  WebAssembly core that is never fetched.

### CSV injection warning

Values beginning with `=`, `+`, `-`, or `@` may be interpreted as
**formulas** by spreadsheet software (Excel, LibreOffice, Google Sheets)
when the saved CSV is opened there. In keeping with the Refrain
principle, this application never silently modifies, escapes, or
prefixes your values as a mitigation — be careful when opening CSV files
from untrusted sources in spreadsheet software.

## Running via `file://`

The build output is completely static and self-contained:

1. Download a [release](https://github.com/0x0da160/refrain-sheet/releases/) ZIP and
   extract it (or [build it yourself](CONTRIBUTING.md)).
2. Open its `index.html` directly in a browser — double-click it or press
   Ctrl+O in the browser.

There is no dev server requirement, no backend, no browser extension, no
CDN, and no network access of any kind. The bundle is a classic (non-module)
script specifically so it works under `file://` in Chromium, and a
restrictive Content Security Policy (`connect-src 'none'`, no `http:`/`https:`
source anywhere) blocks all outgoing connections.

### Browser support

| Capability                              | Chrome / Edge (Chromium)   | Firefox           | Safari            |
| --------------------------------------- | -------------------------- | ----------------- | ----------------- |
| Run from `file://`                      | ✔                          | ✔                 | ✔                 |
| Overwrite save (File System Access API) | ✔ (with permission prompt) | ✘ → download save | ✘ → download save |
| Writable handle from drag & drop        | ✔                          | ✘                 | ✘                 |

## Security policy

All input — CSV content, filenames, search terms, regular expressions,
`localStorage` data — is treated as untrusted; cell content is never
interpreted as HTML or executable code (no `innerHTML`/`eval`/
`new Function`); `.rsf` files hold inert data only, validated and bounded
on load; the Rust/WebAssembly core is embedded and never fetched from a
network; and the application makes no network connections at runtime
(this covers the CSV editor itself — the separate marketing landing page
may load consent-gated analytics). The full threat model, dependency
policy, lockfile policy, CI permission model, and release security
controls are documented in
[knowledge/operations/index.md](knowledge/operations/index.md).

Found a vulnerability? Report it privately, as [SECURITY.md](SECURITY.md)
describes, not in a public issue.

## Limitations

- Plain CSV editing preserves bytes and offers no formulas or structural
  changes; those require an explicit conversion to a `.rsf` **spreadsheet
  document** (see [Features](#features)).
- The whole file is kept in memory, with a configurable safety limit
  (**512 MiB** by default, adjustable from 16 MiB to 2 GiB in Settings);
  larger files are refused with an explanation.
- UTF-32 and ISO-2022-JP are not supported.
- Full byte preservation applies to normal saves; explicit encoding/
  line-ending/BOM conversions and edited fields are transformed as
  documented in
  [knowledge/domains/csv-preservation-guarantee.md](knowledge/domains/csv-preservation-guarantee.md).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setting up, the project layout, the
checks, and pull requests. Bug reports and ideas are welcome as
[issues](https://github.com/0x0da160/refrain-sheet/issues), in English or Japanese.

## Code statistics

Measured with [`cloc`](https://github.com/AlDanial/cloc) over the whole
repository, excluding `node_modules`, `dist`, `build`, `coverage`, and
`vendor` (only files git tracks are counted). The table between the two
markers below is regenerated by
[`scripts/release/code-stats.mjs`](./scripts/release/code-stats.mjs) as part of every release
commit, and can be refreshed by hand with
`node scripts/release/code-stats.mjs`. Nothing outside the markers is ever
machine-written.

<!-- code-stats:start -->

<!-- Generated by scripts/release/code-stats.mjs — do not edit by hand. -->

| Language     |     Files |      Blank |    Comment |        Code |
| ------------ | --------: | ---------: | ---------: | ----------: |
| TypeScript   |     1,168 |     18,235 |     34,122 |     204,877 |
| Markdown     |       355 |     13,177 |        465 |      51,908 |
| Python       |         5 |      2,978 |      4,484 |      22,501 |
| JSON         |        26 |          0 |          0 |      19,010 |
| JavaScript   |        59 |        790 |      2,520 |      11,745 |
| CSS          |        68 |      1,416 |      1,751 |      11,065 |
| HTML         |        36 |        177 |        198 |       5,657 |
| Rust         |        14 |        459 |        614 |       4,357 |
| YAML         |        15 |        212 |        490 |       1,381 |
| Text         |         9 |          7 |          0 |         316 |
| SVG          |        11 |          0 |         52 |          98 |
| Bourne Shell |         1 |         11 |         19 |          47 |
| Dockerfile   |         1 |          8 |         26 |          40 |
| TOML         |         2 |          4 |         34 |          25 |
| INI          |         1 |          3 |          0 |          13 |
| **Total**    | **1,771** | **37,477** | **44,775** | **333,040** |

<!-- code-stats:end -->

## License

MIT License, Copyright (c) 2026 0x0da160 — see [LICENSE](LICENSE).
Bundled third-party software is documented in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
