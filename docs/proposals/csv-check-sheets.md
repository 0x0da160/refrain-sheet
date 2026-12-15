# Check sheets and routines for CSV files — design memo / CSV の検品表と型 — 設計メモ

**Status: approved by the maintainer on 2026-12-15, with every recommended choice below. Built in the pull
requests listed under "Pull requests after approval"; the first adds only the check-sheet format in
`src/core/csv-check.ts`. The format is frozen only when (2) ships, after the interviews. It builds on Check
Characters (#908) and Export List as CSV (#909).**

**状態：2026-12-15 にメンテナーが承認（下の「承認してほしいこと」はすべておすすめどおり）。「承認後の PR の
分け方」の PR で作ります。1 本目は `src/core/csv-check.ts` の検品表の形式だけを足します。形式を固めるのは、
インタビューの後で（2）を出すときです。土台は、文字のチェック（#908）と変更一覧の書き出し（#909）です。**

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
   - File: encoding, BOM, line endings, delimiter, headings (exact names and order, or names in any order),
     number of columns, number of data rows (minimum and maximum).
   - Column: required (not empty after trimming), unique, maximum characters, **maximum bytes in the target
     encoding**, characters refused (the four kinds of Check Characters: invisible, not representable in the
     target encoding, platform-dependent, half-width katakana), format (`digits` with an exact or maximum
     length, `number` with decimals and sign, `date` with one of a fixed list of patterns such as
     `yyyy/mm/dd`, `yyyy-mm-dd`, `yyyymmdd`), a list of allowed values, a regular expression.
   - Not in the first version: checking a value against another CSV file (a master list), postal code and
     prefecture agreement, Japanese era dates, rules between columns. They come after the interviews show they
     are needed.
3. **Bytes are counted on the value, in the check sheet's encoding, with the same encoder a save uses**
   (`encodeText` in `src/core/csv/encoding.ts`). The quotes and doubled quotes a CSV field may carry are not
   counted: import specs count the value. "Passed the check" then means "saved in this encoding, it has this
   many bytes".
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
7. **Kept like steps.** On this device under a name (up to 50), and as a file (`<name>.check.json`) to give to
   a colleague. A check sheet file is untrusted data, read with the steps file's rules: an unknown key, a wrong
   type or a value over a limit refuses the whole file; limits on size (64 KB), columns (256), allowed values
   (1,000 per column), pattern length (`MAX_PATTERN_LENGTH`, 1,024); a regular expression runs through the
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
    "headings": { "names": ["受注番号", "受注日", "品名", "金額"], "order": "exact" },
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
   - ファイル: 文字コード、BOM、改行コード、区切り文字、見出し（名前と順番の完全一致、または順不同の名前）、列の
     数、データ行の数（最小と最大）。
   - 列: 必須（前後の空白を除いて空でない）、重複なし、最大の文字数、**取り込み先の文字コードで数えた最大の
     バイト数**、受け付けない文字（文字のチェックの 4 種類: 見えない文字、この文字コードで表せない文字、機種依存
     文字・外字、半角カナ）、書式（桁数を決めた `digits`、小数と符号を決めた `number`、`yyyy/mm/dd`・
     `yyyy-mm-dd`・`yyyymmdd` などの決まった一覧から選ぶ `date`）、使える値の一覧、正規表現。
   - 最初の版に入れないもの: 別の CSV（マスタ）との照合、郵便番号と都道府県の整合、和暦、列どうしの関係。
     インタビューで必要とわかってから足します。
3. **バイト数は値で数え、検品表の文字コードで、保存と同じ変換を使う**（`src/core/csv/encoding.ts` の
   `encodeText`）。CSV のフィールドに付く引用符や二重にした引用符は数えません。取り込み先の仕様は値で数えるため
   です。これで「検品に通った」は「この文字コードで保存すると、このバイト数になる」と同じ意味になります。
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
7. **手順と同じように残す。** 端末の中に名前を付けて 50 件まで、同僚に渡すときはファイル（`<名前>.check.json`）
   にします。検品表のファイルは信頼できないデータとして、手順ファイルと同じ決まりで読みます。知らないキー、違う
   型、上限を超える値があれば、ファイル全体を読みません。上限は、大きさ（64 KB）、列（256）、使える値（列ごとに
   1,000）、パターンの長さ（`MAX_PATTERN_LENGTH`、1,024）です。正規表現は検索と同じ処理で、時間の上限付きで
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
