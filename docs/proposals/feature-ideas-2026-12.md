# Feature ideas, December 2026 / 新機能案（2026 年 12 月）

**Status: idea list only (2026-12-15). Nothing here is approved, scheduled or implemented. Each idea needs its
own design memo or Issue, and the maintainer's go-ahead, before work starts.**

**状態：案の一覧のみ（2026-12-15）。承認も予定も実装もしていません。どの案も、着手の前に設計メモか Issue
を用意し、メンテナーの了承を得てください。**

## English

### Where this list starts

Written against `main` at v0.10.11 plus the unreleased changes of 2026-12-15. The ideas leave out what the app
already does: Clean Up Values (v0.10.5); Delete Rows, Remove Duplicate Rows, Save as Steps and Run Steps on a
plain CSV (v0.10.8); the list of edited cells and opening files from the desktop (v0.10.4). They also leave out
the gaps already listed in the gap analysis of 2026-11-14, which is kept outside this repository: date number
formats, saving conditional formatting, more worksheet functions, merged cells, named ranges, hiding rows and
columns, hyperlinks, print headers and footers, and XLSX formulas and formatting.

The in-browser AI assistant was frozen in v0.10.11
([`knowledge/decisions/ai-assistant-frozen.md`](../../knowledge/decisions/ai-assistant-frozen.md)). The one AI
idea below (A8) follows that record's conditions for bringing it back.

Sizes follow the gap analysis's scale: **S** adds one feature to an existing mechanism, **M** touches both a
screen and saving, **L** spreads across several layers, and **XL** is a program of several pull requests. They
are estimates from the code's structure. **Review** marks an idea that falls under the high-risk list in
`CLAUDE.md` or extends the CSV preservation guarantee: its design needs human approval first.

### Practical: shorter CSV fixing, now

- **P1. Run saved steps on several files at once.** Choose a month's files together (one per branch, say); the
  same steps run on each file and each is saved. The steps feature becomes one action. M
- **P2. Value health check.** On opening, list the values that spreadsheet programs often turn into numbers or
  dates (leading zeros, `1-2`, more than 15 digits), spaces before or after a value, and invisible characters
  such as zero-width spaces. Structural problems (unclosed quotes, a different number of fields) and mixed line
  endings are already reported when a file opens, so this adds the level of values. It only reads, so it never
  touches the bytes. The screen names no other product
  ([`knowledge/decisions/ip-risk-policy.md`](../../knowledge/decisions/ip-risk-policy.md)). M
- **P3. Byte-length and allowed-character validation rules.** Import targets often say "up to 40 bytes,
  full-width counts as two" or "no half-width katakana or vendor-specific characters". Today the text-length
  rule counts characters (`src/core/workbook/data-validation.ts`), and characters the encoding cannot hold are
  reported only when saving (`src/core/csv/serializer.ts`). S–M
- **P4. Write dates, phone numbers and postal codes one way.** New Clean Up Values tools: Japanese era years to
  Western years, `2026/1/5` to `2026-01-05`, adding or removing hyphens. They can be saved as steps. S–M
- **P5. Remove blank rows, and looser duplicate matching.** The two items the row-deletion design deferred
  ([`csv-row-deletion.md`](csv-row-deletion.md), "Out of scope"): matching that ignores surrounding spaces,
  full-width and half-width, and letter case. S
- **P6. Export the list of edited cells.** Write the before-and-after list to a CSV file or print it, so a
  manager or an auditor can sign it off. Today it can only be viewed. S
