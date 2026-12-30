# Refrain Sheet

A local-first, format-preserving CSV and spreadsheet editor.

**[Open the app / アプリを開く](https://app.refrain-sheet.com/)** (no install or sign-in) ·
**[Releases](https://github.com/0x0da160/refrain-sheet/releases/)** (offline version) ·
How to open the offline version: [English](https://refrain-sheet.com/en/#offline) /
[日本語](https://refrain-sheet.com/#offline)

<a href="https://app.refrain-sheet.com/"><img alt="Refrain Sheet in a browser: a Shift_JIS CSV opens protected, Start Editing is pressed, one cell in the remarks column is typed, and only that cell is highlighted." src="docs/readme/refrain-sheet-demo.gif" width="760"></a>

Refrain Sheet is a local-first, offline CSV and spreadsheet editor that runs
directly from a local HTML file. It preserves CSV files as faithfully as
possible, edits XLSX files in place, and supports spreadsheet editing
through RSF.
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

Refrain Sheetは、CSVやスプレッドシートをブラウザ上で編集できるアプリです。ファイルはお使いの端末で処理します。
CSVでは、編集したセルの値だけを書き換えます。区切り文字、引用符、空白、改行コード、文字コード、
BOMのほか、CSVの形式に合わない部分も可能な限り元のまま残します。
XLSXファイルも、変更したところだけを書き換えて同じファイルに保存できます。
数式（508種類の関数）、ピボットテーブル、グラフ、条件付き書式、印刷にも対応し、
Markdown、JSON、JSON Lines、YAML、テキストのファイルもそのまま開いて編集できます。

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
  deleting whole rows removes only those rows' bytes. The edited cells can be
  listed, with the value before and after, before you save.
  Supports UTF-8, UTF-16, Shift_JIS/CP932, and EUC-JP.
- **CSV clean-up.** Clean Up Values (spaces, character widths, leading
  zeros, and more), Remove Duplicate Rows, and Check Characters work on a CSV
  file as it is. The clean-up steps you took can be saved and run on the next
  file.
- **XLSX files edited in place.** A save writes what you changed into the
  `.xlsx` file and keeps the rest of it, including what the app does not show
  (pivot tables, macros). That covers values, formulas, formatting, merged
  cells, links, tables, comments, filters, validation and conditional
  formatting rules, pictures, shapes, charts, sparklines, page settings, and
  rows, columns, and sheets inserted, deleted, moved, renamed, hidden, or
  shown. Changes the file cannot hold are listed before saving and can be
  kept in a new `.rsf` file.
- **Spreadsheet mode via RSF.** Formulas (508 functions, `LET` and `LAMBDA`,
  cross-sheet references, defined names, dynamic arrays), multiple worksheets (including
  Markdown/JSON/YAML/plain-text worksheets), cell formatting, merged cells,
  tables, links, comments, and in-file version history with restore/preview.
- **Rules for cells.** Data validation (lists, also from cells, limits, and
  formulas of your own) and conditional formatting (data bars, icon sets,
  color scales, dates, top and bottom values, and formulas).
- **Totals and charts.** Sorting, filtering, pivot tables, and a local
  read-only SQL query view; charts (bar, line, area, pie, scatter, radar,
  bubble, and more), sparklines, shapes, text boxes, and pictures.
- **Printing.** Paper size, margins, scale, repeated heading rows, page
  breaks, and a header and footer with page numbers, with a preview.
- **JSON Lines and JSON as tables.** A `.jsonl` or `.ndjson` file opens with
  one row for each line, and a JSON file that lists objects can be edited as
  a table too. A save rewrites only the values you edited.
- **Markdown, JSON, YAML, text, code, and log files.** They open directly in
  their editors and save back to the same file. Markdown can be edited as it looks,
  with find and replace in that view, display themes, and a line spacing and
  text width of your own, and its tables can be copied into a spreadsheet;
  JSON and YAML have colored keys and values, marked syntax errors, and a
  tree view; SQL, Python, PowerShell, VBA, INI, log, and other code files have
  line numbers and their language's colors.
- **Import and export.** CSV, TSV, JSON, JSON Lines, and XLSX import and
  export. XLSX files keep formulas, formatting, comments, pictures, and
  charts in both directions, and a list says what could not be kept; the
  other exports hold values only.
- **Samples to try things on.** The home screen and **Help > Open a Sample**
  open the papers of a made-up café: a spreadsheet, and a CSV, TSV, JSONL,
  Markdown, JSON, YAML, and text file.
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

- A plain CSV file holds values only: you can edit them and delete rows, but
  formulas, formatting, and other structural changes need an `.xlsx` file or
  an explicit conversion to a `.rsf` **spreadsheet document** (see
  [Features](#features)).
- `.xls` files cannot be opened.
- A password can be typed to open an `.xlsx` file and is kept when it is
  saved, but not set, changed or removed. Files whose key is with a server
  (rights management) cannot be opened.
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
| TypeScript   |     1,616 |     24,483 |     41,714 |     277,987 |
| JSON         |        26 |          0 |          0 |      21,556 |
| Markdown     |        99 |      3,134 |         17 |      18,186 |
| JavaScript   |        74 |        923 |      3,469 |      13,271 |
| CSS          |        73 |      1,801 |      1,974 |      12,803 |
| HTML         |        37 |        177 |        207 |       5,782 |
| Rust         |        15 |        485 |        653 |       4,583 |
| YAML         |        14 |        165 |        282 |       1,042 |
| SVG          |        11 |          0 |         52 |          98 |
| Dockerfile   |         1 |          8 |         23 |          28 |
| Bourne Shell |         1 |          7 |         15 |          25 |
| TOML         |         2 |          4 |         35 |          25 |
| INI          |         1 |          3 |          0 |          13 |
| **Total**    | **1,970** | **31,190** | **48,441** | **355,399** |

<!-- code-stats:end -->

## License

MIT License, Copyright (c) 2026 0x0da160 — see [LICENSE](LICENSE).
Bundled third-party software is documented in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
