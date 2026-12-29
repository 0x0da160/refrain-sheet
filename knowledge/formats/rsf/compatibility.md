---
type: format-concept
title: RSF versioning and compatibility
description: Lossy CSV→RSF conversion, the JSON document version and how later versions may extend it, the refused binary format of releases up to 0.8.x, and the frozen fixture corpus.
sources:
  - resource: ../../../src/core/rsf/codec.ts
  - resource: ../../../tests/core/rsf/fixtures.test.ts
status: stable
generated:
  by: claude-code
  at: 2026-09-23T16:00:00Z
---

# Versioning and compatibility

This is the container identified by `RSF2`, holding a JSON document with
`"version": 2`, or `"version": 1` in older files (see [overview.md](overview.md)
and [json-document.md](json-document.md)).

## Lossy CSV → RSF conversion

Converting a CSV document to RSF is an **explicit, lossy** operation: it
moves from the byte-preserving CSV mode (which round-trips delimiters,
quoting, whitespace, line endings, encodings, BOMs, and even malformed
regions exactly) to the spreadsheet mode, whose model is the cell _values_
only. The conversion is never claimed to be byte-identical; RSF stores the
current cell inputs, not the original CSV bytes. The original `.csv` on
disk is never modified.

## The binary format of releases up to 0.8.x is refused