- **P7. Split and join CSV files.** Split every N rows (for an import target's row limit) or by a column's
  value, and append files of the same shape. The source file never changes. M
- **P8. Look up columns from another CSV.** Choose a key column to bring unit prices or names in from a master
  file. SQL `JOIN` already does this for people who write SQL; this is for people who do not. M when the result
  goes to a new sheet.
- **P9. Insert, delete and split columns in a plain CSV.** These still ask to convert the file to a
  spreadsheet first. Extending the preservation guarantee to columns is the next memo that the row-deletion
  design names. It is the foundation for P8 and A1. L, review.

### Innovative: what other tools do not offer

- **I1. Remember a file's shape and offer its steps.** Opening a CSV whose headings match saved steps asks
  "Run the steps from last time?". Together with opening files from the desktop, a monthly job becomes a
  double-click and two more clicks. S–M
- **I2. Build steps from examples.** Fix two or three cells by hand; the app proposes the same fix for the
  whole column and saves it as a step. Flash Fill fills values but leaves nothing to reuse. M–L
- **I3. Build validation from an import specification.** Paste the field table from a target system's CSV
  specification (name, digits, required or not, type) to get validation rules and a first draft of steps. A
  plain table reader is enough; no AI. M
- **I4. Recognise what a column holds and suggest fixes.** "This column looks like postal codes. 12 rows are
  not seven digits. Pad them with zeros?" Fixed rules decide, not AI. M
- **I5. A copy with personal data masked.** Find the columns of names, phone numbers, e-mail addresses and long
  ID numbers, and replace their values with dummies of the same shape, so a vendor or a support desk can see
  the shape of the file that causes trouble. Personal data: review. M
- **I6. A proof that the file was not broken.** On saving, one page with the hashes of the original file and
  the saved file and the list of edited cells, which anyone can later check against the two files. Close to
  cryptography: review. M
- **I7. A portable HTML report.** Export a pivot table or a filtered result as one HTML file that can only sort
  and filter and opens without a network. M

### Ambitious: pillars to compete on

- **A1. Automate the whole monthly CSV job ("flows").** Extend steps to cleaning up, validating, matching
  against a master file, summarising and writing in the import target's format, kept in one file and run every
  month. None of the products in the competitive research of 2026-12-10 runs such a flow in a browser, without
  a network, while keeping the original bytes. It gives people a reason to open the app every month. XL. Builds
  on P1, P8, P9 and I1.
- **A2. Open and fix CSV files of several gigabytes.** Read only what is on the screen. The save already writes
  edited fields over the original bytes, so it can stream the original and replace only the edited ranges.
  This enters the large-file ground where EmEditor and Tablecruncher are strong, with no installation. XL,
  review (WASM codecs and the save core).

  Feasibility, checked in the code on 2026-12-15: possible as a separate large-file mode, not by stretching
  today's path. Today the whole file is read into memory (`src/app/file-access.ts`), and the WASM parser builds
  an index of 28 bytes per field with 32-bit offsets (`wasm/src/csv.rs`), so a file over 4 GiB cannot be
  represented, and WASM memory stops at 4 GiB. The open-size setting allows 512 MiB by default and 2 GiB at
  most (`src/app/settings.ts`); the practical ceiling is estimated at a few hundred MB, depending on the number
  of fields (not measured). The large-file mode would read ranges with `File.slice` after one streaming pass
  that records the byte offset of every 1,000th record; keep edits and deletions keyed by record index, as
  today; save by streaming the original's slices and the edited bytes (`createWritable` in Chrome and Edge, a
  download of a `Blob` built from slices elsewhere); and search and filter by streaming, with progress and a
  cancel button. The hard parts: the grid assumes it can read any cell at once; the parser must carry quote
  and multi-byte state across chunk boundaries (WASM, review); formulas, SQL, pivot tables, RSF conversion and
  version history stay out of the mode; and whether Firefox and Safari save a `Blob` of file slices without
  holding it in memory has to be tried. First step: measure the streaming pass and the slice-based save on 1 GB
  and 5 GB files in Chrome, Firefox and Safari.

- **A3. Fixed-width files as tables.** Show bank transfer files in the Zengin format, or a legacy system's
  fixed-width files, as a table from a column-position definition, and rewrite only the bytes of the edited
  fields. Fixed-width fields are counted in bytes, so keeping bytes is the whole value. Few if any browser tools
  handle these files (an estimate). Supporting a public format must not read as a partnership with any bank.
  L, review (a new format in the save path).
