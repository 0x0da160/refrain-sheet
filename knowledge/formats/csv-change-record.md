---
type: format-concept
title: CSV change record
description: The .change.html file that lists what one save changed in a CSV file, or how two files differ, and holds the SHA-256 of the file before and after, what these are worked out from, how it is locked down, and what it does not prove.
sources:
  - resource: ../../src/core/csv/change-record.ts
  - resource: ../../src/core/csv/change-record-html.ts
  - resource: ../../src/core/csv/change-record-page.ts
  - resource: ../../src/app/commands/change-record.ts
  - resource: ../../src/core/compare/record.ts
  - resource: ../../src/app/commands/compare/record.ts
status: stable
---

# CSV change record

A change record (変更票) is one HTML file (`<name>.change.html`) for the person who
checks a file after someone else fixed it. It lists what changed and holds the
SHA-256 of the file before and after. The checker opens it in any browser, without a
network, drops the files on it, and sees whether each is the file before or the file
after.

It is made in two ways. **Save and Make Change Record…** records one save of a CSV
file (decision 3). **Make Change Record…** beside a comparison records how two files
differ (decision 12), so it also serves a file that was changed in another program.

## Decisions

1. **Readable without scripts.** The tables are written into the HTML when the
   record is made, in the app's language at that time; a small script only checks
   dropped files.
2. **What it holds:** whether it is about a save or a comparison, when it was made,
   the app's version; for the file before and after, its name, SHA-256, size, encoding,
   BOM, line endings and number of rows, and what these were worked out from
   (decision 11); how many there are of each kind of change; each changed cell, with
   its place in both files, its heading, the value before and after, and, where only
   the writing of the value differs, in what; each added and each deleted row; the
   columns added, deleted and renamed; the columns whose values went to other rows, and
   how far; the differences in how the files are written; how the rows of two files were
   matched, and the columns left out; the steps run since the file was opened; the Check
   Import result for the file after, when it was checked against a check sheet, also
   with the panel closed; and an optional note.
3. **A record of a save is made only with that save.** **Save and Make Change Record…** saves
   as File > Save does and then writes the record. The changes, the "before" hash
   and the "after" hash all come from what that save wrote, which it hands over, and
   not from the tab, which can be edited or saved again before the record is ready.
   A save already under way is waited for. When it saved all the changes, there is
   nothing left to record, and the app says so. Not for a file never saved, and not
   for RSF workbooks.
4. **Dropped files are checked with the browser's WebCrypto**
   (`crypto.subtle.digest`) and read only in the page. Without `crypto.subtle` the
   record says so and shows the hashes to compare by hand.
5. **The HTML is locked down.** A `Content-Security-Policy` meta tag allows only the
   record's own script and style, by their hashes: `default-src 'none'`,
   `form-action 'none'`, `base-uri 'none'`. Every value goes through one HTML escape
   function, and the script's data is a `<script type="application/json">` block
   with `<` written as `\u003c`, so no value can end it. Tests feed hostile values
   and check that the page parses to the same text and that the hashes match.
6. **Values are private data.** The record holds changed values and whole added and
   deleted rows; the dialog says so. **Leave out the values** writes places, headings,
   counts and hashes only, and leaves out what a row is known by too.
7. **What it does not prove.** A hash shows that two files are the same bytes, not
   who made the record: anyone can edit the HTML. The proof holds when the checker
   has the file before from their own copy, or gets the record and the file by
   different routes. There are no signatures, since they need keys.
8. **A versioned format inside.** The JSON block is
   `type: "refrain-sheet.change-record"`, `version: 2`, and is read as strictly as
   steps and check sheets. The HTML around it may change between versions; the JSON
   may not without a new version. Version 1 held one save of one file, without added
   rows or what the comparison finds. A record of another version is refused and not
   read in part. Nothing in the app reads a record yet, and the page of a record made
   earlier still opens and still checks the files dropped on it.
9. **Limits:** 100,000 changed cells, added rows and deleted rows in all, 200 steps, a
   note of 2,000 characters, and 20 MB. A save with more than that gets no record. A
   comparison lists as many as fit, other values and rows before differences in writing;
   the counts are always those of the whole comparison, and the page says how many of
   them it lists.
10. **Not done:** signatures, sending a record anywhere, records of a save of an RSF
    workbook, and records of two texts that are no tables.
11. **It says what each hash was worked out from.** The app knows what it wrote, not
    always what the file holds, so the first row of the files table says which it is:
    - _The saved file, found to hold what was written_: the file was read again after
      the save, and every byte is the same. On Google Drive, the SHA-256 that Drive
      gives for the uploaded file is the same.
    - _What was written to the file_: the file could not be read again, or Drive gave
      no hash.
    - _What was given to the browser to download_: only the browser knows whether it
      was saved. The dialog tells how to check the downloaded file with the record.
      When the last save before this one was a download, the file "before" is such
      content too.
    - _The file that was read_: a file that was only read to be compared.

    A file that holds something else when it is read again is a save that failed: the
    app asks what to do next, the changes stay unsaved, and no record is made. Only a
    save for a record reads the file again, since that takes time with a large one.
    These rows are in the page only; the JSON has no key for them.

12. **A record of two files is about the files, not about what the tabs show.** A CSV
    file with unsaved changes is saved first, when the user agrees, or no record is
    made. The files are then compared again, in the way chosen on screen, and the
    hashes are of the very bytes that were compared. A workbook that is open in a tab
    has no hash, and the page says so; one that was only read has the hash of its
    file. Its encoding, BOM and line endings are not known.
