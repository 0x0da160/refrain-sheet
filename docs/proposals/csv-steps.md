# Saved steps for a CSV file — design / CSV の作業手順の保存と再実行 — 設計

**Status: approved by the maintainer on 2026-12-11, with every recommended choice below. Built in three pull
requests; the first adds only the format in `src/core/csv-steps.ts`.**

**状態：2026-12-11 にメンテナーが承認（下の「決めたこと」はすべておすすめどおり）。3 本の PR で作ります。1 本目は
`src/core/csv-steps.ts` の形式だけを足します。**

## English

### Why

People who fix the same kind of CSV every month — export a staff list, pad the staff number to six digits, trim
the names, lower-case the e-mail addresses, delete the rows whose staff number repeats — open the same dialogs,
pick the same columns and type the same settings each time. The Data > Clean Up Values tools (v0.10.5) and
Remove Duplicate Rows (#879) already do each step without breaking the file. This feature keeps the steps of one
file under a name and runs them again on the next file of the same shape.

### Decisions

1. **Save afterwards.** Steps are chosen from the list of what was done to the open file, not recorded after
   pressing a record button: people usually notice a job repeats after doing it. A tool applied to a selected
   range (for example `B2:B50`) is listed but cannot be saved, since the range means nothing in next month's
   file.
2. **One Undo undoes the whole run.** The steps are planned first without touching the file
   (`src/core/csv/steps-plan.ts`): each step sees the values the steps before it would leave and skips the rows
   they would delete. The result is applied as one `HistoryEntry`: a `cells` operation, then a `csvRows`
   deletion. If a step is refused (a deletion `checkRowDeletion` turns down, for example), nothing is applied
   and the message names the step. No dry run for the user: the result shows a count per step and one Undo
   puts it back.
3. **Columns by heading.** With a header row a column is named by its heading, so a file whose columns moved
   still matches. A heading that is empty or repeated in the file the step ran on is named by position instead.
   Headings compare exactly, ignoring only whitespace before and after; a missing or repeated heading is
   chosen by the user before anything runs. Nothing is guessed.
4. **Scope of the first version.** CSV files only (the CSV-only edition included), and only the six clean-up
   tools and Remove Duplicate Rows. Not included: cells edited by hand, sorting, deleting rows by a condition,
   RSF workbooks, and running a loaded steps file without showing it first.
5. **Names.** "作業手順" / "Steps" for now, under Data > Clean Up Values; the wording is settled in the UI pull
   request against `knowledge/ui/ui-writing-and-wording.md`.

### Where steps are kept

On this device (browser storage) under a name, and as a steps file to give to a colleague or carry to another
computer. A steps file is the durable copy: browser storage may not last for the downloaded version opened from
`file://`. Steps are never written into the CSV or an RSF file, so neither format changes.

### The steps file

JSON with `type: "refrain-sheet.csv-steps"`, `version: 1`, `name`, `headerRow` and `steps`. Each step is a
clean-up tool's settings as `CleanUpOptions` (`src/core/clean-up.ts`) plus `columns`, or
`{ "tool": "removeDuplicateRows", "columns": [...] }`. A column is `{ "heading": "社員番号" }` or
`{ "index": 2 }` (from 0).

A steps file may come from someone else, so it is untrusted data (`parseCsvStepsFile`):

- An unknown key, an unknown tool, a wrong type or a value over a limit refuses the whole file; nothing is read
  in part, dropped or defaulted. A newer `version` is refused as such.
- Limits: 64 KB of text, 50 steps, 256 columns a step, a name of 100 characters, a heading of 1,024 characters,
  a search or replacement of `MAX_PATTERN_LENGTH` (1,024) characters, 1–30 digits for zero padding.
- Every clean-up step must pass `makeCleaner`, the same check the tool's dialog applies (an empty search, a
  pattern that does not compile, a digit count out of range).
- Loaded steps never run by themselves: the UI shows every step, regular expressions included, as text before
  the user runs them. A regular expression runs through the same search code as Find & Replace, with its length
  limit and time budget.
- A steps file holds headings and search text, which can be confidential; the export dialog says so.

### Bytes and history