Releases up to 0.8.x wrote a custom binary container (magic `RSF1`,
container versions 3 and 4, 17 version-gated body layouts, a choice of
store/DEFLATE/Zstandard/LZ4) and, before that, the same layout under the
magic `RCSV` with the `.rcsv` extension. The maintainer chose to drop
compatibility with it when the format was redesigned (#602, option A), so
this release does **not** read those files:

- A file starting with `RSF1` or `RCSV` is refused with its own error,
  `legacy-format`, whose message explains the way out: open it in a 0.8.x
  release and export CSV or XLSX, then open that here. It is never
  misparsed or partly loaded.
- `.rcsv` files still go to the RSF reader (not the CSV reader), so they
  get that message instead of being shown as garbage text.
- Nothing converts them automatically; there is no migration path in-app.

## How the format may change

- **Additions that older readers can ignore** (a new optional key) keep
  the `version`: the reader ignores unknown keys, so a file written by a
  later release still opens, minus the new feature. A new key must be
  optional and must not change the meaning of any existing key.
- **Anything an older reader must not misread** (a changed meaning, a new
  required key, a different cell encoding) raises `version`; a reader
  refuses a version it does not know (`bad-version`) instead of guessing.
- **A container change** (framing, checksum, compression) gets a new
  identifier in place of `RSF2`, which older readers refuse as
  `bad-magic`.

## Version 2

Version 2 (after 0.13) changes how the looks of cells are kept: `looks`, which
says each style once with the blocks of cells that have it, takes the place of
`styles`, which had a style object for every cell
([json-document.md](json-document.md#looks)). A reader of version 1 would open
such a file with all its formatting gone, and saving it there would lose it, so
the version was raised. Releases up to 0.13 refuse the file with `bad-version`,
whose message says to open it with the latest release. This release reads
version 1 files, and writes version 2 for every file, also one without styles.

Two things came with it that need no new version. How much history a file can
hold is no longer bound by the size of its versions written out in full: a
worksheet of 30,000 rows and 12 columns with formatting reached that bound after 14 saves, and could
then not be saved. And a version is rebuilt when it is opened, not with the file.

## Version 3

Only a file with a GIF or BMP picture in its `images` is version 3. Such pictures came
in with `.xlsx` files, and a reader of version 2 refuses a type it does not know as
damage (`bad-shape`). With the version raised it says `bad-version` instead, whose
message leads to the latest release. Every other file stays version 2.

What came with it needs no new version: `pageSetup.pictures`, the pictures in headers
and footers, is ignored by an earlier reader, which prints without them. An object's
`control` is ignored too, and leaves the rectangle with its label. A cell with
`=PICTURE(…)` shows `#NAME?` there and keeps its formula.

## Version 4

Only a file with [defined names](json-document.md#defined-names) is version 4. An
earlier reader would ignore the key `names` and show `#NAME?` for every formula that
uses one, so it refuses the file with `bad-version` instead. A file whose names are
all deleted is version 2 or 3 again.

## Changes that kept version 1

Two changes kept `"version": 1`. After 0.9.14 the writer emits
compact JSON instead of pretty-printed JSON (layout was never part of the
format), and stores version history as `history.deltas` instead of
`history.snapshots` (a new optional key; see
[json-document.md](json-document.md#history)). This release reads both
history keys. A release up to 0.9.14 ignores `deltas`, so it opens such a
file with its content intact but without its version history.

The filter bound also keeps `"version": 1`. A filter's range may now span
1,000,000 data rows plus its header row (see
[json-document.md](json-document.md#filter)). Earlier releases count the header
row against the bound, so they refuse a filter over a whole million-row sheet
with a header row. Such a file still opens in them: the filter is dropped and
the user is warned, as for any filter a reader cannot validate, and the rest of
the workbook loads. Saving the file again in those releases writes the sheet
without that filter. The change alters which filters are accepted, not what any
key means, and no earlier reader refuses the file as a whole. Raising the
version would make those releases refuse the whole workbook (`bad-version`) to
keep one filter.

The date, rank and pattern conditions and the column's `fold` choice keep
`"version": 1` too (see [json-document.md](json-document.md#filter)). A
release before them does not know `kind: "date"`, `kind: "rank"` or the
`matches`/`notMatches` operators, so it drops a filter that uses one — the
file opens, the user is warned, and the rest of the workbook loads — and it
ignores `fold`, so such a filter compares its text exactly there. A filter
that uses none of them is written byte for byte as before. As with the
filter bound, raising the version would make those releases refuse the whole
workbook to keep one filter.

A cell's date format keeps `"version": 1` the same way (see
[json-document.md](json-document.md#styles)). It is not a new `kind` of
`numberFormat`, which an earlier reader would refuse (`bad-shape`, failing
the whole file), but a new optional key, `dateFormat`, inside a `number`
format written with no decimals and no separator. A release before it
ignores the key and shows the cell's number (`46372`), or its date text as
typed; saving the file there drops the date format. A code this release
cannot draw is kept, not refused, so a later release can add codes without
a new version.

A whole number format code, `numberFormat.code`, is a new optional key too. The
keys beside it hold the nearest format the earlier releases know, so a release
before it shows `#,##0;[Red]-#,##0` without the red and `0"kg"` without the
unit; saving the file there drops the code.

A worksheet's conditional formats, `conditionalFormats`, are a new optional
key too (see [json-document.md](json-document.md#conditional-formats)). A
release before it opens the worksheet without the colors, and saving the
file there drops them. A rule of a kind or operator a reader does not know
is skipped, not refused, so a later release can add kinds of rule without a
new version. That is how the kinds after the first three came: a rule that
one of the first three says in full is still written with those words, and
any other has a word that earlier releases skip. They also ignore `stop` and
let no rule count below another one, and refuse a file (`too-large`) with more
than 64 rules on one worksheet.

Its later data-validation rules, `validationRules`, are a new optional key too
(see [json-document.md](json-document.md#validations)). They are written only
when `validations` cannot say all of them, so a file that needs nothing new is
the same as before. A release before it opens the worksheet and applies none of
its rules, rather than some of them, and saving the file there drops them.

A worksheet's merged cells, `mergedCells`, are a new optional key as well (see
[json-document.md](json-document.md#merged-cells)). A release before it shows
the same cells side by side, each with its own value and look, and saving the
file there drops the merging and nothing else.

What a person hid, `hiddenRows`, `hiddenColumns` and `hidden`, are new optional
keys too (see
[json-document.md](json-document.md#hidden-rows-columns-and-worksheets)). A
release before them shows those rows, columns and worksheets, and saving the
file there drops the hiding and nothing else.

The groups of rows and columns, `rowGroups` and `columnGroups`, are such keys as
well (see [json-document.md](json-document.md#groups-of-rows-and-columns)). The
rows and columns of folded ones are listed as hidden too, so a release before
them leaves out the same ones. Saving the file there drops the groups and
nothing else.

The links of a worksheet's cells, `links`, are a new optional key as well (see
[json-document.md](json-document.md#links)). A release before it shows the text
of those cells as it looks, and saving the file there drops the links and
nothing else.

So are a worksheet's tables, `tables` (see
[json-document.md](json-document.md#tables)). A release before it shows their
cells with the formatting of their own, and saving the file there drops the
look of the tables and nothing else.

The types of charts that came after bars, lines and pies are the key `variant`
beside the nearest `type`, and the places of the legend that came later are
`legendAt` beside `legend` (see [json-document.md](json-document.md#charts)),
since an earlier reader refuses a `type` or a `legend` it does not know. With
`stacked` and `reverse`, they are new optional keys: a release before them shows
an area chart as lines, a doughnut as a pie, and bars standing side by side, and
saving the file there drops these settings and nothing else.

Charts with cells in several places (`series`), and those with several types or
two value axes (`seriesTypes`, `secondAxis`, `y2Title`), are new optional keys
too. The values of `series` are also in `data`, as they were when the file was
saved. A release before these keys shows them, all in the type of the chart and
by one axis, and saving the file there leaves the chart with these values.

How its axes run and what its labels say (`xAxis`, `yAxis`, `y2Axis`, `labels`,
and `format` beside the values in `data`) are new optional keys as well. An
earlier reader ignores them: its axes go by the values, its labels show the
value, and saving the file there drops these settings and nothing else.

The same goes for how its lines look (`lines`) and for leaving out hidden cells
(`shownOnly`): an earlier reader draws plain lines and shows all cells.

A scatter chart is the `variant` `scatter` beside the `type` `line`, and where the
points of kept data are is `x` beside their `values`. An earlier reader shows such a
chart as lines from left to right, one category after the other, and saving the
file there leaves it as that. Bubble and radar charts, the `variant`s `bubble` and
`radar`, are lines there as well.

Trend lines, errors, what joins lines, values with looks of their own, axes of days,
powers and units, and how bars, slices, bubbles, the legend and the card look
(`trends`, `errors`, `links`, `points`, `blanks`, `bars`, `slices`, `bubbles`,
`card` and the flags beside them) are new optional keys that an earlier reader
ignores: it draws the chart as usual, and saving the file there drops these
settings and nothing else.

The figures, handles, outlines, gradients, dashes and heads of shapes, and the looks,
direction, wrapping and insets of their text (listed under
[Objects](json-document.md#objects)) are such keys too. Beside them stay the `kind`
nearest to it and the one color `fill`, so an earlier reader shows a balloon as a
rectangle in its color, and saving the file there leaves it as that.

How a worksheet's pages are made, `pageSetup`, is a new optional key too (see
[Page setup](json-document.md#page-setup)): an earlier reader prints with the
settings of its browser, and saving the file there drops the sheet's own. The
narrowest column is 10 px since files of other applications have such ones; an
earlier reader shows them 40 px wide.

Hidden zeros (`hidesZeros` of a worksheet's `view`) and cells to fill in on a locked
worksheet (`unlocked` of a style) are such keys as well: an earlier reader shows the
zeros and keeps the whole worksheet locked, and saving the file there drops both.

So are the small charts in cells, `sparklines` (see
[json-document.md](json-document.md#sparklines)): an earlier reader shows what the
cells hold without them, and saving the file there drops them. One with a word
a reader does not know is skipped, so a later release can add kinds of them.

Defaults are left out when writing (UTC timezone, English, unlocked,
`grid`, solid/thin borders, history on with no snapshots and no limit), so
the same content always serializes to the same text.

## Frozen fixture corpus

`tests/fixtures/rsf/v2/` holds committed files as this release writes them, one
for each case below and one for `looks` in several patterns, in the workbook and
in its versions. `tests/fixtures/rsf/v4/` has one with defined names. `tests/fixtures/rsf/v1/` holds the files of version 1 — every
feature on one sheet, the four source worksheet kinds, version history, a
compressed bulk sheet, and a Raw-block file written by the JavaScript
fallback, each both pretty-printed with full-copy history (as releases up
to 0.9.14 wrote, `encodes: false`) and compact with history deltas
(`*-compact.rsf`, `history-deltas.rsf`), and one file per later feature
(date and conditional formats in `date-and-conditional-formats.rsf`, the later
kinds of them in `conditional-format-kinds.rsf`, `validation-rules.rsf`,
`chart-looks.rsf`, `shapes.rsf`, `object-links.rsf`, `page-setup.rsf` and
`sparklines.rsf`, for example) — and `tests/core/rsf/fixtures.test.ts` checks each two ways: the
committed bytes must still **decode** to the data they were written from (a
fixture is never rewritten), and the current encoder must still
**reproduce** those of version 2 byte-for-byte (output stability, which also pins the
embedded WASM codec). An intentional output change keeps the old fixture's
decode check, marks it `encodes: false`, and adds a new fixture.

The binary-format files directly in `tests/fixtures/rsf/` stay, never
edited, as proof that each one is refused as `legacy-format`.
