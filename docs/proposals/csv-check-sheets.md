# Check sheets and routines for CSV files — design memo / CSV の検品表と型 — 設計メモ

**Status: approved by the maintainer on 2026-12-15, with every recommended choice below. Built in the pull
requests listed under "Pull requests after approval"; the first adds only the check-sheet format in
`src/core/csv-check.ts`. Revised on 2026-12-16 after the requester's research: the maintainer approved three
rules added to the first version (see "What the research changed"). The second adds the checks and the Check
Import panel; with it the format of version 1 is frozen, and a later change to it is a new version. The third
makes a check sheet from the open file and keeps check sheets on this device. The fourth shows a check sheet in
a form to edit it or to make one by hand. The fifth fixes the cells that fail a rule with Clean Up Values
tools. The sixth and seventh, in one pull request at the requester's word, add routines and running steps on
several files. It builds on Check Characters (#908)
and Export List as CSV (#909).**

**状態：2026-12-15 にメンテナーが承認（下の「承認してほしいこと」はすべておすすめどおり）。「承認後の PR の
分け方」の PR で作ります。1 本目は `src/core/csv-check.ts` の検品表の形式だけを足します。2026-12-16 に
依頼者の調査を受けて、最初の版に 3 つの決まりを足すことをメンテナーが承認しました（「調査の結果と変えたこと」）。
2 本目で検品の処理と「取り込み前の検品」パネルを足し、ここで版 1 の形式を固めます。この後に形式を変えるときは、
新しい版にします。3 本目で、開いているファイルから検品表を作る機能と、検品表をこの端末に残す機能を足します。
4 本目で、検品表をフォームに出して直す機能と、手で作る機能を足します。
5 本目で、検品で外れたセルを値を整える道具で直す機能を足します。
6 本目と 7 本目は依頼者の指示で 1 つの PR にまとめ、型と、複数のファイルへの手順の実行を足します。
土台は、文字のチェック（#908）と変更一覧の書き出し（#909）です。**

## English

### Why

Two ideas from the feature review of 2026-12-15 make the CSV work "pass" and "repeat":

- **Check sheets (検品表).** Before a CSV file goes into another system (an accounting service, an online
  shop, a payroll system), check it against that system's rules without changing it: the encoding, the
  headings, required values, lengths in bytes, characters the system refuses, number and date formats.
  Today a CSV user must convert to an RSF spreadsheet to use data validation
  (`src/app/commands/catalog/data.ts`), and the guide 「CSVの取り込みでエラーになる行を探して直す」
  (`site/guides/find-import-errors.ja.html`) tells people to find wrong values with search and filters.
- **Routines (型).** Keep a file's shape, its steps (`docs/proposals/csv-steps.md`), its check sheet and its
  save settings as one thing. Offer it when a file of that shape is opened, warn when this month's file differs
  from last month's, and later run it on many files at once.

Both only read the file, or change values through the paths that already exist, so the preservation guarantee
and the RSF format are untouched.

### Decisions to approve

Each has the recommended choice first.

1. **One rule set per import target, kept as its own file.** A check sheet is a JSON file with
   `type: "refrain-sheet.csv-check"`. A routine is the steps file's next version (`version: 3`), which may embed
   a check sheet and save settings. A check sheet alone is useful without steps (written from an import
   spec), and a routine without a check sheet is today's steps file. _Alternative:_ only routines, no separate
   check sheet. Rejected: someone who just wants to check would have to make a routine with no steps.
2. **Rules of the first version.**
   - File: encoding, BOM, line endings, delimiter, headings (exact names and order, the same names in any
     order, or only known names with any of them left out), number of columns, number of data rows (minimum
     and maximum).
   - Rows: a **key** of one or more columns whose values together no two rows may share; a row whose key
     columns are all empty is not compared.
   - Column: required (not empty after trimming), unique, maximum characters, **maximum half-width columns**
     (a full-width character counts two), **maximum bytes in the target encoding**, characters refused (the four kinds of Check Characters: invisible, not representable in the
     target encoding, platform-dependent, half-width katakana), format (`digits` with an exact or maximum
     length, `number` with decimals and sign, `date` with one of a fixed list of patterns such as
     `yyyy/mm/dd`, `yyyy-mm-dd`, `yyyymmdd`), a list of allowed values, a regular expression.
   - Not in the first version: checking a value against another CSV file (a master list), postal code and
     prefecture agreement, Japanese era dates, rules between columns other than the key, rules between rows
     (such as the start and end flags of a journal voucher that spans several rows), UTF-16 files. They come
     after real use shows they are needed.
3. **Bytes are counted on the value, in the check sheet's encoding, with the same encoder a save uses**
   (`encodeText` in `src/core/csv/encoding.ts`). The quotes and doubled quotes a CSV field may carry are not
   counted: import specs count the value. "Passed the check" then means "saved in this encoding, it has this
   many bytes". Half-width columns are counted on the value too, but without the encoding: a character from
   U+0000 to U+007F or a half-width katakana takes one column, every other character two.
4. **Columns are found as steps find them**, by heading when there is a header row and by position otherwise,
   with the same rules: exact match ignoring the spaces around a heading, and a missing or repeated heading is
   chosen by the user before the check runs (`StepColumn` in `src/core/csv-steps.ts`). The header row is never
   checked against column rules.
5. **The check never changes the file.** Each failing cell is listed and goes to its cell, like Check Data and
   Check Characters. A rule that an existing Clean Up Values tool can fix offers **Fix**, which runs that tool
   on the failing cells only, as one undoable step through the same path as steps, so a save still rewrites
   only those fields. No new fixing tools in the first version.
6. **Three ways to make a check sheet,** in this order: from the open file that last passed ("learn"), by
   hand in a form, and later by pasting the column table of an import spec. Learning is deterministic, never
   AI: per column it proposes the format (all digits, number, date pattern, or text), the longest value in
   characters and in bytes, which of the four character kinds never occur, and the allowed values when a
   column has at most 20 distinct values. The result is a draft the user reads and edits before saving.
   _As built (3):_ the longest value in width too, digits only when a value keeps a leading zero (other
   digits are a number), allowed values only when some value repeats, and the limits (lengths and allowed
   values) start cleared, since this month's longest value is rarely the target's own limit. Editing a value
   waits for the form (4); until then the user keeps or clears each proposal.
7. **Kept like steps.** On this device under a name (up to 50), and as a file (`<name>.check.json`) to give to
   a colleague. A check sheet file is untrusted data, read with the steps file's rules: an unknown key, a wrong
   type or a value over a limit refuses the whole file; limits on size (64 KB), columns (256), key columns
   (16), allowed values (1,000 per column), pattern length (`MAX_PATTERN_LENGTH`, 1,024); a regular expression runs through the
   search code with its time budget. It never runs anything by itself.
8. **Where it appears.** Data > Validation > **Check Import…** (「取り込み前の検品…」) opens a docked panel:
   pick a check sheet, see a count per rule and the failing cells, choose one to go to it. It re-checks on
   every change up to `LARGE_OP_CELLS` cells and in slices with Check Again above that, as Check Characters
   does (#908). Check Characters stays as the quick check that needs no check sheet.
9. **Routines (steps file version 3)** add three optional keys to the steps file: `match` (the headings that
   identify the file), `check` (a check sheet's body) and `save` (encoding, BOM, line endings, delimiter for
   Save with Options). A file is still written as the oldest version that holds its content, so a file with
   none of them stays version 1 or 2. On opening a CSV whose headings equal a routine's `match`, a bar offers
   to run it. It never runs by itself. Before running, the app says what differs from the routine: headings
   added, removed or moved, another encoding or line ending. Comparing row counts with last month needs the
   last run's figures, kept on the device, not in the file.
   _As built:_ `save` holds the encoding, BOM and line endings only, since Save with Options never changes the
   delimiter; each part is off until chosen in Save as Steps. Headings match ignoring the whitespace around each
   and the empty ones at the end. The bar shows only while the file is as it was opened. Comparing row counts
   with the last run is not built yet.
10. **Not done:** running a routine without showing it, sending data to any checking service, AI, and auto-fixing
    without the user pressing Fix.

### File sketches

A check sheet:

```json
{
  "type": "refrain-sheet.csv-check",
  "version": 1,
  "name": "会計サービスの取り込み",
  "headerRow": true,
  "file": {
    "encoding": "shift_jis",
    "bom": false,
    "lineEndings": "crlf",
    "headings": { "names": ["受注番号", "受注日", "品名", "金額"], "match": "exact" },
    "rows": { "min": 1, "max": 10000 }
  },
  "columns": [
    {
      "column": { "heading": "受注番号" },
      "required": true,
      "unique": true,
      "format": { "kind": "digits", "length": 10 }
    },
    {
      "column": { "heading": "受注日" },
      "required": true,
      "format": { "kind": "date", "pattern": "yyyy/mm/dd" }
    },
    { "column": { "heading": "品名" }, "maxBytes": 40, "refuse": ["halfwidthKana", "vendor", "invisible"] },
    { "column": { "heading": "金額" }, "format": { "kind": "number", "decimals": 0, "negative": false } }
  ]
}
```

A routine (the steps file, version 3):

```json
{
  "type": "refrain-sheet.csv-steps",
  "version": 3,
  "name": "店舗売上の月次処理",
  "headerRow": true,
  "match": { "headings": ["店舗コード", "日付", "売上"] },
  "steps": [{ "tool": "zeroPad", "digits": 4, "columns": [{ "heading": "店舗コード" }] }],
  "check": { "file": { "encoding": "shift_jis" }, "columns": [] },
  "save": { "encoding": "shift_jis", "bom": false, "lineEndings": "crlf" }
}
```

The keys of `steps` are today's (`CsvStep`); the step shown is only an illustration of their shape.

### How it relates to what exists

- **Check Characters (#908)** is the character part of a check sheet. The check sheet's `refuse` uses its four
  kinds and its classifier (`src/core/csv/char-check.ts`), so the two never disagree.
- **Data validation of RSF sheets** stays as it is. Its list and number rules match two column rules here, and
  the checks reuse `checkValidationValue` where the meaning is the same. The formats are not merged: RSF rules
  belong to ranges of a workbook, check sheets to the columns of a CSV file and to its encoding.
- **Export List as CSV (#909)** and the change record (pillar 3) will carry the check result later: "checked
  with this check sheet, no failures".

### Pull requests after approval

| #   | Contents                                                                            | Changelog  |
| --- | ----------------------------------------------------------------------------------- | ---------- |
| 1   | The check sheet format: types, strict reading, writing, finding columns, tests      | not needed |
| 2   | The checks (core) and the Check Import panel that opens a check sheet file          | entry      |
| 3   | Learn a draft check sheet from the open file, and keep check sheets on the device   | entry      |
| 4   | Edit a check sheet in a form                                                        | entry      |
| 5   | Fix: run a Clean Up Values tool on the failing cells only                           | entry      |
| 6   | Routines: steps file version 3, the offer on opening, and what differs before a run | entry      |
| 7   | Run a routine on several files (and a folder in Chrome and Edge), one result table  | entry      |

The format (1) may be merged before the interviews, since nothing reads it yet. It is frozen only when (2)
ships, after the interviews.

### Questions for the 3–5 interviews

1. Which systems do you import CSV files into, and how do their specs state limits: characters or bytes, and
   in which encoding?
2. What made an import fail last time, and how did you find the rows?
3. Do you have the system's column spec as a document? In what form (PDF, Excel, a web page)?
4. How many files a month, and are they the same shape each time?
5. Who checks the file before or after the import, and how do they see what changed?

### What the research changed (2026-12-16)

The requester answered the five questions with desk research rather than interviews: official specs and help
pages, and first-hand posts in blogs and forums, about accounting software, an online mall's product CSV, an
ad-upload tool and a no-code database's import. The research is kept outside this repository, and products are
not named here. What it showed, and what changed in the format:

- **Limits come in three units, not two.** Characters ("30 characters, full- or half-width alike"), bytes
  ("within 10,240 bytes"), and half-width columns ("half-width 64 digits"; "30 half-width characters, a
  full-width one counting as two"). Half-width columns are not bytes: in a UTF-8 or UTF-16 file a full-width
  character takes three or two bytes. → A column rule `maxWidth`, counted without the encoding.
- **Going over a limit may not be an error.** One target cuts the value at the limit when importing. → The
  check matters most there; the panel (2) says the value is over the limit, not what the target will do.
- **A file may hold only some of the known columns, and a garbled heading is a common error.** A product CSV
  can be exported with only the columns being updated. → `headings.match` is `exact`, `anyOrder` or `subset`
  (each heading one of the names, any of them left out).
- **Rows are identified by an ID, not by their position.** One item may span several rows (so one column is
  not unique), an import may fail on a repeated ID, and people compare an original and an edited file by ID.
  → A sheet-level `key` of up to 16 columns. Rows whose key columns are all empty are skipped, since a target
  may add them as new rows. Later steps compare files by this key.
- **Errors point near the cause, not at it.** A log named the row after the one to fix (a voucher's start
  flag); another named a range of 100 rows; another the header row. → The panel lists failing cells and moves
  to them, so the rows around stay in view. Rules between rows stay out of the first version.
- **One target recommends UTF-16 for Japanese text.** Refrain Sheet reads and writes UTF-8, Shift_JIS and
  EUC-JP only, so a check sheet cannot ask for UTF-16. Supporting it is a separate decision. (Since then UTF-16 is
  supported, and a check sheet can ask for it.)
- **Specs are mostly official web pages, with CSV templates beside them;** some people keep only the last
  file that passed. → The order of making check sheets stays: learn from a file, a form, then pasting a spec.
- **Monthly volumes and who checks after the import are mostly assumptions** in the research. The value of
  routines (stage 3) and of the change record (stage 4) still needs real interviews. The research suggests
  asking for the last month's originals and resubmissions, and who made, imported and checked the last file
  that passed.

## 日本語

### なぜ作るか

2026-12-15 の新機能案の見直しで出た 2 つの案は、CSV の仕事を「通る」と「繰り返せる」にするものです。

- **検品表。** CSV を別のシステム（会計サービス、ネットショップ、給与計算など）に取り込む前に、ファイルを変えずに
  そのシステムの決まりと照らし合わせます。文字コード、見出し、必須の値、バイト数、受け付けない文字、数値と日付の
  書式などです。今の CSV の利用者は、入力規則を使うには RSF スプレッドシートへの変換が必要で
  （`src/app/commands/catalog/data.ts`）、使い方ページ「CSVの取り込みでエラーになる行を探して直す」
  （`site/guides/find-import-errors.ja.html`）も、全角の数字や空欄は検索とフィルターで探すよう案内しています。
- **型。** ファイルの形、手順（`docs/proposals/csv-steps.md`）、検品表、保存の設定を 1 つにまとめます。その形の
  ファイルを開いたら提案し、今月のファイルが先月と違えば知らせ、先々は複数のファイルにまとめて当てます。

どちらもファイルを読むだけか、今ある道筋で値を変えるだけなので、保持の保証と RSF の形式には触れません。

### 承認してほしいこと

それぞれ、おすすめを先に書いています。

1. **取り込み先ごとの決まりを、1 つのファイルにする。** 検品表は `type: "refrain-sheet.csv-check"` の JSON
   ファイルです。型は手順ファイルの次の版（`version: 3`）で、検品表と保存の設定を中に持てます。手順のない検品表
   だけでも役に立ち（取り込み先の仕様から書く場合）、検品表のない型は今の手順ファイルそのものです。
   _別案:_ 型だけにして、検品表を単独のファイルにしない。検品だけしたい人が、手順のない型を作ることになるため
   採りません。
2. **最初の版の決まり。**
   - ファイル: 文字コード、BOM、改行コード、区切り文字、見出し（名前と順番の完全一致、同じ名前で順不同、または
     一覧にある名前だけで欠けてもよい）、列の数、データ行の数（最小と最大）。
   - 行: 1 つ以上の列からなる**キー**。その列の値の組み合わせが同じ行は 2 つあってはいけません。キーの列がすべて
     空の行は比べません。
   - 列: 必須（前後の空白を除いて空でない）、重複なし、最大の文字数、**最大の半角換算の桁数**（全角は 2 桁）、
     **取り込み先の文字コードで数えた最大のバイト数**、受け付けない文字（文字のチェックの 4 種類: 見えない文字、この文字コードで表せない文字、機種依存
     文字・外字、半角カナ）、書式（桁数を決めた `digits`、小数と符号を決めた `number`、`yyyy/mm/dd`・
     `yyyy-mm-dd`・`yyyymmdd` などの決まった一覧から選ぶ `date`）、使える値の一覧、正規表現。
   - 最初の版に入れないもの: 別の CSV（マスタ）との照合、郵便番号と都道府県の整合、和暦、キー以外の列どうしの
     関係、行どうしの関係（複数行にわたる伝票の開始と終了の印など）、UTF-16 のファイル。実際の使い方で必要と
     わかってから足します。
3. **バイト数は値で数え、検品表の文字コードで、保存と同じ変換を使う**（`src/core/csv/encoding.ts` の
   `encodeText`）。CSV のフィールドに付く引用符や二重にした引用符は数えません。取り込み先の仕様は値で数えるため
   です。これで「検品に通った」は「この文字コードで保存すると、このバイト数になる」と同じ意味になります。
   半角換算の桁数も値で数えますが、文字コードによりません。U+0000〜U+007F の文字と半角カナは 1 桁、ほかの文字は
   すべて 2 桁です。
4. **列は手順と同じ方法で探す。** 見出し行があれば見出しで、なければ位置で指し、決まりも同じです。見出しは前後
   の空白だけを無視して完全一致で比べ、見つからない見出しや重なる見出しは、検品の前に人が列を選びます
   （`src/core/csv-steps.ts` の `StepColumn`）。見出し行には列の決まりを当てません。
5. **検品はファイルを変えない。** 決まりに外れたセルを一覧にし、選ぶとそのセルに移動します。データのチェックや
   文字のチェックと同じです。今ある値を整える道具で直せる決まりには「直す」を出し、外れたセルだけにその道具を、
   手順と同じ道筋で 1 回の取り消しで戻せる操作として当てます。保存で書き換わるのは、そのフィールドだけです。
   最初の版では、直すための新しい道具は作りません。
6. **検品表の作り方は 3 つ。** 順に、前回通った開いているファイルから学ぶ、フォームで手で作る、先々は取り込み先の
   仕様書の項目表を貼り付ける、です。学ぶ処理は決まった規則で行い、AI は使いません。列ごとに、書式（数字だけ、
   数値、日付の形、文字）、文字数とバイト数の最大、4 種類の文字のうち一度も出てこないもの、異なる値が 20 個以下
   の列ではその一覧を提案します。結果は下書きで、保存の前に人が読んで直します。
   _作ったもの（3）:_ 半角換算の桁数の最大も提案します。数字だけの列は、先頭が 0 の値があるときだけ「数字」とし、
   それ以外は数値とします。使える値は、同じ値がくり返し出てくるときだけ提案します。上限（長さと使える値）は、今月
   いちばん長い値が取り込み先の上限とは限らないため、最初は外してあります。値を直すのはフォーム（4）からで、
   それまでは提案ごとに残すか外すかを選びます。
7. **手順と同じように残す。** 端末の中に名前を付けて 50 件まで、同僚に渡すときはファイル（`<名前>.check.json`）
   にします。検品表のファイルは信頼できないデータとして、手順ファイルと同じ決まりで読みます。知らないキー、違う
   型、上限を超える値があれば、ファイル全体を読みません。上限は、大きさ（64 KB）、列（256）、キーの列（16）、
   使える値（列ごとに 1,000）、パターンの長さ（`MAX_PATTERN_LENGTH`、1,024）です。正規表現は検索と同じ処理で、時間の上限付きで
   動かします。ひとりでに何かを実行することはありません。
8. **出てくる場所。** 「データ > 入力規則 > 取り込み前の検品…」で、ドッキングするパネルを開きます。検品表を選ぶ
   と、決まりごとの件数と外れたセルが並び、選ぶとそのセルに移動します。`LARGE_OP_CELLS` セルまでは変更のたびに
   検品し直し、それより大きいファイルは少しずつ検品し、「もう一度チェック」で更新します。文字のチェック（#908）
   と同じです。文字のチェックは、検品表なしで使える手早い確認として残します。
9. **型（手順ファイルの version 3）** は、手順ファイルに 3 つの省略できるキーを足します。`match`（そのファイルだと
   わかる見出し）、`check`（検品表の中身）、`save`（オプションを指定して保存の文字コード、BOM、改行コード、区切り
   文字）です。中身を収められるいちばん古い版で書く決まりは変えないので、どれも持たないファイルは version 1 か 2
   のままです。見出しが型の `match` と同じ CSV を開くと、バーで実行を提案します。ひとりでには実行しません。実行の
   前に、型との違い（見出しの追加、削除、移動、文字コードや改行コードの違い）を知らせます。先月との件数の比較には
   前回の実行の数字が要るので、それはファイルではなく端末の中に残します。
   _作ったもの:_ Save with Options は区切り文字を変えないので、`save` には文字コード、BOM、改行コードだけを
   入れます。どれも「手順として保存」で選ぶまでオフです。見出しは前後の空白と末尾の空の見出しを無視して比べます。
   バーは、ファイルが開いたときのままの間だけ出ます。前回の実行との件数の比較は、まだ作っていません。
10. **やらないこと:** 見せずに型を実行すること、検証のサービスにデータを送ること、AI、「直す」を押さずに直す
    こと。

### ファイルの形の案

検品表と型の例は、英語の節の「File sketches」にあります（JSON は言語によらず同じです）。型の `steps` のキーは
今のもの（`CsvStep`）で、例の手順は形を示すためだけのものです。

### 今あるものとの関係

- **文字のチェック（#908）** は、検品表の文字の部分にあたります。検品表の `refuse` は、文字のチェックの 4 種類
  と判定（`src/core/csv/char-check.ts`）をそのまま使うので、両者の結果が食い違うことはありません。
- **RSF の入力規則** は今のままです。一覧と数値の規則は、ここの列の決まりの 2 つと同じ意味なので、そこは
  `checkValidationValue` を使います。形式は 1 つにしません。RSF の規則はスプレッドシートの範囲に、検品表は CSV の
  列と文字コードに付くものだからです。
- **変更一覧の書き出し（#909）** と変更票（柱 3）は、先々、検品の結果（「この検品表で検品し、外れなし」）も
  運びます。

### 承認後の PR の分け方

| #   | 中身                                                                                  | 変更履歴 |
| --- | ------------------------------------------------------------------------------------- | -------- |
| 1   | 検品表の形式: 型、厳密な読み込み、書き出し、列の探し方、テスト                        | 不要     |
| 2   | 検品の処理（中核）と、検品表のファイルを開く「取り込み前の検品」パネル                | 記載     |
| 3   | 開いているファイルから検品表の下書きを学ぶ、端末の中に残す                            | 記載     |
| 4   | フォームで検品表を直す                                                                | 記載     |
| 5   | 直す: 外れたセルだけに値を整える道具を当てる                                          | 記載     |
| 6   | 型: 手順ファイルの version 3、開いたときの提案、実行の前に違いを知らせる              | 記載     |
| 7   | 複数のファイル（Chrome と Edge ではフォルダー）にまとめて当て、1 つの表で結果を見せる | 記載     |

形式（1）は、まだどこからも読まれないので、インタビューの前にマージしてかまいません。形式を固めるのは、
インタビューの後で（2）を出すときです。

### 3〜5 人へのインタビューで聞くこと

1. CSV をどのシステムに取り込んでいますか。その仕様は、上限を文字数とバイト数のどちらで、どの文字コードで
   書いていますか。
2. 前回、取り込みに失敗した原因は何でしたか。どうやってその行を見つけましたか。
3. 取り込み先の項目の仕様を文書で持っていますか。どんな形（PDF、Excel、Web ページ）ですか。
4. 月に何ファイルくらいで、毎回同じ形ですか。
5. 取り込みの前か後に、誰がファイルを確かめますか。その人は、何が変わったかをどうやって見ていますか。

### 調査の結果と変えたこと（2026-12-16）

依頼者は 5 つの質問に、インタビューではなく机上の調査で答えました。公式の仕様とヘルプ、ブログや掲示板の当事者の
投稿をもとに、会計ソフト、オンラインモールの商品 CSV、広告の入稿ツール、ノーコードのデータベースへの取り込みを
調べたものです。調査そのものはこのリポジトリの外にあり、ここでは製品の名前を出しません。わかったことと、形式で
変えたことは次のとおりです。

- **上限の単位は 2 つではなく 3 つ。** 文字数（「全角半角を問わず 30 文字」）、バイト数（「10,240 バイト以内」）、
  半角換算の桁数（「半角 64 桁」「半角 30 文字相当、全角 1 文字は半角 2 文字分」）です。半角換算の桁数はバイト数
  ではありません。UTF-8 や UTF-16 のファイルでは、全角 1 文字が 3 バイトや 2 バイトになります。→ 列の決まりに
  `maxWidth` を足し、文字コードによらずに数えます。
- **上限を超えてもエラーにならないことがある。** 取り込みのときに上限で切り捨てる取り込み先があります。→ そこでは
  検品がいちばん効きます。パネル（2）は「上限を超えている」ことを示し、取り込み先がどう扱うかは書きません。
- **知っている列の一部だけのファイルがあり、文字化けした見出しはよくあるエラー。** 商品 CSV は、更新する列だけを
  選んで書き出せます。→ `headings.match` を `exact`、`anyOrder`、`subset`（どの見出しも一覧の名前で、欠けて
  もよい）にします。
- **行は位置ではなく ID で見分ける。** 1 つの商品が複数行にわたることがあり（1 列だけでは重複する）、ID の重複で
  取り込みが失敗することがあり、原本と修正版を ID で突き合わせて確かめています。→ 検品表に 16 列までの `key` を
  足します。キーの列がすべて空の行は、取り込み先が新しい行として足すことがあるので比べません。後の段階で、
  ファイルどうしをこのキーで突き合わせます。
- **エラーは原因の近くを指し、原因そのものは指さないことがある。** ログが直すべき行の次の行を指した例（伝票の
  開始の印）、100 行の範囲を指した例、見出し行を指した例があります。→ パネルは外れたセルを並べてそこへ移動する
  ので、前後の行も見えます。行どうしの決まりは最初の版に入れません。
- **日本語には UTF-16 を勧める取り込み先がある。** Refrain Sheet が読み書きできるのは UTF-8、Shift_JIS、EUC-JP
  だけなので、検品表で UTF-16 は指定できません。対応するかは別に決めます。（その後 UTF-16 に対応し、検品表でも
  指定できるようになりました。）
- **仕様はほとんどが公式の Web ページで、CSV のひな形が別にある。** 前回通ったファイルしか持っていない人もいます。
  → 検品表の作り方の順番は変えません（ファイルから学ぶ、フォーム、先々は仕様の貼り付け）。
- **月の本数と、取り込みの後に誰が確かめるかは、調査でも想定が中心。** 型（段階 3）と変更票（段階 4）の価値は、
  実際の聞き取りで確かめる必要が残ります。調査は、直近 1 か月の原本と再提出の本数、最後に通した 1 本を作った人、
  取り込んだ人、確かめた人を聞くよう勧めています。