Nothing in the save path changes. Clean-up steps are `bulkEdit` value edits and Remove Duplicate Rows is the
`csvRows` deletion, so a save still rewrites only the changed fields and drops only the deleted rows, and the
save preview lists the result. A run is refused while a filter or a sort is on (the tools skip rows a filter
hides, so the result would differ from last month's), and a protected file first asks to start editing, as
Remove Duplicate Rows does.

### Pull requests

| #   | Contents                                                                                                       | Changelog  |
| --- | -------------------------------------------------------------------------------------------------------------- | ---------- |
| 1   | The format: types, reading and checking, writing, finding columns (`src/core/csv-steps.ts`), and this document | not needed |
| 2   | Remembering the steps done to the open file (an undone step drops out), and running steps as one history entry | not needed |
| 3   | The UI: save, run, the column check, the counts, export and import, English and Japanese wording               | entry      |

## 日本語

### なぜ作るか

毎月同じ種類の CSV を直す人（社員一覧を書き出し、社員番号を 6 桁にゼロ埋めし、氏名の空白を除き、メールを小文字にし、
社員番号が重なる行を消す）は、毎回同じダイアログを開き、同じ列を選び、同じ設定を入れ直しています。値を整える道具
（v0.10.5）と重複する行の削除（#879）は、どれもファイルを壊さずに 1 つずつ行えます。この機能は、1 つのファイルで
行った手順を名前を付けて残し、同じ形の次のファイルにもう一度当てます。

### 決めたこと

1. **あとから保存する。** 「記録」を押してから録るのではなく、開いているファイルで行った操作の一覧から選んで保存
   します。くり返しだと気づくのは、たいてい作業の後だからです。範囲（たとえば `B2:B50`）を選んで当てた操作は、
   一覧に出しますが保存できません。来月のファイルでは同じ意味を持たないためです。
2. **1 回の取り消しで全部戻す。** まずファイルに触れずに全手順を計算します（`src/core/csv/steps-plan.ts`）。
   各手順は、前の手順が残す値を見て、前の手順が消す行を飛ばします。結果は 1 つの `HistoryEntry`（`cells` の
   操作、続いて `csvRows` の削除）として適用します。途中の手順が断られたとき（`checkRowDeletion` が行の削除を
   断る場合など）は何も適用せず、どの手順で止まったかを伝えます。利用者向けの試し実行は作りません。結果に
   手順ごとの件数を出し、1 回の取り消しで戻せるからです。
3. **列は見出しで指す。** 見出し行があれば列を見出しの名前で指すので、列の位置が変わったファイルにも当たります。
   手順を行ったファイルで見出しが空か重なっている列は、位置で指します。見出しは前後の空白だけを無視して完全一致
   で比べ、見つからない見出しや重なる見出しは、実行の前に人が列を選びます。推測はしません。
4. **最初の版の範囲。** CSV ファイルだけ（CSV 専用の最小版を含む）、6 つの値を整える道具と重複する行の削除だけ
   です。手で打ち直したセル、並べ替え、条件で行を消す操作、RSF のスプレッドシート、読み込んだ手順を見せずに
   実行することは含みません。
5. **呼び名。** 仮に「作業手順」とし、「データ > 値を整える」の下に置きます。文言は UI の PR で
   `knowledge/ui/ui-writing-and-wording.md` に合わせて決めます。

### 保存の場所

名前を付けて端末の中（ブラウザの保存領域）に残し、同僚に渡すときや別のパソコンで使うときは手順ファイルにします。
ダウンロード版を `file://` で開くとブラウザの保存領域が続かないことがあるため、手順ファイルを正本とします。手順は
CSV にも RSF にも書き込まないので、どちらの形式も変わりません。

### 手順ファイル

JSON で、`type: "refrain-sheet.csv-steps"`、`version: 1`、`name`、`headerRow`、`steps` を持ちます。各手順は、
値を整える道具の設定（`src/core/clean-up.ts` の `CleanUpOptions`）に `columns` を足したもの、または
`{ "tool": "removeDuplicateRows", "columns": [...] }` です。列は `{ "heading": "社員番号" }` か
`{ "index": 2 }`（0 から数える）です。

手順ファイルは他人から受け取ることがあるので、信頼できないデータとして読みます（`parseCsvStepsFile`）。

- 知らない項目、知らない道具、型の違う値、上限を超える値が 1 つでもあれば、ファイル全体を読み込みません。一部
  だけ読む、捨てる、既定値で補うことはしません。新しい `version` のファイルは、そう伝えて断ります。
- 上限：テキスト 64 KB、手順 50 件、1 手順あたり列 256、名前 100 文字、見出し 1,024 文字、検索と置換の文字は
  `MAX_PATTERN_LENGTH`（1,024 文字）、ゼロ埋めの桁数は 1〜30。
- 値を整える手順は、どれもダイアログと同じ `makeCleaner` の確認を通ります（空の検索、解釈できない正規表現、
  範囲外の桁数）。
- 読み込んだ手順は自動では実行しません。正規表現を含めて全部を文字として見せてから、人が実行します。正規表現は
  検索と置換と同じ仕組みで、長さの上限と時間の上限の中で動きます。
- 手順ファイルには見出しと検索の文字が入り、社外秘の言葉が含まれることがあります。書き出しの画面でそう伝えます。

### バイトと履歴

保存の仕組みは変えません。値を整える手順は `bulkEdit` による値の書き換え、重複する行の削除は `csvRows` による
行の削除なので、保存で書き直すのは変えたフィールドと消した行だけで、保存前の変更一覧にも結果が出ます。フィルター
か並べ替えがかかっている間は実行しません（道具はフィルターで隠れた行を変えないので、先月と結果が変わるため）。
保護して開いたファイルでは、重複する行の削除と同じく、先に編集を始めるかを聞きます。

### PR の分け方

| #   | 中身                                                                                                 | CHANGELOG |
| --- | ---------------------------------------------------------------------------------------------------- | --------- |
| 1   | 形式：型、読み込みと検証、書き出し、列を探す処理（`src/core/csv-steps.ts`）と、この文書              | 不要      |
| 2   | 開いているファイルで行った手順を覚える仕組み（取り消した手順は外す）と、1 つの履歴項目にまとめた実行 | 不要      |
| 3   | 画面：保存、実行、列の確認、件数、書き出しと読み込み、日英の文言                                     | 要る      |
