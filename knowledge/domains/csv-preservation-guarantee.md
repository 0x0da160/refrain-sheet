---
type: domain-concept
title: CSV preservation guarantee
description: The Refrain principle, byte-identical unedited saves, minimal-diff edits, adding and deleting rows and columns, splitting and joining files, the guarantee's documented exceptions, encoding detection/support, opening structurally invalid CSV, and the CSV-injection warning.
sources:
  - resource: ../../src/core/csv/lossless-document.ts
  - resource: ../../src/core/csv/serializer.ts
  - resource: ../../src/core/csv/saved-document.ts
  - resource: ../../src/core/csv/save-preview.ts
  - resource: ../../src/core/csv/encoding.ts
  - resource: ../../src/core/csv/byte-csv-parser.ts
  - resource: ../../src/core/csv/leading-notes.ts
  - resource: ../../src/core/csv/row-insertion.ts
  - resource: ../../src/core/csv/column-change.ts
  - resource: ../../src/core/csv/split-file.ts
  - resource: ../../src/core/csv/join-files.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# CSV preservation guarantee

## The Refrain principle

Refrain Sheet is not a spreadsheet application that normalizes CSV files: you
edit CSV field **values**, and everything else stays unchanged wherever
possible. A normal save never unifies line-ending styles or delimiters,
alters the header layout, adds or removes whitespace, adds or removes quotes
unnecessarily, adds or removes BOMs, repairs malformed CSV, or removes or
replaces undecodable bytes in unmodified fields. This is the product's core
differentiator, and it is what `src/core/csv/lossless-document.ts` and
`src/core/csv/serializer.ts` exist to implement — see
[`../architecture/invariants.md`](../architecture/invariants.md) for the
code-level guarantee ("CSV byte preservation") that tests and review protect.

## Byte-identical unedited saves

When a file is opened and saved normally (Ctrl+S / Cmd+S) without any edits,
the saved output is byte-for-byte identical to the original input: the app
saves the originally loaded bytes directly and never reserializes an unedited
document. This covers every encoding Refrain Sheet supports (UTF-8, UTF-8
with BOM, UTF-16, Shift_JIS / CP932, EUC-JP), CRLF/LF/CR and mixed line endings,
files with no final newline, whitespace around delimiters and inside/outside
quoted fields, escaped quotes (`""`), empty fields, header-only and empty
files, unclosed quotes, bare quotes, invalid text after a closing quote,
inconsistent field counts across rows, and undecodable bytes.

## Minimal-diff edits

Editing a field reserializes only that field's byte range:

- Unmodified fields, delimiters, record terminators, surrounding whitespace,
  and malformed regions keep their original raw bytes.
- A field that was quoted stays quoted; its whitespace outside the quotes is
  preserved.
- An unquoted field gains quotes only when the new value contains the
  delimiter, a quote, or a newline; any `"` inside the new value is escaped
  as `""`.