- **A4. Japanese name matching and address normalisation.** Find variants such as `(株)ＡＢＣ` and
  `株式会社ABC`, and address variants in 丁目, 番地 and kanji numerals, and propose merges; flag postal codes
  that do not match the address. People import Japan Post's postal code data from its site themselves; the app
  ships no dictionary until the data's terms are checked. Strong for accounting and e-commerce staff with
  customer lists, where tools made abroad are weak. L
- **A5. Validate against public CSV specifications.** Ship the Digital Agency's
  [municipal standard open data set](https://www.digital.go.jp/resources/open_data/municipal-standard-data-set-test)
  field definitions (published under PDL 1.0) as validation templates, so municipal staff can check a CSV
  before publishing it. Reading and writing CSVW and Frictionless Table Schema would reach developers and data
  teams too. It suits municipalities whose PCs are cut off from the internet. M–L
- **A6. Approval without a server ("correction slips").** The person who edits exports a slip that holds only
  the edited cells and the original file's hash. The reviewer opens the original and the slip, reviews the
  differences, approves and applies them; a slip never applies to a different file. This keeps the decision
  not to build co-editing and still leaves a record that two people checked. L, review (hashes). Builds on P6
  and I6.
- **A7. An organisation build.** Let IT staff produce a ZIP with fixed settings: CSV files are never converted
  to spreadsheets, the list of edited cells is always shown before saving, the default encoding is set. With
  the IT review page, it lets them decide to roll it out with those settings. M–L, review (distribution).
- **A8. Bring AI back to choose operations only.** As the freeze record suggests, the model only understands
  the request; the app does the arithmetic and the changes as steps. "Pad the postal codes to seven digits and
  remove duplicates" becomes steps, shown in full before they run. Chrome's built-in
  [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) (Gemini Nano, downloaded by the browser itself,
  desktop Chrome only) would spare the app from shipping a model, in the hosted build only. Bring it back only
  after a model passes the record's ten-request evaluation on real devices. L, review (CSP, privacy policy and
  the model's terms).

### Recommended order

1. P1, P2 and I1 first. None of them changes the RSF format, and all build on steps and on opening files from
   the desktop.
2. The design memo for P9 next, since it opens the way to P8 and A1.
3. A1 as the ambitious pillar: it gives people a reason to open the app every month and grows the steps
   feature already built.

### How this list was made

Checked in the code: the command catalog (`src/app/commands/catalog/`), `CHANGELOG.md`, the function registry,
the validation rules, the CSV serializer, the SQL keywords, how a file is read and the WASM parser's index (for A2). Checked on the web on 2026-12-15: the municipal
standard open data set page and the Prompt API documentation (check the API's shipping status again before
starting A8). What is said about competitors comes from the competitive research of 2026-12-10, which is kept
outside this repository. The sizes, and the claim that few browser tools handle fixed-width files, are
estimates. No users were interviewed.

## 日本語

### 前提

v0.10.11 と、2026-12-15 時点で未リリースの変更を含む `main` をもとに書きました。すでにある機能は除いています。値を整える道具（v0.10.5）、CSV のままの行の削除、重複行の削除、手順の保存と実行（v0.10.8）、変更したセルの一覧と、デスクトップから直接開く機能（v0.10.4）です。2026-11-14 の機能ギャップ分析（このリポジトリの外にあります）で挙げた項目も除いています。日付の表示形式、条件付き書式の保存、関数の追加、結合セル、名前付き範囲、行と列の非表示、ハイパーリンク、印刷のヘッダーとフッター、XLSX の数式と書式です。

ブラウザで動く AI アシスタントは、v0.10.11 で凍結しました（[`knowledge/decisions/ai-assistant-frozen.md`](../../knowledge/decisions/ai-assistant-frozen.md)）。AI を使う案は A8 だけで、この記録にある再検討の条件に沿っています。

規模はギャップ分析と同じ目安です。**S** は既存の仕組みに 1 機能を足す規模、**M** は画面と保存の両方に触れる規模、**L** は複数の層に広がる規模、**XL** は複数の PR に分けて進める規模です。どれもコードの構造から見た見積もりです。**要レビュー** は、`CLAUDE.md` の高リスクの一覧に当たる案か、CSV の保持の保証を広げる案です。先に設計を人が承認する必要があります。

### 実用的な案（CSV を直す作業を、今すぐ短くする）

- **P1. 保存した手順を、複数のファイルにまとめて実行する。** 支店別などの CSV をまとめて選ぶと、同じ手順をそれぞれに当てて、保存まで済ませます。手順の機能が 1 回の操作で終わるようになります。M
- **P2. 値の健康診断。** 開いた時点で、表計算ソフトで数値や日付に化けやすい値（0 で始まる値、`1-2`、15 桁を超える数字）、前後に空白のある値、ゼロ幅スペースのような見えない文字を一覧にします。構造の問題（閉じていない引用符、列の数のずれ）と改行コードの混在は、すでに開くときに知らせているので、値の段階の診断を足す案です。読むだけなので、バイトには触れません。画面にほかの製品の名前は出しません（[`knowledge/decisions/ip-risk-policy.md`](../../knowledge/decisions/ip-risk-policy.md)）。M
- **P3. 入力規則に「バイト数」と「使える文字」を足す。** 取り込み先には「全角は 2、半角は 1 と数えて 40 バイトまで」や「半角カナと機種依存文字は使えない」という決まりがよくあります。今の文字数の規則は文字単位で数えます（`src/core/workbook/data-validation.ts`）。文字コードで表せない文字は、保存のときに初めて知らされます（`src/core/csv/serializer.ts`）。S〜M
- **P4. 日付・電話番号・郵便番号の書き方をそろえる。** 値を整える道具に、和暦から西暦への変換、`2026/1/5` を `2026-01-05` にする変換、ハイフンの付け外しを足します。手順にも保存できます。S〜M
- **P5. 空の行の削除と、表記の違いを無視した重複判定。** 行の削除の設計（[`csv-row-deletion.md`](csv-row-deletion.md) の「Out of scope」）で後回しにした 2 つです。重複の判定では、前後の空白、全角と半角、大文字と小文字の違いを無視して比べます。S
- **P6. 変更したセルの一覧を書き出す。** 変更前と変更後の一覧を CSV で書き出したり印刷したりして、上司や監査の担当者に確認してもらえるようにします。今は画面で見るだけです。S
- **P7. CSV の分割と連結。** 取り込み先の件数の上限に合わせて N 行ごとに分ける、列の値ごとに分ける、同じ形の CSV を縦につなぐ、の 3 つです。元のファイルは変えません。M
- **P8. 別の CSV から列を引いてくる。** キーの列を選ぶだけで、マスタから単価や名前を引いてきます。今も SQL の `JOIN` でできますが、これは SQL を書かない人のための機能です。結果を新しいシートに出す形なら M です。
- **P9. CSV のまま列を足す・消す・分ける。** 今は、先にスプレッドシートへの変換を求められる操作です。保持の保証を列に広げる話で、行の削除の設計が「次のメモ」に挙げています。P8 と A1 の土台になります。L、要レビュー。

### 革新的な案（ほかの道具にない体験）

- **I1. ファイルの形を覚えて、手順を出す。** 保存した手順と見出しが同じ CSV を開くと、「前回の手順を実行しますか」と尋ねます。デスクトップから直接開く機能と組み合わせると、月次の作業がダブルクリックと、あと 2 回のクリックで終わります。S〜M
- **I2. 直した例から手順を作る。** 2〜3 個のセルを手で直すと、同じ直し方を列全体に提案し、手順として保存できます。フラッシュフィルは値を埋めるだけで、使い回せるものは残りません。M〜L
- **I3. 取り込み先の仕様書から検査を作る。** 取り込み先の CSV 仕様書にある項目の表（項目名、桁数、必須かどうか、型）を貼り付けると、入力規則と手順の下書きができます。表を読み取るだけで作れるので、AI は使いません。M
- **I4. 列の中身から種類を見分けて、直し方を提案する。** 「この列は郵便番号のようです。7 桁でない行が 12 件あります。ゼロ埋めしますか」のように提案します。決まった規則で見分け、AI は使いません。M
- **I5. 個人情報を伏せたコピーを作る。** 氏名、電話番号、メールアドレス、長い番号などの列を見つけ、形だけ同じダミーの値に置き換えます。業者やサポートの窓口に、困っているファイルの形だけを渡せます。個人情報に関わるので要レビュー。M
- **I6. 壊していないことを証明する。** 保存のときに、元のファイルと保存したファイルのハッシュ値と、変更したセルの一覧を 1 枚にまとめます。あとから誰でも、2 つのファイルと照らし合わせて確かめられます。暗号に近い領域なので要レビュー。M
- **I7. 持ち運べる HTML レポート。** ピボットテーブルや絞り込みの結果を、並べ替えと絞り込みだけができる 1 つの HTML ファイルとして書き出します。ネットにつながずに開けます。M

### 野心的な案（競争力の柱になる）

- **A1. 月次の CSV 作業を丸ごと自動化する「流れ」。** 手順でできることを、整える、検査する、マスタと突き合わせる、集計する、取り込み先の形で書き出す、まで広げます。1 つのファイルにまとめ、毎月そのまま流せるようにします。2026-12-10 の競合調査に出てきた製品には、ブラウザだけで、通信せず、元のバイトを保ったまま流せるものはありませんでした。毎月アプリを開く理由になります。XL。土台は P1、P8、P9、I1 です。
- **A2. 数 GB の CSV をそのまま開いて直す。** ファイル全体は読み込まず、画面に見えている部分だけを読みます。保存はすでに、元のバイトの上に編集したフィールドだけを書く仕組みなので、元のバイトを流しながら、直したところだけを差し替える形にできます。EmEditor や Tablecruncher が強い大容量の領域に、インストールなしで入っていけます。XL、要レビュー（WASM のコーデックと保存の中核に触れます）。

  実現できるか（2026-12-15 にコードで確認）：今の作りを伸ばすのではなく、大きなファイル専用のモードを別に作る形なら実現できます。今は、開くときにファイル全体をメモリに読み込み（`src/app/file-access.ts`）、WASM の解析器が 1 フィールドあたり 28 バイトの位置の表を、32 ビットのオフセットで作ります（`wasm/src/csv.rs`）。そのため 4 GiB を超えるファイルは表せず、WASM のメモリも 4 GiB が上限です。開ける大きさの設定は既定が 512 MiB、最大が 2 GiB（`src/app/settings.ts`）ですが、実際の上限は列数しだいで数百 MB と見ています（見積もりで、計測はしていません）。大きなファイル専用のモードでは、最初に 1 回だけ流し読みして 1,000 行ごとのバイト位置を覚え、画面に出す範囲だけを `File.slice` で読みます。編集と行の削除は、今と同じく何番目の行かで覚えます。保存は、元のファイルの切れ端と直したバイトを流し書きします（Chrome と Edge では `createWritable`、ほかのブラウザでは切れ端を並べた `Blob` をダウンロード）。検索と絞り込みはファイル全体を流し読みし、進み具合と中止ボタンを出します。難しいのは次の点です。表の画面が、どのセルもすぐ読める前提で作られていること。読む範囲の境目で、引用符の状態と 2 バイト文字を引き継ぐよう、WASM の解析器に手を入れること（要レビュー）。数式、SQL、ピボットテーブル、RSF への変換、版の履歴は、このモードでは使えないこと。Firefox と Safari で、切れ端を並べた `Blob` をメモリに載せずに保存できるかは、試さないと分からないこと。最初の一歩は、1 GB と 5 GB のファイルで、流し読みと切れ端による保存を Chrome、Firefox、Safari で計測することです。

- **A3. 固定長ファイルを表として開いて直す。** 銀行の総合振込に使う全銀協のフォーマットや、古い業務システムの固定長ファイルを、桁位置の定義に沿って表で見せ、直したフィールドのバイトだけを書き換えます。固定長は桁をバイト数で数えるので、バイトを保つことがそのまま価値になります。ブラウザで扱える道具は、ほとんどないと見ています（推測）。公開されている形式に対応するだけで、銀行との提携のように見せてはいけません。L、要レビュー（保存の経路に新しい形式が入ります）。
- **A4. 日本語の名寄せと住所の正規化。** `(株)ＡＢＣ` と `株式会社ABC` のような会社名のゆれや、丁目、番地、漢数字の表記ゆれを見つけて、まとめる候補を出します。郵便番号と住所の食い違いも見つけます。郵便番号のデータは、利用者が日本郵便のサイトから取り込む形にし、規約を確かめるまでアプリには同梱しません。顧客リストを扱う経理や EC の担当者に効き、海外製の道具が弱いところです。L
- **A5. 公的な CSV 仕様で検査する。** デジタル庁の[自治体標準オープンデータセット](https://www.digital.go.jp/resources/open_data/municipal-standard-data-set-test)の項目定義（PDL1.0 で公開）を、検査のひな形として入れます。自治体の担当者が、公開する前の CSV をその場で確かめられます。CSVW や Frictionless の Table Schema を読み書きできるようにすれば、開発者やデータ担当者にも届きます。ネットから切り離した端末が多い自治体に向いています。M〜L
- **A6. サーバーを使わない承認（修正票）。** 直した人は、変えたセルと元のファイルのハッシュ値だけを収めた修正票を書き出します。確かめる人は、元のファイルと修正票を開いて差分を見て、承認してから当てます。修正票は、別のファイルには当たりません。共同編集はしないという方針を守ったまま、2 人で確かめた記録を残せます。L、要レビュー（ハッシュ値を扱います）。土台は P6 と I6 です。
- **A7. 組織向けの配布版。** 情シスが、設定を固定した ZIP を作れるようにします。たとえば、CSV をスプレッドシートに変換させない、保存の前に変更したセルの一覧を必ず見せる、既定の文字コードを決める、といった設定です。導入審査のページと合わせて、「この設定で配る」と決める材料になります。M〜L、要レビュー（配布の仕組みに触れます）。
- **A8. AI を、操作を選ぶだけの役割で戻す。** 凍結の記録が勧めるとおり、モデルには依頼の言葉を理解させるだけにし、計算と変更はアプリが手順として行います。「郵便番号を 7 桁にそろえて、重複を消して」と書くと手順に変わり、実行する前にすべて見せます。Chrome に内蔵された [Prompt API](https://developer.chrome.com/docs/ai/prompt-api)（Gemini Nano。モデルはブラウザ自身が取得し、使えるのはパソコン版の Chrome だけ）を使えば、アプリがモデルを配らずに済みます。対象はホスト版だけです。記録にある 10 問の評価を実機で通るモデルが見つかってから戻します。L、要レビュー（CSP、プライバシーポリシー、モデルの規約）。

### おすすめの順番

1. 最初は P1、P2、I1。どれも RSF の形式を変えずに済み、手順の機能と、デスクトップから直接開く機能の上に作れます。
2. 次に P9 の設計メモ。P8 と A1 への道を開きます。
3. 野心的な柱には A1。毎月アプリを開く理由になり、ここまで作ってきた手順の機能をそのまま伸ばせます。

### この一覧の作り方

コードで確かめたこと：コマンドの一覧（`src/app/commands/catalog/`）、`CHANGELOG.md`、関数の登録、入力規則、CSV の保存処理、SQL のキーワード、ファイルの読み込み方と WASM の解析器の位置の表（A2 のため）。2026-12-15 に Web で確かめたこと：自治体標準オープンデータセットのページと、Prompt API の資料（A8 に着手する前に、API の提供状況をもう一度確かめてください）。競合についての記述は、このリポジトリの外にある 2026-12-10 の競合調査によります。規模と、固定長を扱えるブラウザの道具がほとんどないという見立ては推測です。利用者への聞き取りはしていません。
