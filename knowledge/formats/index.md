# Formats

File-format specifications Refrain Sheet reads or writes.

- [RSF](rsf/index.md) — the `.rsf` spreadsheet file (Zstandard-compressed
  JSON): design goals, the container, the JSON document, cross-sheet
  formulas, the value model, and versioning/compatibility.

- [CSV steps](csv-steps.md) — the `.steps.json` file: saved clean-up steps, its
  versions and limits.
- [CSV check sheets and routines](csv-check-sheets.md) — the `.check.json` file:
  an import target's rules, how values are counted, and routines.
- [CSV change record](csv-change-record.md) — the `.change.html` file: what one
  save changed, with the SHA-256 of the file before and after.

How a CSV file itself is read and written is in the
[preservation guarantee](../domains/csv-preservation-guarantee.md). The other
worksheet kinds (XLSX, JSON, YAML, Markdown and text) are covered in
[architecture/system-overview.md](../architecture/system-overview.md)'s
document-kinds section.