- A row of one field emptied by an edit is written as `""` where an empty
  line would not read as that row: as the last row with nothing after it
  (it would read as no row), or after a row ending in a lone CR when its own
  line ending is LF (the two would read as one CRLF). Elsewhere it stays an
  empty line (#880).

`LosslessDocument` keeps the original bytes verbatim and stores edits as an
overlay keyed by cell position, so a document with no edits can always be
saved as the exact original byte sequence; `serializer.ts` plans a save as
verbatim-copy segments interleaved with replacement segments for edited
fields only, rather than reserializing the whole document.

## Adding rows

**Insert Rows**, the **+** below the table, **Insert Copied Rows** and a paste
that reaches past the last row add rows to a CSV or TSV file directly. The new
rows are written between two rows of the file, and every other byte stays. A
new row is written like the row above it: with its line ending, and with quotes
in the columns where that row has them (`src/core/csv/row-insertion.ts`). The
heading row is the example only when there is no other row. A new row has as
many values as the heading row; one added among the notes above a table is an
empty line. One byte rule is unavoidable: in a file without a final newline the
last row gets a line ending when rows are added below it, and the new last row
goes without one.

A new row is a row that the file does not have yet, like one that Undo brings
back from before a save: the document counts both (`addedRowCount`), and the
next save writes them. Deleting a new row again before that gives the very
bytes there were. Undo and Redo reach past a save for these rows too.

The app asks to convert to an RSF spreadsheet only where a new row could not be
told apart from the others: after an opening quotation mark that nothing
closes, and in the encodings that keep rows from being deleted (below). The new
bytes are read again before they are used, and dropped when they do not have
the same rows with the new ones between (`readsAs`). A paste that is wider than
the table still asks too. In a new CSV, which is in no file yet, it adds the
columns as well. A value that the file's encoding does not have stays an edit,
which a save asks about like any other.

## Deleting whole rows

**Delete Rows** works on a CSV file directly, with no conversion prompt.
The saved file is the original bytes with exactly the deleted records'
bytes removed — each from its first byte through its line ending — so
every remaining row keeps its bytes, line ending, quoting, whitespace and
malformed regions, in every supported encoding, and an edit in a
remaining row is patched as above. One rule changes a byte outside the
deleted rows: when the file has no final newline and its last row is
deleted, the new last row's line ending goes too, so the file still ends
without one (not when the new last row is empty, since that would remove
it).

`LosslessDocument` keeps deletions as a second overlay, a flag per record
of the original parse; every public row number is a visible row, and
edits are keyed by the original record, so an edit in a deleted row comes
back when the row is restored. A deletion is refused, with a notice that
says why and suggests converting to an RSF spreadsheet, when the rows
that remain would read differently: a row whose line ending is a lone CR
would meet a blank row ending in LF (the two would read as one CRLF), or
the new first row starts with the bytes of a UTF-8 BOM in a file without
one. It is also refused where a line-break byte can sit inside a
character: while the open-time detector flags an unsupported encoding
(ISO-2022-JP, UTF-32), or in a UTF-16 file opened as something else
(`encodingWithUnsafeRowEnds` in `encoding.ts`). As a safety net, a save with deleted rows parses
its own output and writes nothing if the rows would not read back as the
rows that remain (`checkSurvivors` in `serializer.ts`).

Whole records are safe to remove because the parser starts every record from the
same state, looking ahead only past a lone CR, and because in every supported
encoding a record boundary is a character boundary. The property tests
(`tests/core/csv/row-deletion-fuzz.test.ts`) compare a save with the original
records sliced by an oracle that uses neither the serializer nor the planner, and
the planner rejects overlapping or backward ranges with an error.

The rows a filter hides are never deleted, one Undo brings every deleted
row back, and **Discard All Edits** restores deleted rows as well as
values. **Reopen with Encoding…** reads the original bytes again, so
deleted rows come back there too, and so do changed columns. A file never
saved yet (File > New CSV) has no bytes to keep, so it rebuilds the table
instead.

**Remove Duplicate Rows…** (Data > Clean Up Values) is built on the same
deletion: it finds the rows whose chosen columns repeat an earlier row's
(`src/core/csv/row-dedupe.ts`), keeps the first in file order whatever the
sort, and deletes the rest as one Delete Rows step, refused for the same
reasons. Values are compared exactly as they are now, edits included. The
headings row, rows a filter hides, rows empty in every chosen column, and
unedited rows with an undecodable byte in a chosen column (they would all
read as U+FFFD) are never compared or deleted.

## Adding and deleting columns

**Insert Columns** and **Delete Columns** work on a CSV or TSV file directly
too. The file gets or loses the bytes of those columns in each row, a value and
one delimiter each, and every other byte stays: quoting, spaces and line
endings, in every supported encoding. An added value is quoted when it has to
be, or when every value of its row is. Notes above the table (rows that start
with `#`) are left as they are. A row that would become an empty line that
does not read as a row is written as `""`.

This is certain only where every row of the table has the same number of values
and no broken quotation mark. When some rows do not, the app lists them with
the reason and changes nothing. You can go to them, delete them, or convert the
file to a spreadsheet and change the columns there. Rows that were deleted do
not count. The app refuses for the encodings that keep rows from being deleted
as well. The new bytes are read again before they are used, and dropped when
they do not have the same rows with those columns more or fewer
(`readsAs` in `src/core/csv/column-change.ts`).

The tab goes on with another `LosslessDocument` made of the new bytes
(`withColumns`). It knows which column of the file each one is
(`src/core/csv/file-columns.ts`), so the list of changes, the status bar and
the change record still name the columns as the file has them. Undo puts the
document of before back, which is why it reaches back only to the last save
([undo-redo-and-history.md](undo-redo-and-history.md)). Both are kept until
then. When that takes much of the device's memory, the app asks first.

Two commands add columns with values in them:

- **Split Column…** (Data > Clean Up Values, `src/core/csv/split-column.ts`)
  leaves the part before the first separator where it is, which edits that
  value, and puts the others into new columns next to it. Rows that a filter
  hides and values with undecodable bytes stay whole.
- **Add Columns from Another CSV…** (Insert > Rows & Columns,
  `src/core/csv/column-lookup.ts`) adds columns at the right end, looked up in
  another file by a key. Keys match only when they are the same text, leading
  zeros, case and spaces included: values of the wrong row are worse than none.
  Of several rows with one key, the first counts, and the dialog says so. The
  other file is read once and not kept.

An added value that the file's encoding does not have stays an edit, which a
save asks about like any other.

## Splitting and joining files

**Split CSV File…** (File > Export) writes the rows of the open file into new
ones, by a number of rows or by the values of a column. Each starts like the
file, with its BOM, notes and headings, and has rows of it byte for byte. The
result is what a save would write now, unsaved edits included, and the open
file is only read. No file in the chosen folder is ever replaced: the app looks
for every name before it writes the first file. When one cannot be written, the
app stops and says which, and how many are there; those stay. Without a folder
picker (Safari, Firefox), the files are downloaded in one ZIP file.

**Join CSV Files…** (File > New TSV, JSONL or Text File) makes a new table out
of several files, in the order of their names: the first as it is, and below it
the rows of the others byte for byte, without their BOM and headings. A row
without a line ending gets one when another comes after it. Files go together
only when the encoding, the delimiter, the number of columns and the headings
are the same. The dialog says of each file what differs, and nothing is changed
to make it fit. The new table has no file yet, so its first save asks for one.

Both read again what they wrote (`src/core/csv/file-of-rows.ts`), and make no
file when its rows would read differently.

## Undo past a save

Undo reaches past a save
([undo-redo-and-history.md](undo-redo-and-history.md)), and the guarantee
goes with it. A value that comes back from before a save comes back with the
bytes it had in the file then, and a deleted row with all of its bytes and its
line ending: undoing every change and saving again writes the original file,
byte for byte. What Save with Options… converted stays converted: the encoding,
the BOM and the line endings are not part of the history. After a save that
changed the encoding or the BOM, a value from before it is written anew, as an
edited one is, since its old bytes would be wrong in the file as it is now.

Going back only part of the way, or forward again, can bring together two rows
that never met in a file: a row ending in a lone CR and an emptied row ending in
LF, while the rows between the two are deleted. The emptied row is then written
as `""`, as it would be after an edit (`emptyLinesNeedingQuotes` in
`serializer.ts`), since the two line endings would read as one CRLF. Other rows
can still be deleted: a deletion is refused only for line endings that it brings
together itself.

An empty line that was typed in, saved and undone counts as the empty line it
was, whatever is deleted around it afterwards. As the new last row of a file
without a final newline it keeps its line ending, as one nobody typed in does.
Where it has to be written as `""`, the document still knows it as an empty line,
so bringing the rows back brings that back too (`withEveryRow` in
`saved-document.ts`).

`tests/app/state/undo-past-save.test.ts` tries random edits, deletions, saves,
undos and redos, and compares both what is shown and what is written with a
model that keeps every state.

## Where exceptions apply

Full byte preservation applies to a normal save with no options changed. It
does not apply when you explicitly ask for a transformation:

- **Encoding conversion** (Save with Options) re-encodes the whole document.
  Quoting, whitespace, delimiters, and record structure are still preserved,
  but undecodable bytes cannot survive re-encoding — they become replacement
  characters.
- **Line-ending conversion** rewrites record terminators only; a missing
  final newline is never added.
- **BOM include/omit** adds or removes exactly the three UTF-8 BOM bytes.
  When the first value starts with BOM bytes too (they show as nothing),
  removing the BOM removes those as well, so the file does not still start
  with one; that value is quoted if it then starts with a quote (#880). A
  re-encode treats BOM bytes at the start of any field the same way.
- **Editing a field** replaces that field's bytes, including any malformed
  trailing text that was part of its displayed value. If an edited field
  originally contained undecodable bytes, a warning is shown before saving.
- **Unrepresentable characters**: if the output encoding cannot represent a
  new character (e.g. an emoji in CP932), the save is cancelled by default.
  Choosing to continue writes those characters as numeric character
  references such as `&#128512;` and reports which cells were affected and
  how many replacements were made — the same numeric-character-reference
  fallback used by CSV export (see
  [import-export-and-conversion.md](import-export-and-conversion.md)). In a
  `;`-separated file such a field is quoted, since the reference holds a
  `;` (#880).

## Seeing the changes before a save

The guarantee is also shown, not only stated. The status bar's edited-cells
count (under Details by default, or in the bar; it also counts deleted
rows) opens a list of every edited cell with its value before and after,
the number of edited cells, of deleted rows and of added rows, and what a
normal save keeps: the encoding and BOM, the line endings, and the bytes of every cell
that was not edited. A position in the list goes
to that cell, and Save saves from the list. Export List as CSV writes every
edited cell (not only the first 1,000 the list shows) with its position,
value before and value after to a new UTF-8 CSV file with a BOM and CRLF
row ends, whatever the edited file's encoding, so someone else can check
the changes; the edited file is not touched, and rows deleted or added are not
in that file (the list says so). It is `src/app/commands/csv/change-export.ts`.
File > Save with Options…
shows the same facts for the options chosen there (a new encoding rewrites
the whole file, a new line ending rewrites the row ends), with the edited
cells folded below. The list opens only when asked: a save never stops to
show it. A new, never-saved CSV has no original file to compare with, so
it has no list. The facts come from `src/core/csv/save-preview.ts`, which
follows the same rules as `serializer.ts`; the dialogs are
`src/ui/dialogs/csv/changes.ts`.

## Encodings

Supported: UTF-8 (with or without BOM), UTF-16 (little- and big-endian),
Shift_JIS / CP932, and EUC-JP (`ENCODING_IDS` in `src/core/csv/encoding.ts`).
UTF-32 and ISO-2022-JP are **not** supported. If a file looks like an
unsupported encoding, a warning explains the supported range; the file still
opens with a best-effort interpretation and its bytes remain untouched.

The CSV engine finds delimiters, quotes and line breaks as single ASCII
bytes, which UTF-16 does not have. A UTF-16 file is therefore turned into
**table bytes** when it opens (`src/core/csv/utf16.ts`): UTF-8 that stands for
the file one to one, broken surrogates and a cut-off last byte included.
Offsets, edits and row deletions are positions in those bytes
(`LosslessDocument.tableBytes`), and a save turns the result back, so the
guarantee above holds for UTF-16 as it does for the others. For every other
encoding the table bytes are the file's own bytes. A UTF-16 file keeps its BOM,
or its lack of one; a file newly written in UTF-16 (Save with Options, Export
as CSV) gets one, and is little-endian.

Encoding is detected automatically: a BOM first, then UTF-16 without a BOM (by
where its zero bytes are), then UTF-8, then Japanese-encoding heuristics via
the locally bundled `encoding-japanese` library. When detection is uncertain,
CP932 is presented as the candidate. A file is UTF-8 when all of it is valid
(`TextDecoder` with `fatal: true`), and also when only a few of its characters
are broken, such as one cut in half by a tool that counts bytes: read as
CP932, every character of that file would be wrong, and an edit would write
CP932 into it. A file with fewer than about six Japanese characters that has
no error in a Japanese encoding is left to that encoding. **File > This File > Reopen with Encoding…** changes the encoding or
delimiter interpretation at any time; reinterpreting never alters the
original bytes. Undecodable bytes display as replacement characters (�) but
are preserved on save unless their field is edited.

The delimiter is detected from the first 64 KiB, outside quotes: the comma,
semicolon or tab that makes the most even columns. The records that agree on
how many they have count, more so when that number is higher and when the first
record has it too. When that one is in fewer than four of five records, or
fewer than two of three of those agree, the most frequent one is taken.
Counting alone would split a tab-separated file at the commas of `1,234,567`.
The rule is `detectDelimiter()` in `src/core/csv/byte-csv-parser.ts`; it reads
too little to gain from the Rust engine.

The status bar shows the current encoding interpretation, delimiter and
line-ending style as one chip (with the BOM state and a missing final
newline in its tooltip), and the undecodable-byte warning; its Details
popover lists them in full with the file size.

## JSON Lines files

A `.jsonl` or `.ndjson` file (one JSON object on each line) opens as the same
kind of document (`src/core/csv/jsonl.ts`). Its table bytes are a CSV made
from the lines: row 1 holds the keys, in the order they first appear, and each
line that is not blank is a row. A key a line does not have, and `null`, show
as an empty cell; an object or an array shows as its JSON text. The file has to
be UTF-8, and every line one object. When one is not, the file opens as text
and a message names the line.

A save goes through the lines, not the table bytes:

- An edited value is written in its place in its line. Every other byte stays:
  the spacing, the order of the keys, the way other numbers and strings are
  written, blank lines, the BOM and the line endings.
- A value keeps its type while the text fits it: a number stays a number,
  `true`/`false` a boolean, an object or array JSON. When it no longer fits,
  the value becomes a string, and the save asks first, naming the cells
  (`listJsonlTypeChanges`). An emptied string is `""`; any other emptied value
  is `null`.
- A value typed where the line has no such key is added at the end of the line,
  spaced as the line is, with the type its column has in the other lines.
- Deleted rows leave with their line. The keys in row 1 can be neither edited
  nor deleted (`WriteGuards.withoutJsonlKeys`, `refusesCsvRowDeletion`).

What is about a CSV file's own format is off for such a file: Reopen with
Encoding, Save with Options, Check Import and saved steps (`isDelimitedFile`).

### JSON arrays as tables

A `.json` file opens as text. When it holds one array of objects, **Format >
JSON and YAML > Edit as Table** (also on the toolbar beside the text) shows
that same file as a table, by the same code and the same rules: each object is
a row, and a save rewrites only the edited values where they stand. Text with
unsaved changes is saved first, after asking, because the table is read from
the file (`FileOpening.editJsonAsTable`). **File > This File > Reopen as…**
goes either way. What differs from JSON Lines:

- An object or array written over several lines shows on one line in its cell.
  Its lines stay in the file as they are unless the cell is edited; an edited
  one is written on one line.
- A new key goes on a line of its own when the object's other keys do.
- A deleted row leaves with its comma, so the array stays valid. A save that
  deleted rows reads its own result again before it is written.
- An array of anything else than objects, an object around the array, and text
  that is not valid JSON are refused, with the line where that shows. The
  importer (**Data > Import JSON as Table…**) still makes a new spreadsheet
  instead, for flat objects only.

## Opening structurally invalid CSV

When a file is opened, its structure is parsed at the byte level
(`src/core/csv/byte-csv-parser.ts`) and problems are listed in a CSV Validation
Results dialog with row, column, problem type, and a short explanation:
unclosed quotes, invalid text immediately after a closing quote, bare quotes
inside unquoted fields, inconsistent field counts across rows, and
structurally ambiguous content (a line break inside an unclosed quote).

Field counts are compared with the table's first row. That is row 1, unless
the file starts with notes above its table, as a Google Analytics 4 report
download does (`src/core/csv/leading-notes.ts`): a run of lines from the top
that start with `#` (blank lines among them included), each with fewer fields
than the row after the run, within the first 64 rows. Then the rows after the
notes are compared with that row, and the notes themselves are not reported.
The notes stay ordinary rows, and their bytes are kept like any others.
A bar above the table says how many rows are notes and offers **Remove
Notes** (also Data > Clean Up Values > Remove Notes Above Table,
`src/app/commands/leading-notes.ts`): the notes are deleted as Delete Rows
deletes rows, in one undoable step, so a save writes the table's bytes
unchanged. They are never deleted unless the person asks.

Nothing is ever repaired or normalized. The dialog offers exactly two
choices: **Open Anyway** (malformed regions are preserved byte-for-byte as
long as you don't edit them) or **Cancel**. There is no auto-repair path
anywhere in the loading flow.

## CSV injection warning

Values beginning with `=`, `+`, `-`, or `@` may be interpreted as formulas by
spreadsheet software (Excel, LibreOffice, Google Sheets) when the saved CSV
is later opened there. In keeping with the Refrain principle, Refrain Sheet
**never silently modifies, escapes, or prefixes values** as a mitigation —
the same "edit values, not structure" rule that governs the rest of the
preservation guarantee. The Save with Options dialog carries the same
warning. Be careful when opening CSV files from untrusted sources in other
spreadsheet software; see
[`../operations/security-threat-model.md`](../operations/security-threat-model.md)
for the broader trust-boundary table this warning sits inside.
