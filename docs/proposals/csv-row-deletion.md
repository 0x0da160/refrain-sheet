# CSV row deletion — design proposal / CSV のまま行を消す — 設計提案

**Status: proposal only, awaiting maintainer review (2026-12-10). No feature code is implemented by this document.**

**状態：提案のみ。メンテナーのレビュー待ち（2026-12-10）。この文書は機能のコードを一切実装しません。**

## English

### Why this, and what happens today

The 2026-12-10 strategy review ranked "delete rows and duplicate rows while the file stays a CSV" as a P1
item. The cleaning tools people reach for first when fixing a CSV are missing, and deleting rows is the most
basic of them. Today:

- In a CSV opened from disk, **Delete Rows** first asks to convert the tab to an RSF workbook
  (`ensureRsf(tab, 'structure')`, called from `runSheetOp` in `src/app/commands/worksheets.ts`). After the
  conversion the tab is no longer a CSV, and the preservation guarantee no longer applies.
- The CSV-only minimal edition has no workbook to convert to, so rows cannot be deleted there at all
  (`notify.minimalNeedsWorkbook`).
- A still-unsaved CSV from **File > New CSV** can already delete rows through the `csvStructure` history
  operation (#479). That path rebuilds the whole document with `\n` line endings, which is acceptable only
  because no bytes exist on disk yet.
- No command removes duplicate rows. Duplicates can be colored with conditional formatting (workbooks only),
  but not removed.

This proposal extends the preservation guarantee so that a CSV opened from disk can delete whole rows — chosen
by the user, or found as duplicates — and still save as a CSV in which every byte outside the deleted rows is
unchanged.

### The guarantee, extended

Today's guarantee
([`knowledge/domains/csv-preservation-guarantee.md`](../../knowledge/domains/csv-preservation-guarantee.md)):
an unedited save writes the original bytes, and an edited save replaces only the edited fields' byte ranges.

Proposed addition, worded so that tests can check it:

> A parsed CSV file is `P R0 R1 … Rn-1`: an optional BOM `P` (0 or 3 bytes), then records that tile the rest
> of the file exactly. Each record `Ri` is the byte range `[start, termEnd)` from `recordSpan(i)` — the
> record's fields and its own line ending. Deleting a set of rows `D` (never all of them) saves as `P` followed
> by every record not in `D`, in the original order, each byte-for-byte as before. Edits to surviving rows
> patch those rows exactly as today.
>
> One adjustment keeps the file's shape: when the file has no final newline and its last record is deleted,
> the line ending in front of that record goes with it (the last surviving record's terminator), so the saved
> file still ends without a newline. This is skipped when the new last row is empty, because removing its line
> ending would remove the row itself.

"Bytes outside the deleted rows" therefore means the BOM, every byte of every surviving record including its
line ending, and the order of those records. Nothing is inserted, nothing is re-encoded, and no quoting or line
ending changes. The documented exceptions (encoding conversion, line-ending conversion, and BOM add/remove in
Save with Options) keep working and apply to the surviving rows only.

A second, structural promise sits on top of the byte promise: **reopening the saved bytes with the same
encoding and delimiter shows exactly the surviving rows** — the same row count, the same field count per row,
the same values, and the same quoted/malformed state. The byte promise alone does not imply this (see
"Hazards" below), so the design checks it.

### Why whole records are safe to remove

From reading `parseCsvIndexJs` (`src/core/csv/byte-csv-parser.ts`, the same algorithm as `wasm/src/csv.rs`):

- The parser starts every record from the same state. Nothing carries over from the previous record except
  one look-ahead (hazard H1 below). A surviving record therefore parses the same no matter which records
  before it are removed.
- The structural bytes (`"`, the delimiter, CR, LF) never occur inside a multibyte character in UTF-8, CP932
  or EUC-JP, so a record boundary is always a character boundary. Removing whole records can never split a
  character. The parser itself relies on the same property.
- An unclosed quote makes the rest of the file one record (one row in the grid). Deleting that row deletes to
  the end of the file, which is exactly what the grid showed as that row. Deleting rows before it leaves it
  intact.
- Deletion never decodes or re-encodes anything. A deleted row's bytes disappear whole, including any
  undecodable bytes, and a surviving row's bytes are copied. Deletion never triggers the "edited field had
  undecodable bytes" warning.

### Hazards found by a prototype

A throwaway prototype (not committed, JS engine) planned deletions with `recordSpan` and `applyReplacements`,
then reparsed the output. About 7,400 random cases with at least two rows (CSV-flavored text and arbitrary
bytes, all three encodings, all three delimiters) found three ways a deletion can go wrong, and every mismatch
fell into one of them:

1. **Line-ending fusion (H1).** A record that ends in a bare CR, followed after the gap by a blank row whose
   line ending is LF, becomes CR LF — one CRLF line ending — and the blank row disappears. Example:
   `a\rb\n\nc\n` with row 2 (`b`) deleted saves as `a\r\nc\n`, which reopens with 2 rows instead of 3. This is
   the parser's one look-ahead: a bare CR ends a record only because the next byte was not LF.
2. **A new BOM (H2).** In a UTF-8 file without a BOM, if every row before a row that starts with the bytes
   `EF BB BF` is deleted (typical of files joined with `cat`), those bytes become the file's BOM on reopen. The
   row can lose its first character, change its quoting, or disappear.
3. **The tail rule on an empty row (H3).** Removing the last line ending when the new last row is empty
   removes that row. The guarantee above already excludes this case; with that exclusion, no other mismatch
   was found.

Separately, reading the serialization planner (`plan_replacements` in `wasm/src/csv.rs` and
`planReplacementsJs` in `src/core/csv/csv-engine.ts`) showed that it **assumes but does not check** that
replacement ranges do not overlap. With a deletion `[10,20)` and an edit `[12,15)` inside it, the planner
copies bytes 15–19 back into the output. With an insertion `[0,0)` sorted after a deletion `[0,5)`, the
deletion is silently undone. No caller produces such ranges today; deletion would be the first that could (an
edited cell inside a deleted row, line-ending conversion of a deleted record, or a BOM added in front of a
deleted first record).

How each is handled:

- H1 and H2 are detected when the deletion is requested (a check at each gap and at the new start of the
  file, proportional to the number of gaps), and the deletion is refused with an explanation. Both need
  unusual files: bare-CR line endings mixed with LF blank lines, or a BOM in the middle of a file.
- H3 is excluded by the tail rule's own condition.
- The planner's precondition becomes explicit. The serializer builds one sorted, non-overlapping replacement
  list: edits and line endings inside deleted records are dropped, and a zero-length insertion is ordered
  before a range that starts at the same offset. Both planners reject overlapping or backward ranges with an
  error instead of producing wrong bytes.
- **Safety net.** A save that includes deletions reparses its own output with the same encoding and delimiter
  and compares it with the expected surviving rows before anything is written. If they differ, the save is
  refused and nothing is written. On a million-row file this costs one extra parse at save time, the same
  order of time as opening the file.

### Proposed shape

**Core — `src/core/csv/lossless-document.ts`.** Deletion is a second overlay next to the existing edit
overlay. The original bytes and parse index are never touched.

- A set of deleted record indices, in the original numbering (a sorted `Uint32Array` or a bitset).
- Public methods keep visible-row coordinates (`rowCount`, `getValue(row, col)`, `setValue`, `getField`,
  `fieldCount`), so the grid, search, copy, convert-to-RSF and export keep working unchanged. Internally a
  visible row maps to a record: the identity when nothing is deleted (no cost for today's files), otherwise a
  lazily rebuilt array of surviving record indices (4 bytes per row, 4 MB for a million rows).
- Edits are keyed by record index instead of visible row. An edit in a row that is later deleted stays in the
  overlay but is ignored by save, by the edit count and by the dirty state; undoing the deletion brings it
  back.
- New: `deleteRecords(records)`, `restoreRecords(records)`, `deletedRowCount`, `checkRowDeletion(rows)`
  (returns ok, or which hazard: H1 or H2), and an `isDirty` that covers deletions.
- Diagnostics (CSV Validation Results) are mapped to current row numbers, and those in deleted rows are
  hidden. They are recomputed from the saved bytes after the next save, as today.

**Serializer — `src/core/csv/serializer.ts`.**

- `serializePatched`: one empty replacement per run of consecutive deleted records (from the first record's
  `start` to the last record's `termEnd`), plus the tail-rule line ending. Edits and line-ending replacements
  in deleted records are skipped. Then the safety-net reparse. The mode stays `'patch'`.
- `serializeReencoded` (encoding conversion): skips deleted records and applies the tail rule to the last
  surviving record's line ending.
- With no deletions and no edits, the result is still `mode: 'identity'` with the original buffer, including
  after a deletion was undone.

**History — `src/core/workbook/history.ts`, `src/app/state/editing.ts`.** A new operation
`{ type: 'csvRows'; action: 'delete'; records: Uint32Array; filter?: { before; after } }`. Applied forward it
deletes the records; applied backward it restores them. Each user action ("Delete Rows" or "Remove Duplicate
Rows") is one `HistoryEntry`, however many rows it deletes. The operation records original record indices, so
it stays valid whatever the visible row numbers become. The `csvStructure` swap stays as it is for never-saved
CSVs.

**Filter and sort.** As in a workbook: a filter's range moves with its rows (reusing `shiftFilter` from
`src/core/workbook/filter/shift.ts`), and only the rows the filter shows are deleted. The filter before and
after rides in the `csvRows` operation, because a CSV filter is otherwise not in history. An active sort is
cleared with the existing `notify.sortClearedByStructure` notice.

**App and UI.**

- `runSheetOp` (`src/app/commands/worksheets.ts`): `sheet.deleteRows` on a CSV no longer goes through
  `ensureRsf`, so there is no conversion prompt. Inserting rows and every column operation still ask to convert
  (out of scope).
- `StructuralOpsState.deleteRows` / `deleteRowBlocks` (`src/app/state/structural-ops.ts`): a saved CSV pushes a
  `csvRows` entry instead of returning false. The existing rules stay: never delete all rows, and confirm when
  the rows have content.
- The CSV-only minimal edition gets Delete Rows and Remove Duplicate Rows without needing a workbook.
- Status bar: "M deleted rows" next to "N edited cells" (new locale keys in `en.json` and `ja.json`).
- A refused deletion (H1, H2, or an unsupported encoding) explains why in one notice and suggests converting to
  a workbook instead.
- **Discard All Edits** (`edit.revertAll`) also restores deleted rows, as one undoable step: it means "back to the
  file as opened" (decision D3).
- **Reopen with Encoding** already discards unsaved edits after its dialog warns about them; it discards
  deletions the same way, and the warning mentions deleted rows.
- Not available while the open-time detector has flagged an unsupported encoding (`unsupportedCandidate`:
  UTF-16, ISO-2022-JP). In those encodings a CR or LF byte can sit inside a character or a shift state, so a
  record boundary is not a character boundary.
- The next time the saved file is opened, its encoding and delimiter are detected again from the remaining
  bytes, as for any file. Deleting the only rows with non-ASCII text can change what is detected. The bytes are
  unchanged and Reopen with Encoding still applies; this is not treated as a hazard.

### Duplicate-row deletion

A new command, **Data > Remove Duplicate Rows…**, finds rows that repeat an earlier row and deletes them
through the same `csvRows` operation. The byte guarantee is therefore identical to Delete Rows: finding
duplicates only chooses the set `D`.

- **Dialog:** the columns to compare (default: all), "First row is a header" (on by default; the header row is
  never compared or deleted), and a live count: "N of M rows will be deleted. The first of each is kept."
  Confirming runs it, and one undo restores every row.
- **Comparison in the first slice:** the current text of each compared field (edits included), exact and
  case-sensitive, with no trimming and no full-width/half-width folding. CSV has no types, so `01`, `1` and
  `1.0` are different. Normalization options are a follow-up.
- **Keep the first in file order**, whatever the current sort (a sort is display only, and the deletion clears
  it anyway).
- **Missing is not empty.** `a,b` and `a,b,` have different field counts and are never duplicates. A row too
  short to have a compared column only matches rows that are missing it too.
- **Blank rows never count**, matching the existing duplicate highlight (`duplicateKey` in
  `src/core/workbook/conditional-format.ts`: a blank value never participates). A row whose compared fields
  are all empty is never deleted. Removing blank lines is a separate, later command.
- **Undecodable bytes.** Fields with undecodable bytes all display `�`, so two different byte sequences would
  compare equal. Rows with an undecodable compared field are skipped (never deleted), and the dialog says how
  many were skipped.
- **Filter:** with a filter on, only the rows it shows are compared and deleted, as with Delete Rows.
- **Hazards:** if the duplicate set would cause H1 or H2, the command is refused as a whole, rather than
  silently keeping one duplicate.
- **Size:** the finder lives in `src/core/csv/row-dedupe.ts` (DOM-free) and makes one pass with a hash map.
  Above `LARGE_OP_CELLS` it runs in time slices behind the progress label, as convert-to-RSF does. A hash
  match is confirmed by comparing the values, so a hash collision can never delete a row.

### Test approach

Everything above can be checked in `src/core/` with plain Vitest, without a DOM. New tests go under
`tests/core/` (and `tests/app/` for the command layer), following `tests/core/fuzz.test.ts` (fast-check) and
`tests/core/identity.test.ts`.

Property-based (fast-check; arbitrary bytes and CSV-flavored text; every encoding and delimiter; random
deletion sets that leave at least one row):

1. **Surviving bytes.** The saved bytes equal an independent oracle: the BOM, then the surviving records
   sliced from the original by `recordSpan`, with the tail rule. The oracle does not use the serializer or the
   planner.
2. **Structural round-trip.** Reparsing the output gives the surviving rows: the same count, field counts,
   values, and quoted/malformed flags.
3. **The hazard check is exact.** `checkRowDeletion` refuses exactly when the oracle's reparse would differ.
   It must never miss one; false refusals are measured and expected to be zero.
4. **Undo is identity.** Delete, then undo → `mode: 'identity'` and the original buffer.
5. **Order does not matter.** Deleting A and then B equals deleting A∪B in one step, byte for byte.
6. **Edits plus deletions.** Random edits and deletions equal deleting from the original and then patching the
   surviving edited fields as today. An edit in a deleted row never reaches the output.
7. **Save options.** Line-ending conversion, BOM add/remove and encoding conversion after deletions equal
   applying those options to the surviving rows.
8. **Engine parity.** The WASM and JS planners give identical output for deletion plans (extending the
   existing parity tests).

Example-based: one named case for each entry in today's identity list (UTF-8 with and without BOM, CP932,
EUC-JP, CRLF/LF/CR/mixed line endings, no final newline, whitespace around delimiters and quotes, escaped
quotes, empty fields, header-only, unclosed quote, bare quote, text after a closing quote, inconsistent field
counts, undecodable bytes), each with: delete the first row, a middle row, the last row, and several separate
rows. Plus fixed byte-level cases for the tail rule, H1 and H2.

Planner: a unit test for both engines, and a Rust test in `wasm/src/csv.rs`, that overlapping or backward
ranges are rejected.

Duplicates: keep-first, header excluded, missing ≠ empty, blank rows excluded, undecodable rows skipped and
counted, filter shows-only, one undo step, deterministic result.

App: Delete Rows on a saved CSV is one undo step, shows no conversion prompt, keeps a filter's hidden rows,
and clears a sort with the notice. `npm run ui:check:minimal` covers the minimal edition.

Performance: `npm run bench:million-rows` before and after. No regression for a file with no deletions
(identity mapping), and deleting and saving about 10,000 scattered rows of a million should take the same
order of time as saving 10,000 edits.

### Out of scope

- Inserting, appending, moving or reordering rows in a saved CSV. New rows need new bytes (which line ending,
  which quoting), which is a different promise and needs its own memo.
- Deleting or inserting columns. That touches every record and its delimiters; a candidate for the next memo.
- Normalization options for duplicates (case, whitespace, full-width/half-width), a "remove blank rows"
  command, and duplicate removal in RSF workbooks.
- UTF-16 and ISO-2022-JP files (refused, as above).
- Repairing malformed CSV: never, as today.
- The pre-save change list (strategy P0) is separate work, but once both exist it should list deleted rows
  too.
- The RSF format and the WASM codecs are not touched. The only `wasm/` change is the planner's overlap check.

### Decisions for review

Each has a recommendation, and the rest of this document assumes it.

- **D1. The last row when the file has no final newline.** Recommended: keep "no final newline" by removing
  the line ending in front of the deleted last row (the tail rule). Alternative: keep every byte of the
  surviving rows, so the file now ends with a newline.
- **D2. Hazardous deletions (H1, H2).** Recommended: refuse with an explanation. Alternative: allow, with a
  warning that a blank row will merge or that a BOM will appear.
- **D3. Discard All Edits.** Recommended: also restores deleted rows. Alternative: values only; rows stay
  deleted.
- **D4. Duplicate rules for the first slice.** Recommended: exact text, keep the first in file order, and
  never delete blank rows or rows with undecodable bytes.

### Suggested pull requests

In dependency order, each small enough to review on its own. Pull requests 1–3 touch the guarantee and need
human review under `CLAUDE.md`.

1. Planner precondition: reject overlapping or backward ranges in `wasm/src/csv.rs` and `planReplacementsJs`
   (`npm run build:wasm`, `npm run test:rust`). No user-visible change.
2. The core deletion overlay, serializer changes, hazard check, safety net, and the property tests above. No
   UI yet.
3. The `csvRows` history operation and Delete Rows on saved CSVs (including the minimal edition), the status
   bar, and Discard All Edits. The same pull request updates `knowledge/domains/csv-preservation-guarantee.md`,
   `knowledge/architecture/invariants.md` and `knowledge/domains/undo-redo-and-history.md`.
4. Remove Duplicate Rows (core finder, dialog, locales).

### Non-goals of this document

This document does not implement any of the above. It records the extended guarantee, its edge cases and the
test approach, so that the implementation can be reviewed against a fixed definition rather than against
code.

## 日本語

### なぜやるのか、今はどうなっているか

2026-12-10 の戦略レビューで「CSV のまま行と重複行を消す」は P1 になりました。CSV を直す人が最初に探す掃除の道具がなく、行の削除はその中でもいちばん基本の操作です。今の動きは次のとおりです。

- ディスクから開いた CSV で **行を削除** を選ぶと、先にタブを RSF ワークブックに変換するか聞かれます（`src/app/commands/worksheets.ts` の `runSheetOp` から呼ぶ `ensureRsf(tab, 'structure')`）。変換したタブはもう CSV ではなく、保持の保証も外れます。
- CSV 専用版には変換先のワークブックがないため、行をまったく消せません（`notify.minimalNeedsWorkbook`）。
- **ファイル > 新規CSV** で作ってまだ保存していない CSV は、履歴の `csvStructure` 操作（#479）ですでに行を消せます。この経路は文書全体を `\n` 改行で作り直します。ディスク上にまだバイトがないからこそ許される方法です。
- 重複行を消すコマンドはありません。重複は条件付き書式で色を付けられますが（ワークブックのみ）、消せません。

この提案は保持の保証を広げ、ディスクから開いた CSV で行を丸ごと消せるようにします。消す行は利用者が選ぶか、重複として見つけます。保存しても CSV のままで、消した行の外のバイトは 1 バイトも変わりません。

### 広げた保証

今の保証（[`knowledge/domains/csv-preservation-guarantee.md`](../../knowledge/domains/csv-preservation-guarantee.md)）は、編集していない保存は元のバイトをそのまま書き、編集した保存は編集したフィールドのバイト範囲だけを置き換える、というものです。

足す保証を、テストで確かめられる形で書きます。

> 解析した CSV ファイルは `P R0 R1 … Rn-1` です。先頭に省略できる BOM `P`（0 または 3 バイト）があり、そのあとをレコードが隙間なく埋めます。各レコード `Ri` は `recordSpan(i)` の `[start, termEnd)` のバイト範囲で、そのレコードのフィールドと自分の改行を含みます。行の集合 `D`（全行は不可）を消して保存すると、`P` のあとに `D` に含まれないレコードを元の順で、それぞれ元のバイトのまま並べたものになります。残った行への編集は、今と同じようにその行だけを書き換えます。
>
> ファイルの形を保つための調整が 1 つあります。ファイルの末尾に改行がなく、最後のレコードを消すときは、その前にある改行（残った最後のレコードの改行）も一緒に消します。こうすると保存したファイルも末尾に改行がないままです。ただし新しく最後になる行が空のときはこの調整をしません。その改行を消すと、その行そのものが消えてしまうからです。

つまり「消した行の外のバイト」とは、BOM、残った各レコードのすべてのバイト（改行を含む）、そしてそれらの並び順です。何も挿入せず、何も再エンコードせず、引用符も改行も変えません。既存の例外（「オプションを指定して保存」での文字コード変換、改行コード変換、BOM の追加と削除）はそのまま使え、残った行にだけ効きます。

バイトの約束の上に、もう 1 つ構造の約束を重ねます。**保存したバイトを同じ文字コードと区切り文字で開き直すと、残した行がそのまま見える**こと、つまり行数、行ごとのフィールド数、値、引用符と不正形式の状態が同じであることです。バイトの約束だけではこれは成り立たない場合があるため（下の「危険なケース」）、設計の中で確かめます。

### レコードを丸ごと消しても安全な理由

`parseCsvIndexJs`（`src/core/csv/byte-csv-parser.ts`。`wasm/src/csv.rs` と同じアルゴリズム）を読んで確かめたことです。

- パーサーはどのレコードも同じ状態から読み始めます。前のレコードから持ち越すものは、1 バイトの先読み（下の危険 H1）を除いてありません。そのため残ったレコードは、その前のどのレコードを消しても同じに解析されます。
- 構造を決めるバイト（`"`、区切り文字、CR、LF）は、UTF-8、CP932、EUC-JP のどれでも複数バイト文字の途中に現れません。レコードの境目は必ず文字の境目なので、レコードを丸ごと消しても文字が割れることはありません。パーサー自身もこの性質に頼っています。
- 閉じていない引用符があると、そこからファイルの最後までが 1 つのレコード（表の 1 行）になります。その行を消すとファイルの最後まで消えますが、それは表でその行として見えていた範囲そのものです。それより前の行を消しても、その行は元のまま残ります。
- 削除は何もデコードも再エンコードもしません。消した行のバイトは、デコードできないバイトも含めて丸ごとなくなり、残った行のバイトはそのまま写されます。削除で「デコードできないバイトを含むフィールドを編集した」警告が出ることはありません。

### 試作で見つかった危険なケース

捨てる前提の試作（コミットしていません。JS エンジン）で、`recordSpan` と `applyReplacements` を使って削除を組み立て、出力を解析し直しました。2 行以上ある無作為のケース約 7,400 件（CSV らしい文字列と任意のバイト列、3 つの文字コード、3 つの区切り文字）で、削除がおかしくなる形が 3 つ見つかり、食い違いはすべてそのどれかでした。

1. **改行の合体（H1）。** 単独の CR で終わるレコードのあとに、削除で空いた隙間を挟んで LF で終わる空行が来ると、CR と LF がつながって 1 つの CRLF になり、空行が消えます。例：`a\rb\n\nc\n` の 2 行目（`b`）を消すと `a\r\nc\n` になり、開き直すと 3 行ではなく 2 行になります。これがパーサーの唯一の先読みです。単独の CR がレコードの終わりになるのは、次のバイトが LF でなかったからです。
2. **新しい BOM（H2）。** BOM のない UTF-8 ファイルで、`EF BB BF` で始まる行より前の行をすべて消すと（`cat` でつないだファイルによくあります）、開き直したときにそのバイトがファイルの BOM として扱われます。その行は先頭の 1 文字を失うか、引用符の扱いが変わるか、行ごと消えます。
3. **空の行での末尾の調整（H3）。** 新しく最後になる行が空のときに最後の改行を消すと、その行が消えます。上の保証ではこの場合を除いてあり、除いたあとはほかの食い違いは見つかりませんでした。

これとは別に、保存の組み立て（`wasm/src/csv.rs` の `plan_replacements` と `src/core/csv/csv-engine.ts` の `planReplacementsJs`）を読むと、置き換える範囲が重ならないことを**前提にしているのに確かめていない**ことが分かりました。削除 `[10,20)` の中に編集 `[12,15)` があると、15〜19 バイト目が出力に戻ってきます。挿入 `[0,0)` が削除 `[0,5)` のあとに並ぶと、削除が黙って取り消されます。今はこうした範囲を作る呼び出し元はありませんが、削除が最初の例になりえます（消した行の中の編集済みセル、消したレコードの改行コード変換、消した先頭レコードの前への BOM 追加）。

それぞれの扱いです。

- H1 と H2 は削除を指示した時点で調べ（隙間ごとと、ファイルの新しい先頭で確認。手間は隙間の数に比例）、理由を示して削除を断ります。どちらも珍しいファイルでしか起きません（単独 CR の改行と LF の空行が混ざっている、ファイルの途中に BOM がある）。
- H3 は末尾の調整の条件で除いてあります。
- 組み立ての前提をはっきりさせます。保存処理は、置き換えの一覧を並べ替え済みで重ならない 1 本にまとめます。消したレコードの中の編集と改行は捨て、長さ 0 の挿入は同じ位置から始まる範囲より前に置きます。2 つのエンジンの組み立てはどちらも、重なる範囲や逆向きの範囲を、誤ったバイトを作らずにエラーとして断ります。
- **安全網。** 削除を含む保存は、書き込む前に自分の出力を同じ文字コードと区切り文字で解析し直し、残るはずの行と比べます。違えば保存を断り、何も書きません。100 万行のファイルでは保存時に解析が 1 回増え、かかる時間はファイルを開くときと同じ程度です。

### 設計の形

**コア — `src/core/csv/lossless-document.ts`。** 削除は、今の編集の上書きと並ぶ 2 つ目の上書きです。元のバイトと解析結果には触れません。

- 消したレコードの番号（元の番号）の集合。並べ替え済みの `Uint32Array` かビットセット。
- 公開メソッドは見えている行の座標のまま（`rowCount`、`getValue(row, col)`、`setValue`、`getField`、`fieldCount`）なので、表、検索、コピー、RSF への変換、書き出しは変更なしで動きます。内部では見えている行をレコードに対応させます。何も消していなければそのまま（今のファイルには負担なし）、消していれば残ったレコード番号の配列を必要なときに作り直します（1 行 4 バイト、100 万行で 4 MB）。
- 編集の記録の鍵を、見えている行番号からレコード番号に変えます。あとで消した行の中の編集は上書きに残りますが、保存、編集件数、未保存の状態からは除きます。削除を元に戻すと編集も戻ります。
- 追加するもの：`deleteRecords(records)`、`restoreRecords(records)`、`deletedRowCount`、`checkRowDeletion(rows)`（問題なしか、H1・H2 のどれかを返す）、削除も含めて判断する `isDirty`。
- 検証結果（CSV の検証結果ダイアログ）は今の行番号に対応させ、消した行のものは隠します。次の保存のあと、保存したバイトから今と同じく計算し直します。

**保存 — `src/core/csv/serializer.ts`。**

- `serializePatched`：連続して消したレコードのまとまりごとに空の置き換えを 1 つ（最初のレコードの `start` から最後のレコードの `termEnd` まで）と、末尾の調整の改行を加えます。消したレコードの中の編集と改行の置き換えは飛ばします。最後に安全網の解析し直しをします。モードは `'patch'` のままです。
- `serializeReencoded`（文字コード変換）：消したレコードを飛ばし、残った最後のレコードの改行に末尾の調整を当てます。
- 削除も編集もなければ、結果は今と同じく `mode: 'identity'` で元のバッファーです。削除を元に戻したあとも同じです。

**履歴 — `src/core/workbook/history.ts`、`src/app/state/editing.ts`。** 新しい操作 `{ type: 'csvRows'; action: 'delete'; records: Uint32Array; filter?: { before; after } }` を足します。進めるとレコードを消し、戻すと元に戻します。利用者の 1 回の操作（「行を削除」または「重複行の削除」）は、何行消しても `HistoryEntry` 1 つです。元のレコード番号で記録するので、見えている行番号がどう変わっても有効なままです。まだ保存していない CSV 用の `csvStructure` の入れ替えは今のまま残します。

**フィルターと並べ替え。** ワークブックと同じです。フィルターの範囲は行と一緒に動き（`src/core/workbook/filter/shift.ts` の `shiftFilter` を使う）、消すのはフィルターで見えている行だけです。CSV のフィルターはほかでは履歴に入らないため、前後のフィルターを `csvRows` 操作に持たせます。並べ替えが有効なら、既存の `notify.sortClearedByStructure` の通知を出して解除します。

**アプリと画面。**

- `runSheetOp`（`src/app/commands/worksheets.ts`）：CSV での `sheet.deleteRows` は `ensureRsf` を通らず、変換の確認は出ません。行の挿入と列の操作はすべて、今までどおり変換を確認します（範囲外）。
- `StructuralOpsState.deleteRows` / `deleteRowBlocks`（`src/app/state/structural-ops.ts`）：保存済みの CSV では false を返すかわりに `csvRows` の記録を積みます。全行は消せない、中身のある行を消すときは確認する、という今の決まりはそのままです。
- CSV 専用版でも、ワークブックなしで「行を削除」と「重複行の削除」が使えます。
- ステータスバー：「編集済みセル: N」に並べて「削除した行: M」（`en.json` と `ja.json` に新しいキー）。
- 削除を断るとき（H1、H2、対応していない文字コード）は、理由を 1 つの通知で示し、代わりにワークブックへの変換を案内します。
- **すべての編集を破棄**（`edit.revertAll`）は、消した行も元に戻します（1 回で戻せる 1 操作）。「開いたときのファイルに戻す」という意味だからです（決めること D3）。
- **文字コードを指定して開き直す** は、今もダイアログで警告したうえで未保存の編集を捨てます。削除も同じように捨て、警告にも消した行のことを書きます。
- 開いたときの判定が対応していない文字コード（`unsupportedCandidate`：UTF-16、ISO-2022-JP）を示している間は使えません。これらの文字コードでは CR や LF のバイトが文字やシフト状態の途中にありうるため、レコードの境目が文字の境目になりません。
- 保存したファイルを次に開くと、どのファイルとも同じく、残ったバイトから文字コードと区切り文字をあらためて判定します。日本語を含む行だけを消すと判定が変わることがあります。バイトは変わっておらず、文字コードを指定して開き直せば元どおり見えるので、危険なケースとしては扱いません。

### 重複行の削除

新しいコマンド **データ > 重複行の削除…** は、前の行と同じ内容の行を見つけ、同じ `csvRows` 操作で消します。バイトの保証は「行を削除」とまったく同じで、重複を探す処理は消す集合 `D` を選ぶだけです。

- **ダイアログ：** 比べる列（既定はすべて）、「1 行目は見出し」（既定でオン。見出しの行は比べず、消しません）、その場で更新される件数「M 行のうち N 行を削除します。それぞれ最初の行を残します」。確定すると実行し、1 回の元に戻すですべての行が戻ります。
- **最初の版での比べ方：** 比べる各フィールドの今の文字列（編集を含む）が完全に一致すること。大文字と小文字を区別し、前後の空白は削らず、全角と半角も同一視しません。CSV には型がないので、`01`、`1`、`1.0` は別の値です。正規化のオプションはあとの作業です。
- **残すのはファイルの順で最初の行**です。今の並べ替えには左右されません（並べ替えは表示だけで、削除で解除されます）。
- **ないことと空であることは別です。** `a,b` と `a,b,` はフィールド数が違うので、重複になりません。比べる列まで届かない短い行は、同じくその列がない行とだけ一致します。
- **空の行は数えません。** 今の重複の色付け（`src/core/workbook/conditional-format.ts` の `duplicateKey`：空の値は対象にしない）と合わせます。比べるフィールドがすべて空の行は消しません。空行を消すのは別のコマンドとしてあとで考えます。
- **デコードできないバイト：** デコードできないバイトを含むフィールドはどれも `�` と表示されるため、違うバイト列が同じ値に見えてしまいます。比べる列にデコードできないフィールドがある行は飛ばし（消さない）、飛ばした件数をダイアログに示します。
- **フィルター：** フィルターがあるときは、見えている行だけを比べて消します。「行を削除」と同じです。
- **危険なケース：** 重複の集合を消すと H1 か H2 が起きるときは、重複を 1 つだけ黙って残すのではなく、コマンド全体を断ります。
- **大きさ：** 重複を探す処理は `src/core/csv/row-dedupe.ts`（DOM なし）に置き、ハッシュ表で 1 回なめるだけです。`LARGE_OP_CELLS` を超えると、RSF への変換と同じく進捗表示の裏で少しずつ進めます。ハッシュが一致したら値を比べて確かめるので、ハッシュの衝突で行が消えることはありません。

### テストの進め方

ここまでの内容は、すべて `src/core/` の中で DOM なしの Vitest で確かめられます。新しいテストは `tests/core/`（コマンド層は `tests/app/`）に置き、`tests/core/fuzz.test.ts`（fast-check）と `tests/core/identity.test.ts` の書き方に合わせます。

性質ベースのテスト（fast-check。任意のバイト列と CSV らしい文字列、すべての文字コードと区切り文字、少なくとも 1 行は残る無作為の削除集合）：

1. **残るバイト。** 保存したバイトが、独立に作った正解と一致すること。正解は BOM のあとに、元のバイトから `recordSpan` で切り出した残りのレコードを並べ、末尾の調整を当てたものです。正解の側では保存処理も組み立ても使いません。
2. **構造の往復。** 出力を解析し直すと、残した行が得られること。行数、フィールド数、値、引用符と不正形式の状態が同じであること。
3. **危険なケースの判定が正確。** `checkRowDeletion` が断るのは、正解を解析し直すと食い違うときだけであること。見逃しは 1 件も許しません。断りすぎも数え、0 件を見込みます。
4. **元に戻すと元どおり。** 消して元に戻すと `mode: 'identity'` で元のバッファーになること。
5. **順番によらない。** A を消してから B を消すのと、A∪B を一度に消すのが、バイト単位で同じであること。
6. **編集と削除の組み合わせ。** 無作為の編集と削除の結果が、元のバイトから行を消し、残った編集済みフィールドを今と同じく書き換えた結果と一致すること。消した行の中の編集は出力に出ないこと。
7. **保存のオプション。** 削除のあとの改行コード変換、BOM の追加と削除、文字コード変換が、残った行にそのオプションを当てた結果と一致すること。
8. **エンジンの一致。** WASM と JS の組み立てが、削除の計画に対して同じ出力を返すこと（今の一致テストを広げる）。

例によるテスト：今の「元どおり保存」テストの一覧（BOM ありとなしの UTF-8、CP932、EUC-JP、CRLF・LF・CR・混在の改行、末尾の改行なし、区切り文字や引用符のまわりの空白、エスケープした引用符、空のフィールド、見出しだけ、閉じていない引用符、単独の引用符、閉じ引用符のあとの文字、フィールド数の不一致、デコードできないバイト）の 1 件ずつに名前を付け、それぞれで先頭の行、途中の行、最後の行、離れた複数の行を消します。さらに、末尾の調整、H1、H2 をバイト単位で固定したケースを置きます。

組み立て：重なる範囲や逆向きの範囲を断ることを、2 つのエンジンの単体テストと `wasm/src/csv.rs` の Rust テストで確かめます。

重複：最初の行を残す、見出しを除く、ないことと空は別、空の行を除く、デコードできない行を飛ばして数える、フィルターで見えている行だけ、1 回で元に戻せる、結果が毎回同じ。

アプリ：保存済みの CSV での「行を削除」が 1 回で元に戻せること、変換の確認が出ないこと、フィルターで隠れた行を残すこと、並べ替えを通知つきで解除すること。CSV 専用版は `npm run ui:check:minimal` で確かめます。

速さ：`npm run bench:million-rows` を前後で測ります。何も消していないファイルでは遅くならないこと（対応はそのまま）、100 万行から離れた約 1 万行を消して保存するのが、1 万件の編集を保存するのと同じ程度の時間で終わることを確かめます。

### 範囲外

- 保存済みの CSV で行を挿入する、末尾に足す、移動する、並べ替えて保存する。新しい行には新しいバイト（どの改行か、どの引用符か）が要り、別の約束になるので、別のメモで扱います。
- 列の削除と挿入。すべてのレコードとその区切り文字に触れるので、次のメモの候補です。
- 重複の正規化オプション（大文字と小文字、空白、全角と半角）、「空行の削除」コマンド、RSF ワークブックでの重複の削除。
- UTF-16 と ISO-2022-JP のファイル（上のとおり断ります）。
- 不正な CSV の修復。今と同じく行いません。
- 保存前の変更一覧（戦略レポートの P0）は別の作業です。ただし両方そろったら、消した行も一覧に載せます。
- RSF の形式と WASM のコーデックには触れません。`wasm/` の変更は組み立ての重なり確認だけです。

### 決めること

どれにも推奨案があり、この文書の残りはその推奨案を前提にしています。

- **D1. 末尾に改行がないファイルの最後の行。** 推奨：消した最後の行の前にある改行も一緒に消し（末尾の調整）、「末尾に改行なし」を保つ。別案：残った行のバイトをすべてそのまま残し、ファイルの末尾が改行になる。
- **D2. 危険な削除（H1、H2）。** 推奨：理由を示して断る。別案：空行がつながる、または BOM が現れると警告したうえで実行する。
- **D3. すべての編集を破棄。** 推奨：消した行も元に戻す。別案：値だけを戻し、行は消えたままにする。
- **D4. 最初の版での重複の決まり。** 推奨：文字列の完全一致、ファイルの順で最初の行を残す、空の行とデコードできないバイトを含む行は消さない。

### 進め方（プルリクエストの分け方）

依存する順に、それぞれ単独でレビューできる大きさにします。1〜3 は保証に触れるので、`CLAUDE.md` に従い人のレビューが必要です。

1. 組み立ての前提：`wasm/src/csv.rs` と `planReplacementsJs` で、重なる範囲や逆向きの範囲を断る（`npm run build:wasm`、`npm run test:rust`）。利用者から見える変化はありません。
2. コアの削除の上書き、保存の変更、危険なケースの判定、安全網、上の性質ベースのテスト。画面はまだ変えません。
3. 履歴の `csvRows` 操作と、保存済み CSV での「行を削除」（CSV 専用版を含む）、ステータスバー、すべての編集を破棄。同じプルリクエストで `knowledge/domains/csv-preservation-guarantee.md`、`knowledge/architecture/invariants.md`、`knowledge/domains/undo-redo-and-history.md` を更新します。
4. 重複行の削除（コアの探索、ダイアログ、文言）。

### この文書がしないこと

この文書は上のどれも実装しません。広げた保証、その端のケース、テストの進め方を記録し、実装をコードではなく決まった定義に照らしてレビューできるようにするためのものです。
