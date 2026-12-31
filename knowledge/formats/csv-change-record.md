---
type: format-concept
title: CSV change record
description: The .change.html file that lists what one save changed in a CSV file and holds the SHA-256 of the file before and after, what these are worked out from, how it is locked down, and what it does not prove.
sources:
  - resource: ../../src/core/csv/change-record.ts
  - resource: ../../src/core/csv/change-record-html.ts
  - resource: ../../src/core/csv/change-record-page.ts
  - resource: ../../src/app/commands/change-record.ts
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
   number of rows, and what these were worked out from (decision 11); each edited
   cell (row, column, heading, value before and after); each deleted row; the steps
   run since the file was opened; the Check Import result for the file as saved, when
   it was checked against a check sheet, also with the panel closed; and an optional
   note.
3. **Made only with the save it describes.** **Save and Make Change Record…** saves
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

    A file that holds something else when it is read again is a save that failed: the
    app asks what to do next, the changes stay unsaved, and no record is made. Only a
    save for a record reads the file again, since that takes time with a large one.
    These rows are in the page only; the JSON (version 1) has no key for them.
