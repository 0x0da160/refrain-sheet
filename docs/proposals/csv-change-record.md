# Change records for CSV files — design memo / CSV の変更票 — 設計メモ

**Status: approved by the maintainer on 2026-12-16, with every recommended choice below. It is stage 4 of the
feature review of 2026-12-15 (pillar 3, "proof of the change") and builds on Export List as CSV (#909), Check
Import (`docs/proposals/csv-check-sheets.md`) and saved steps (`docs/proposals/csv-steps.md`). A SHA-256 hash is
close to cryptography, which `CLAUDE.md` lists as a high-risk area; this memo was the design review asked for
before any code. Built in the pull requests listed under "Pull requests after approval".**

**状態：2026-12-16 にメンテナーが承認（下の「承認してほしいこと」はすべておすすめどおり）。2026-12-15 の機能の
見直しの段階 4（柱 3「変更の証明」）で、変更一覧の書き出し（#909）、取り込み前の検品（`docs/proposals/csv-check-sheets.md`）、
保存した手順（`docs/proposals/csv-steps.md`）の上に作ります。SHA-256 のハッシュ値は暗号に近く、`CLAUDE.md` では
高リスクの領域にあたります。このメモが、コードを書く前の設計のレビューです。「承認後の PR の分け方」の PR で作ります。**

## English

### Why

A person fixes a CSV file and someone else checks it before it is imported: a manager, an auditor, or the
colleague who imports it. Today the checker is told what changed by word of mouth or a screenshot, or opens both
files side by side. Refrain Sheet already knows exactly what a save changes, since it rewrites only the edited
fields and drops only the deleted rows (`src/core/csv/save-preview.ts`). Export List as CSV (#909) hands over
that list, but nothing ties the list to the two files: the checker cannot tell that the file in hand is the one
the list describes.

A change record (変更票) is one HTML file that does. It lists the changes and holds the SHA-256 hash of the file
before and after the save. The checker opens it in any browser without a network, drops the files on it, and
sees on the spot whether each is the file before or the file after. No server, no account, no shared editing:
the strengths "never break" and "never send out" combined.

**The value is not confirmed.** The research of 2026-12-16 (see `csv-check-sheets.md`) found that who checks a
file after the import is mostly assumed. The recommendation below is therefore the smallest version that a
checker can use, in two pull requests, with nothing that later versions must keep beyond the file format.

### Decisions to approve

Each has the recommended choice first.

1. **One HTML file, readable without scripts.** `<name>.change.html`. The tables are written into the HTML
   when the record is made, so the record reads and prints with scripts off and in any browser; a small script
   only checks dropped files. _Alternative:_ a JSON file opened in Refrain Sheet. Rejected: the checker may not
   use the app, and a record that opens anywhere is the point.
2. **What it holds.**
   - The file's name; when the record was made (local time, with the offset); the app's version.
   - Before and after: SHA-256, size in bytes, encoding, BOM, line endings, number of rows.
   - Each edited cell: row, column letter, heading (when row 1 holds headings), value before and after.
   - Each deleted row: its row number in the file before, and its values.
   - The steps run on the file since it was opened, by name and tool (`src/app/csv-step-log.ts`), when any.
   - The Check Import result when the panel showed one for this file as it was saved: the check sheet's name,
     the rules it breaks and the failing cells, or "meets every rule".
   - A note the maker types (who, why, a ticket number). Optional.
3. **Made only with the save that it describes.** In the edited-cells list (the status bar's count), a new
   button **Save and Make Change Record…** asks for the note and whether to leave out the values (decision 6),
   saves the file as File > Save does (encoding, BOM and line endings kept), and then writes the record with the
   save picker or as a download. The "before" hash is of the bytes as opened or last saved; the "after" hash is
   of the bytes the save wrote, read back from the new baseline. A record that is never followed by its save
   cannot exist, so its "after" always names a file on disk. Not for a new file never saved (there is no
   "before"), and not for RSF workbooks. _Alternative:_ make a record of what a save would write, without
   saving. Rejected: a later save with other options would not match the record.
4. **Checking dropped files with the browser's WebCrypto.** The record's script hashes each dropped or chosen
   file with `crypto.subtle.digest('SHA-256', …)` and says, per file, "the file before", "the file after" or
   "neither", with the hash it got. Files are read only in the page. Where the browser gives no `crypto.subtle`,
   it says it cannot check there and shows the hashes to compare by hand (for example with `certutil` or
   `shasum`).
5. **The HTML is locked down.** A `Content-Security-Policy` meta tag allows nothing but the record's own script
   and style, by their hashes: `default-src 'none'`, no `connect-src`, `form-action 'none'`, `base-uri 'none'`.
   Every value goes through one HTML escape function in `src/core/` (it is never written as markup), and the
   data the script needs is a `<script type="application/json">` block with `<` written as `\u003c`, so no
   value can end it. Tests feed hostile values (`</script>`, `<img onerror>`, quotes, NUL, lone surrogates,
   right-to-left marks) and check that the HTML parses to the same text and that the CSP's hashes match.
6. **Values are private data.** The record holds changed values and whole deleted rows, so it needs the same
   care as the CSV file; the dialog says so before writing it. **Leave out the values** writes positions,
   counts and hashes only; the hashes still prove which files they are.
7. **What it does not prove.** A hash shows that two files are the same bytes; it does not show who made the
   record, since anyone can edit the HTML and its hashes. The record and the help say so: the proof holds when
   the checker has the file before from their own copy, or gets the record and the file by different routes.
   No signatures: they need keys, which are secrets, and are out of scope.
8. **A versioned format inside.** The JSON block is `type: "refrain-sheet.change-record"`, `version: 1`, read
   as strictly as steps and check sheets when the app reads it (stage 5). The HTML around it may change between
   versions; the JSON may not without a new version.
9. **Limits.** Up to 100,000 edited cells and deleted rows in all; above that the button says the change is too
   large for a record and offers Export List as CSV. A record over 20 MB is not written.
10. **Not done:** applying a record to the file before (stage 5, its own memo), signatures, sending the record
    anywhere, records for RSF workbooks, and records for two files not edited in the app (Data > Compare covers
    that). Both editions get the button, since the edited-cells list is in the CSV-only edition too.

### File sketch

```html
<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'sha256-…';
  style-src 'sha256-…'; form-action 'none'; base-uri 'none'"
    />
    <title>変更票: members.csv</title>
    <style>
      /* fixed, hashed */
    </style>
  </head>
  <body>
    <h1>変更票: members.csv</h1>
    <table>
      <!-- before / after: SHA-256, bytes, encoding, BOM, line endings, rows -->
    </table>
    <section><!-- check files: drop zone and results, filled by the script --></section>
    <table>
      <!-- edited cells: row, column, heading, before, after (escaped text) -->
    </table>
    <table>
      <!-- deleted rows -->
    </table>
    <script type="application/json" id="change-record">
      {"type":"refrain-sheet.change-record","version":1,"file":"members.csv","made":"2026-12-16T17:40:00+09:00",
       "app":"0.10.19","before":{"sha256":"…","bytes":10240,"encoding":"shift_jis","bom":false,"lineEndings":"crlf",
       "rows":120},"after":{…},"cells":[{"row":4,"col":1,"heading":"氏名","before":" 山田 ","after":"山田"}],
       "deletedRows":[{"row":9,"values":["…"]}],"steps":[…],"check":{"sheet":"…","rules":0,"cells":0},"note":"…"}
    </script>
    <script>
      /* fixed, hashed: reads the JSON, hashes dropped files, writes results as text */
    </script>
  </body>
</html>
```

The record's language is the app's language when it is made; the checker's browser needs nothing else.

### Pull requests after approval

| #   | Contents                                                                                  | Changelog  |
| --- | ----------------------------------------------------------------------------------------- | ---------- |
| 1   | The record (core): the model, the JSON, the HTML with its escape, CSP and verifier, tests | not needed |
| 2   | Save and Make Change Record… in the edited-cells list: the dialog, the save, steps, check | entry      |

How to tell it helps, since the app has no telemetry: watch for Issues or questions about the record, and ask
the requester's colleagues who check files whether they would open one. If nobody does, stage 5 stays unbuilt.

## 日本語

### なぜ作るか

CSV ファイルを直した人とは別の人が、取り込む前にそれを確かめることがあります。上司、監査の担当者、取り込みを担当する
同僚です。今は、何を変えたかを口頭やスクリーンショットで伝えるか、確かめる人が 2 つのファイルを並べて見ています。
Refrain Sheet は、保存で何が変わるかを正確に知っています。変えたフィールドだけを書き直し、削除した行だけを外すから
です（`src/core/csv/save-preview.ts`）。変更一覧の書き出し（#909）でその一覧は渡せますが、一覧と 2 つのファイルを
結びつけるものがありません。確かめる人には、手元のファイルが一覧の説明しているファイルかどうかがわかりません。

変更票は、それを結びつける 1 つの HTML ファイルです。変更の一覧と、保存の前と後のファイルの SHA-256 のハッシュ値を
持ちます。確かめる人はネットにつながずにどのブラウザでも開き、ファイルを落とすと、それぞれが保存の前のファイルか
後のファイルかがその場でわかります。サーバーもアカウントも共同編集も使いません。「壊さない」と「外に出さない」の
掛け合わせです。

**価値はまだ確かめていません。** 2026-12-16 の調査（`csv-check-sheets.md`）では、取り込みの後に誰が確かめるかは
想定が中心でした。そのため下のおすすめは、確かめる人が使える最小の形で、PR は 2 本です。後の版が引き継ぐ必要が
あるのは、ファイルの形式だけです。

### 承認してほしいこと

それぞれ、おすすめを先に書きます。

1. **1 つの HTML ファイルにし、スクリプトなしでも読める。** `<名前>.change.html` です。表は変更票を作るときに
   HTML に書き込むので、スクリプトを止めていても、どのブラウザでも読めて印刷できます。小さなスクリプトは、落とした
   ファイルを確かめるだけに使います。_代わりの案:_ Refrain Sheet で開く JSON ファイル。確かめる人がこのアプリを
   使うとは限らず、どこでも開けることが肝心なので採りません。
2. **中に入れるもの。**
   - ファイルの名前、変更票を作った日時（時差つきの現地時刻）、アプリの版。
   - 保存の前と後のそれぞれの SHA-256、バイト数、文字コード、BOM、改行コード、行数。
   - 変えたセルごとに、行、列の記号、見出し（1 行目が見出しのとき）、前と後の値。
   - 削除した行ごとに、保存の前のファイルでの行番号と、その値。
   - 開いてからこのファイルに実行した手順の名前と道具（`src/app/csv-step-log.ts`）。あるときだけ。
   - 保存した状態のこのファイルに「取り込み前の検品」の結果が出ていれば、その結果。検品表の名前、満たさない決まり
     と外れたセル、または「すべての決まりを満たしています」。
   - 作った人が入力するメモ（誰が、なぜ、問い合わせの番号など）。省略できます。
3. **変更票は、それが説明する保存と一緒にだけ作る。** 変更したセルの一覧（ステータスバーの件数から開く）に、
   新しく「保存して変更票を作る…」ボタンを足します。メモと、値を入れないか（決定 6）を尋ね、「保存」と同じように
   ファイルを保存し（文字コード、BOM、改行コードはそのまま）、続けて変更票を保存ダイアログかダウンロードで書き出し
   ます。「前」のハッシュ値は開いたとき（または前回保存したとき）のバイト列から、「後」のハッシュ値は保存で書いた
   バイト列（新しい基準として読み直したもの）から求めます。保存を伴わない変更票は作れないので、「後」はいつも
   ディスク上のファイルを指します。一度も保存していない新しいファイル（「前」がない）と RSF のブックでは使えません。
   _代わりの案:_ 保存せずに、保存したら書かれる内容の変更票を作る。後で別の設定で保存すると一致しなくなるので
   採りません。
4. **落としたファイルは、ブラウザの WebCrypto で確かめる。** 変更票のスクリプトは、落とした（または選んだ）
   ファイルを `crypto.subtle.digest('SHA-256', …)` で計算し、ファイルごとに「保存の前のファイル」「保存の後の
   ファイル」「どちらでもない」と、求めたハッシュ値を示します。ファイルはページの中で読むだけです。ブラウザに
   `crypto.subtle` がないときは、ここでは確かめられないと伝え、手で比べられるようにハッシュ値を示します（たとえば
   `certutil` や `shasum`）。
5. **HTML は締めておく。** `Content-Security-Policy` の meta タグで、変更票自身のスクリプトとスタイル（ハッシュ値で
   指定）以外を何も許しません。`default-src 'none'`、`connect-src` なし、`form-action 'none'`、`base-uri 'none'`
   です。値はすべて `src/core/` の 1 つの HTML エスケープ関数を通し、マークアップとしては書きません。スクリプトが
   使うデータは `<script type="application/json">` に入れ、`<` を `\u003c` と書くので、値でブロックが閉じることは
   ありません。テストでは悪意のある値（`</script>`、`<img onerror>`、引用符、NUL、対になっていないサロゲート、
   右から左の記号）を入れ、HTML を読み直すと同じ文字になることと、CSP のハッシュ値が合うことを確かめます。
6. **値は個人のデータになりうる。** 変更票には変えた値と削除した行がまるごと入るので、CSV ファイルと同じ扱いが
   要ります。書き出す前にダイアログでそう伝えます。「値を入れない」を選ぶと、位置、件数、ハッシュ値だけを書きます。
   ハッシュ値で、どのファイルかは確かめられます。
7. **証明しないこと。** ハッシュ値でわかるのは 2 つのファイルが同じバイト列かどうかで、誰が変更票を作ったかでは
   ありません。HTML もハッシュ値も誰でも書き換えられます。変更票とヘルプにそう書きます。証明になるのは、確かめる人が
   保存の前のファイルを自分の手元に持っているときか、変更票とファイルを別の経路で受け取ったときです。署名は鍵、
   つまり秘密の情報が要るので、範囲の外とします。
8. **中身の形式には版番号を付ける。** JSON のブロックは `type: "refrain-sheet.change-record"`、`version: 1` で、
   アプリが読むとき（段階 5）は手順や検品表と同じく厳密に読みます。周りの HTML は版の間で変えてもかまいませんが、
   JSON は新しい版にしない限り変えません。
9. **上限。** 変えたセルと削除した行は合わせて 100,000 件まで。超えるときは、変更票には大きすぎると伝え、変更一覧の
   書き出しを勧めます。20 MB を超える変更票は書き出しません。
10. **やらないこと:** 変更票を保存の前のファイルに当てること（段階 5、別のメモ）、署名、変更票をどこかへ送ること、
    RSF のブックの変更票、このアプリで編集していない 2 つのファイルの変更票（「データ > 比較」で足ります）。
    変更したセルの一覧は CSV 専用版にもあるので、ボタンはどちらの版にも足します。

### ファイルの形の案

英語の節の「File sketch」のとおりです。変更票の言葉は、作ったときのアプリの言語にします。確かめる人のブラウザには、
ほかに何も要りません。

### 承認後の PR の分け方

| #   | 中身                                                                              | 変更履歴 |
| --- | --------------------------------------------------------------------------------- | -------- |
| 1   | 変更票の中核: 型、JSON、エスケープと CSP と確かめるスクリプトを含む HTML、テスト  | 不要     |
| 2   | 変更したセルの一覧に「保存して変更票を作る…」: ダイアログ、保存、手順、検品の結果 | 記載     |

このアプリは利用状況を集めないので、役に立つかは、変更票についての Issue や問い合わせを見ることと、依頼者の周りで
ファイルを確かめる人に、開いてみたいかを聞くことで確かめます。誰も使わなければ、段階 5 は作りません。
