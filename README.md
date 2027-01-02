# Refrain Sheet

A CSV and spreadsheet editor that changes only what you edit.

**[Open the app / アプリを開く](https://app.refrain-sheet.com/)** (no install or sign-in) ·
**[Releases](https://github.com/0x0da160/refrain-sheet/releases/)** (offline version) ·
How to open the offline version: [English](https://refrain-sheet.com/en/#offline) /
[日本語](https://refrain-sheet.com/#offline)

<a href="https://app.refrain-sheet.com/"><img alt="Refrain Sheet in a browser: a Shift_JIS CSV opens protected, Start Editing is pressed, one cell in the remarks column is typed, and only that cell is highlighted." src="docs/readme/refrain-sheet-demo.gif" width="760"></a>

Refrain Sheet opens a CSV file as it is written and saves it the same way.
Leading zeros, long numbers, delimiters, quotes, line endings, and the
character encoding stay as they were. A save without edits writes the same
bytes, and a save after an edit rewrites only the values you changed.
“Refrain” means refraining from touching the rest of your file.

It also edits XLSX files in place, has formulas, pivot tables, and charts, and
opens Markdown, JSON, YAML, text, and code files. Everything runs in the
browser: files are read, edited, and saved on your own device.

### 日本語

Refrain Sheetは、CSVを開いたときのまま編集・保存できる表計算ソフトです。先頭の0、長い番号、区切り文字、
引用符、改行コード、文字コードは変わりません。何も変えずに保存すれば元のファイルとバイト単位で同じになり、
編集したときも、書き換えるのは直した値だけです。

- **CSV**: UTF-8、UTF-16、Shift_JIS / CP932、EUC-JPに対応。値の整形や重複する行の削除も、CSVのまま行えます。
- **XLSX**: 値、数式、書式、グラフなどを編集し、同じファイルに保存できます。書き換えるのは、変更したところと、
  それを使う数式の結果だけです。
- **計算と集計**: 508の関数、ピボットテーブル、SQL、グラフ、条件付き書式、印刷に対応しています。CSVで数式や書式を
  使うときは、RSFスプレッドシートに変換します。
- **テキスト**: Markdown、JSON、YAML、テキスト、プログラムのファイルも、そのまま開いて編集できます。

ファイルは、お使いの端末のブラウザの中で処理します。使い方と対応の範囲は、
[紹介ページ](https://refrain-sheet.com/)と[使い方ガイド](https://refrain-sheet.com/guides/)にまとめています。

## Two ways to use it

|                 | Web app                                                                               | Offline version                                                                                 |
| --------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| How to start    | Open [app.refrain-sheet.com](https://app.refrain-sheet.com/)                          | Extract a [release](https://github.com/0x0da160/refrain-sheet/releases/) ZIP, open `index.html` |
| Without network | Works after the first visit                                                           | Always; it makes no network connections                                                         |
| Google Drive    | Optional. Google is contacted only when you use it, and only for the files you choose | Not included                                                                                    |
| Updates         | Delivered by the site                                                                 | Download a newer release                                                                        |

Neither needs an account. [`CHANGELOG.md`](CHANGELOG.md) tracks notable
user-visible changes by version; the app shows them under **Help > Release
Notes**, and **Help > About Refrain Sheet** shows the version you are running.

## Features

### CSV

- **Byte-identical preservation.** An unedited save writes the loaded bytes
  verbatim. Edits rewrite only the values that changed. Deleting whole rows, and
  inserting or deleting columns, changes only the bytes of those rows and
  columns. Undecodable bytes and malformed regions are kept too. The exact
  guarantee and its documented exceptions are in
  [`knowledge/domains/csv-preservation-guarantee.md`](knowledge/domains/csv-preservation-guarantee.md).
- **Encodings.** UTF-8, UTF-16, Shift_JIS/CP932, and EUC-JP are detected, and a
  file can be reopened with the encoding or delimiter you choose. The encoding,
  BOM, and line endings change only when you ask for it.
- **A check before it leaves your hands.** Check File lists in one
  place what is worth a look: garbled characters, values that other software
  changes (such as 0123), duplicate rows, and uneven columns. Each entry leads to
  its place, and nothing in the file changes. It works on XLSX and RSF files too,
  where it also finds formula errors and hidden rows, columns, and sheets.
- **A table that looks like one.** The header row is pinned and bold, with sorting
  and filtering on each name. The Column List shows the kind, the blank cells, and
  the range of every column.
- **Clean-up.** Clean Up Values (spaces, character widths, leading zeros, and
  more), Remove Duplicate Rows, and Check Characters work on a CSV file as it
  is. The steps you took can be saved and run on the next file.
- **Columns and files.** A column can be split at a separator, and columns can be
  added from another CSV file by a key. A file can be split into several, and
  files with the same columns joined, with the bytes of every row as they are.
  Files inside a ZIP or gz file open without unpacking it first.
- **Protected until you edit.** Existing files open protected, and the edited
  cells can be listed with the value before and after.

### Spreadsheets

- **XLSX files edited in place.** A save writes what you changed into the
  `.xlsx` file and keeps the rest of it, including what the app cannot edit
  (pivot tables, macros). That covers values, formulas, formatting, merged
  cells, links, tables, comments, filters, validation and conditional
  formatting rules, pictures, shapes, charts, sparklines, page settings, and
  rows, columns, and sheets inserted, deleted, moved, renamed, hidden, or
  shown. Changes the file cannot hold are listed before saving and can be
  kept in a new `.rsf` file.
- **RSF (Refrain Sheet Format).** The app's own spreadsheet file: formulas (508
  functions, `LET` and `LAMBDA`, cross-sheet references, defined names, dynamic
  arrays), several worksheets (including Markdown, JSON, YAML, and plain-text
  worksheets), optional password encryption, and a version history to preview
  and restore. A CSV is converted to RSF only when you ask for it.
- **Totals and charts.** Sorting, filtering, pivot tables, and a local
  read-only SQL query view; charts (bar, line, area, pie, scatter, radar,
  bubble, and more), sparklines, shapes, text boxes, and pictures.
- **Rules for cells.** Data validation (lists, also from cells, limits, and
  formulas of your own) and conditional formatting (data bars, icon sets,
  color scales, dates, top and bottom values, and formulas).
- **Comparing two files.** Drop two files to see them side by side, with rows
  matched by an ID or a name, or as one table, a list of changes, or text.
- **Printing.** Paper size, margins, scale, repeated heading rows, page
  breaks, and a header and footer with page numbers, with a preview.
- **Import and export.** CSV, TSV, JSON, JSON Lines, and XLSX. XLSX files keep
  formulas, formatting, comments, pictures, and charts in both directions, and
  a list says what could not be kept; the other exports hold values only.

### Text, data, and code files

- **Saved back to the same file.** Markdown, JSON, YAML, text, SQL, Python,
  PowerShell, VBA, INI, log, and other code files keep their encoding and line
  endings, and a save rewrites only the lines you edited. Code has line numbers
  and its language's colors.
- **Many lines at once.** Several cursors, rectangular selection, and commands
  that move, duplicate, sort, number, and indent lines or remove repeated ones.
- **Checks.** Invisible characters and mixed line endings can be shown, JSON and
  YAML syntax errors are marked on their lines, and **File > This File > Compare
  with Saved File** shows what you changed since the last save.
- **Markdown as it looks.** Edit, find, and replace in the formatted view, with
  display themes and a line spacing and text width of your own.
- **JSON as a table.** A `.jsonl` or `.ndjson` file opens with one row for each
  line, and a JSON file that lists objects can be edited as a table too. A save
  rewrites only the values you edited.

### Everywhere in the app

- **Keyboard, touch, and accessibility.** IME-safe editing from the first
  keystroke, common tasks by keyboard alone, Search Actions (Alt+/), ARIA
  labeling, and a layout made for phones and tablets.
- **Light, Dark, and Hybrid themes.** Hybrid, the default for new installs,
  follows the system for the UI and keeps the spreadsheet grid light. The colors
  around the table can be chosen too: Paper, Gray, Blue, Green, or Rose.
- **Samples to try things on.** The home screen and **Help > Open a Sample**
  open the papers of a made-up café in each kind of file.

### CSV injection warning

Values beginning with `=`, `+`, `-`, or `@` may be interpreted as
**formulas** by spreadsheet software (Excel, LibreOffice, Google Sheets)
when the saved CSV is opened there. In keeping with the Refrain
principle, this application never silently modifies, escapes, or
prefixes your values as a mitigation — be careful when opening CSV files
from untrusted sources in spreadsheet software.

## Running the offline version

1. Download a [release](https://github.com/0x0da160/refrain-sheet/releases/) ZIP and
   extract it (or [build it yourself](CONTRIBUTING.md)).
2. Open its `index.html` directly in a browser: double-click it, or press
   Ctrl+O in the browser.

The build output is static and self-contained: no server, browser extension, or
CDN. The bundle is a classic (non-module) script so that it works under
`file://` in Chromium, and a restrictive Content Security Policy
(`connect-src 'none'`, no `http:`/`https:` source anywhere) blocks all outgoing
connections.

### Browser support

| Capability                              | Chrome / Edge (Chromium)   | Firefox           | Safari            |
| --------------------------------------- | -------------------------- | ----------------- | ----------------- |
| Run from `file://`                      | ✔                          | ✔                 | ✔                 |
| Overwrite save (File System Access API) | ✔ (with permission prompt) | ✘ → download save | ✘ → download save |
| Writable handle from drag & drop        | ✔                          | ✘                 | ✘                 |

## Security policy

All input — CSV content, filenames, search terms, regular expressions,
`localStorage` data — is treated as untrusted. Cell content is never
interpreted as HTML or executable code (no `innerHTML`/`eval`/`new Function`),
`.rsf` files hold inert data only, validated and bounded on load, and the
Rust/WebAssembly core is embedded and never fetched from a network.

The offline version makes no network connections at runtime. The web app
contacts Google only when you use Google Drive, and can access only the files
you open or create with it. The separate introduction site
(refrain-sheet.com) may load analytics, with your consent.

The full threat model, dependency policy, lockfile policy, CI permission model,
and release security controls are documented in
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
  line-ending/BOM conversions and edited values are transformed as
  documented in
  [knowledge/domains/csv-preservation-guarantee.md](knowledge/domains/csv-preservation-guarantee.md).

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
| TypeScript   |     1,779 |     26,801 |     44,539 |     300,466 |
| JSON         |        26 |          0 |          0 |      22,556 |
| Markdown     |       106 |      3,743 |         17 |      21,380 |
| JavaScript   |        78 |      1,000 |      3,693 |      14,180 |
| CSS          |        78 |      1,817 |      1,994 |      12,836 |
| HTML         |        39 |        176 |        218 |       5,604 |
| Rust         |        15 |        485 |        653 |       4,583 |
| YAML         |        14 |        170 |        290 |       1,067 |
| SVG          |        11 |          0 |         52 |          98 |
| Dockerfile   |         1 |          8 |         23 |          28 |
| Bourne Shell |         1 |          7 |         15 |          25 |
| TOML         |         2 |          4 |         35 |          25 |
| INI          |         1 |          3 |          0 |          13 |
| **Total**    | **2,151** | **34,214** | **51,529** | **382,861** |

<!-- code-stats:end -->

## License

MIT License, Copyright (c) 2026 0x0da160 — see [LICENSE](LICENSE).
Bundled third-party software is documented in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
