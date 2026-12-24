---
type: format-concept
title: CSV change record
description: The .change.html file that lists what one save changed in a CSV file and holds the SHA-256 of the file before and after, how it is locked down, and what it does not prove.
sources:
  - resource: ../../src/core/csv/change-record.ts
  - resource: ../../src/core/csv/change-record-html.ts
  - resource: ../../src/core/csv/change-record-page.ts
status: stable
---

# CSV change record

A change record (変更票) is one HTML file (`<name>.change.html`) for the person who
checks a CSV file after someone else fixed it. It lists what a save changed and
holds the SHA-256 of the file before and after that save. The checker opens it in
any browser, without a network, drops the files on it, and sees whether each is
the file before or the file after.

## Decisions

1. **Readable without scripts.** The tables are written into the HTML when the
   record is made, in the app's language at that time; a small script only checks
   dropped files.
2. **What it holds:** the file's name, when the record was made, the app's version;
   for the file before and after, its SHA-256, size, encoding, BOM, line endings and
   number of rows; each edited cell (row, column, heading, value before and after);
   each deleted row; the steps run since the file was opened; the Check Import
   result, when the panel showed one for the file as saved; and an optional note.
3. **Made only with the save it describes.** **Save and Make Change Record…** saves
   as File > Save does and then writes the record. The "before" hash is of the
   bytes as opened or last saved, the "after" hash of the bytes the save wrote, so
   "after" always names a file on disk. Not for a file never saved, and not for RSF
   workbooks.
4. **Dropped files are checked with the browser's WebCrypto**
   (`crypto.subtle.digest`) and read only in the page. Without `crypto.subtle` the
   record says so and shows the hashes to compare by hand.
5. **The HTML is locked down.** A `Content-Security-Policy` meta tag allows only the
   record's own script and style, by their hashes: `default-src 'none'`,
   `form-action 'none'`, `base-uri 'none'`. Every value goes through one HTML escape
   function, and the script's data is a `<script type="application/json">` block
   with `<` written as `\u003c`, so no value can end it. Tests feed hostile values
   and check that the page parses to the same text and that the hashes match.
6. **Values are private data.** The record holds changed values and whole deleted
   rows; the dialog says so. **Leave out the values** writes positions, counts and
   hashes only.
7. **What it does not prove.** A hash shows that two files are the same bytes, not
   who made the record: anyone can edit the HTML. The proof holds when the checker
   has the file before from their own copy, or gets the record and the file by
   different routes. There are no signatures, since they need keys.
8. **A versioned format inside.** The JSON block is
   `type: "refrain-sheet.change-record"`, `version: 1`, and is read as strictly as
   steps and check sheets. The HTML around it may change between versions; the JSON
   may not without a new version.
9. **Limits:** 100,000 edited cells and deleted rows in all, 200 steps, a note of
   2,000 characters, and 20 MB.
10. **Not done:** signatures, sending a record anywhere, and records for RSF
    workbooks or for two files not edited in the app (Data > Compare covers that).
