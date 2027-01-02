# Changelog

All notable user-visible changes to Refrain Sheet are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/) (see
[CONTRIBUTING.md](CONTRIBUTING.md)).

## Maintaining this file

Add an entry under **Unreleased** as part of any pull request that changes
user-visible behavior (bug fixes, features, performance, or other changes a
user would notice). Purely internal changes (CI, tests, refactors, tooling,
repository-meta issues with no user-visible effect) do not need an entry.

The app shows this file under Help > Release Notes, so write each entry in
both languages: the English text, and right under it, indented by two spaces,
`- ja: ` and the same text in Japanese. An entry with points under it has the
Japanese line before the points, and one for each point. How to word an entry is in
[the writing rules](knowledge/ui/ui-writing-and-wording.md) §5.5. A test
(`tests/tooling/release-notes.test.ts`) fails while an entry has none. The
hosted app goes online with every merge, before the version number goes up, so
it shows the entries under `Unreleased` first, and puts a `+` behind its
version. Both end with the release, which files the entries under its number.

Releases file those entries automatically: `npm run release` (and therefore
the manual release workflow, which runs it) moves everything
under `Unreleased` into a new `## [X.Y.Z] - date` section inside the release
commit itself, leaving a fresh, empty `Unreleased` above it
(`scripts/release/changelog.mjs`). A release that only contained internal changes
has nothing to file and gets no section. If a release was ever cut without
that step, `node scripts/release/changelog.mjs sync` files the pending
entries under the current, already-tagged version.

This file keeps only the current minor series. The release commit that
starts a new minor series moves the previous series' sections, unchanged,
into `docs/changelog/<MAJOR.MINOR>.md` (see "Older versions" at the end);
`node scripts/release/changelog.mjs archive` does the same by hand. The archived sections from 0.7.30 to 0.8.7
were cut after the fact, from the `Unreleased` section as it stood at each
release tag, and earlier ones were reconstructed from the merged pull
request and tag history — a best-effort backfill rather than something
written at release time. For v0.1.0 through v0.6.1, the archives cover every
tag, including the distribution-only v0.2.3. Dates are the tagged commits'
committer dates in their recorded time zones. Each version links to the initial
source or the changes since the preceding tag; early commits with no useful
message were checked against the code, tests and documentation at each tag.

CI enforces the per-pull-request half: a pull request that changes `src/` or
`wasm/src/` fails unless it also changes this file. Because "touched `src/`"
is only an approximation of "a user would notice", the gate can be waived —
put `Changelog: not-needed` in the pull request description when the change
really is internal, rather than inventing an entry to satisfy it.

## [Unreleased]

## [0.17.2] - 2027-01-02

### Added

- Set the encoding, BOM and line endings of a CSV or text file with **Apply** and go on working: **File > This File > Encoding & Line Endings…**, or the format in the status bar. The file is written that way at the next save. **Save with Options…** stays under **File > Export**.
  - ja: CSVやテキストファイルの文字コード・BOM・改行コードを、**「適用」** で決めて、保存せずに作業を続けられるようにしました。**「ファイル > このファイル > 文字コードと改行コード…」** か、ステータスバーの形式の表示から開けます。次に保存したときに、その形式で書き込みます。**「オプションを指定して保存…」** は **「ファイル > 書き出し」** に残しています。
- Right-clicking a text, JSON, YAML or Markdown sheet opens a menu with cut, copy, paste, find and what applies to that text. Shift+right-click opens the browser's own menu.
  - ja: テキスト・JSON・YAML・Markdownのシートを右クリックすると、切り取り・コピー・貼り付け・検索と、その文章で使える操作のメニューが開くようにしました。Shiftを押しながら右クリックすると、ブラウザのメニューが開きます。
- **Settings > Files** lists the recent files. There and in **Open Recent…**, one file can be taken out of the list, after a question.
  - ja: **「設定 > ファイル」** でも、最近使ったファイルの一覧を確認できるようにしました。ここでも **「最近使ったファイル…」** でも、確認のうえで1件ずつ一覧から消せます。

### Changed

- Turning JSON or YAML into a table is one button on its toolbar, **To Table…**, instead of a line above the text.
  - ja: JSONやYAMLを表に変換する操作は、本文の上の行をやめて、ツールバーの **「表に変換…」** にまとめました。
- Typing in a protected text, JSON, YAML or Markdown file asks whether to start editing, as a cell does.
  - ja: 保護されているテキスト・JSON・YAML・Markdownのファイルで文字を打つと、セルと同じように、編集を始めるかどうかを確かめるようにしました。
- Commands that do nothing in a text file, such as **Recalculate** and **Gridlines**, are off there and say why. Sheet folders are off in an XLSX workbook, which cannot hold them.
  - ja: **「再計算」** や **「目盛り線」** など、テキストファイルでは効かない操作を、理由を示して選べないようにしました。XLSXには保存できないシートフォルダも、XLSXのブックでは選べません。
- **Compare with Saved File** is in **Edit > Unsaved Changes**, with the commands that take edits back.
  - ja: **「保存済みのファイルと比較」** を、編集を元に戻す操作と同じ **「編集 > 未保存の変更」** に移しました。
- The recent files say that the date is when each was last opened or saved.
  - ja: 最近使ったファイルの日時が、最後に開くか保存したときのものだとわかるようにしました。

### Fixed

- On an iPhone or iPad, RSF files can be chosen in the file chooser, and files opened from the device are in the recent files. The browser there cannot open them again by itself, so picking one opens the file chooser.
  - ja: iPhoneとiPadで、RSFファイルをファイルの選択画面で選べるようにし、端末から開いたファイルも最近使ったファイルに表示するようにしました。ブラウザの制限で自動では開き直せないため、一覧で選ぶとファイルの選択画面が開きます。
- A button that opens a popover, a menu or a panel closes it when pressed again. On a phone, All Actions no longer covers the bar at the bottom.
  - ja: ポップアップ・メニュー・パネルを開くボタンをもう一度押すと、閉じるようにしました。スマートフォンの **「すべての操作」** の一覧が、下のバーを覆うこともなくなりました。
- On an iPhone, opening a dialog no longer shows a tooltip that nobody asked for, and the file tabs of the installed app are no longer blurred by the system.
  - ja: iPhoneでダイアログを開いたときに、不要なツールチップが出ないようにしました。ホーム画面に追加したアプリで、上部のファイルタブがぼやけて見える問題にも対応しました。

## [0.17.1] - 2027-01-02

### Added

- Turn a table into JSON and back. A JSON or YAML text that holds a table now has buttons above it, such as **To Table** and **To CSV**, and **Sheet > Convert to Another Format** turns the sheet in front into a spreadsheet, CSV, TSV, JSON, JSON Lines, YAML or Markdown. The result opens in a new tab; the original is not changed.
  - ja: 表とJSONを相互に変換できるようにしました。表にできるJSONやYAMLを開くと、上に **「表に変換」**・**「CSVに変換」** などのボタンが出ます。**「シート > 別の形式に変換」** では、前にあるシートをスプレッドシート、CSV、TSV、JSON、JSON Lines、YAML、Markdownに変換できます。結果は新しいタブで開き、元の内容は変わりません。
- RSF spreadsheets take in sheets of other formats. **File > Import > Add Sheet from a File…** adds CSV, TSV, JSON Lines, JSON, YAML, Markdown and text files as sheets, several at a time. Each sheet keeps the settings of its file, such as the encoding and the delimiter, and **File > Export > Save This Sheet as a File…** writes it as that format again. XLSX files are not included, because they are workbooks.
  - ja: RSFスプレッドシートに、ほかの形式のシートを取り込めるようにしました。**「ファイル > 読み込み > ファイルからシートを追加…」** から、CSV・TSV・JSON Lines・JSON・YAML・Markdown・テキストのファイルを、まとめてシートとして追加できます。シートごとに文字コードや区切り文字などの設定を保ち、**「ファイル > 書き出し > このシートを単独のファイルに保存…」** で、元の形式のファイルに保存できます。XLSXはブックなので対象外です。
- Choose what text too long for its cell does, cell by cell: overflow into the blank cells beside it, end with “…”, or wrap. It works on a range, whole rows and whole columns, from **Format > Alignment & Merging** and the right-click menu. The toolbar has a button to wrap, and **Customize Toolbar…** can add the other two. “…” can be kept in RSF spreadsheets only.
  - ja: セルに入りきらない文字を、はみ出す、省略する、折り返すのどれにするか、セルごとに選べるようにしました。範囲・行・列をまとめて変えることもできます。**「書式 > 配置・結合」** と右クリックのメニューから使えます。ツールバーには折り返しのボタンがあり、残りの2つは **「ツールバーを変更…」** で追加できます。省略の設定を保存できるのは、RSFスプレッドシートだけです。
- On files opened as CSV, the right alignment of numbers, of dates, and of the headers can each be turned off, in **View > Files Opened as CSV** or from the button beside the zoom.
  - ja: CSVのまま開いたファイルで、数値、日付、見出しの右寄せを、それぞれ切り替えられるようにしました。**「表示 > CSVのまま開いたファイル」** か、倍率の横のボタンから選べます。

### Changed

- The eight café samples tell a longer story. Change the daily goal in the sales sheet to compare a week of sales, or follow the missing umbrellas through the log and meeting notes.
  - ja: 喫茶店の見本を8形式すべてで増補しました。売上表で日別目標を変えて1週間の売上を比べたり、営業日誌と会議メモで忘れ傘の行方を追ったりできます。
- Workbooks opened as XLSX look the way the file says: its font and text size, gridlines and frozen rows and columns. Banded rows, the highlights, the colors by type and the sheet font do not apply to them.
  - ja: XLSXのまま開いたブックは、ファイルの設定どおりに表示するようにしました。フォントと文字の大きさ、枠線、固定した行と列は、ファイルのものを使います。しま模様の行、行と列の強調、種類の色分け、シートのフォントは効きません。
- The filter buttons in the header row of a CSV file can be turned on and off from the toolbar. Without them, columns fitted automatically get narrower.
  - ja: CSVの見出しのフィルターボタンを、ツールバーから切り替えられるようにしました。消すと、自動で合わせた列の幅も狭くなります。
- The first row of a CSV file stays in view on its own only when it looks like a header. It can still be frozen by hand.
  - ja: CSVの1行目は、見出しらしいときだけ、自動で固定するようにしました。手動での固定は、今までどおりできます。
- **File > Import** holds everything that reads files into a table. **Import JSON as Table…** moved there from the home screen, and the Open and New areas there are equally tall.
  - ja: ファイルを取り込む操作を **「ファイル > 読み込み」** にまとめました。ホーム画面の「JSONを表として読み込む…」も、ここに移しました。ホーム画面の「開く」と「新規作成」は、高さを揃えました。
- Long lists of results, such as the values other software would change, show 200 entries at a time, which uses less memory.
  - ja: 「ほかのソフトで変わる値」などの長い一覧は、200件ずつ表示するようにしました。使うメモリが減ります。
- Double-click the edge of a panel to give it back its usual width.
  - ja: パネルの境界をダブルクリックすると、元の幅に戻るようにしました。
- **Comments Panel** is now in **View > Bars & Panels**, and the button that adds rows below the table is only a **+**.
  - ja: コメントパネルの表示は **「表示 > バーとパネル」** に移しました。表の下の行を追加するボタンは、**「+」** だけにしました。

### Removed

- The Blue, Green and Rose colors. A browser that used one shows the standard colors.
  - ja: 配色のブルー・グリーン・ローズを削除しました。使っていた場合は、標準の配色になります。

### Fixed

- A code in a CSV file, such as 007, 1e3 or a number of 16 digits or more, stays as it is when the file becomes a spreadsheet or a sheet of one. It used to turn into another number.
  - ja: CSVをスプレッドシートにしたり、シートとして追加したりしたときに、007、1e3、16桁以上の番号などのコードが別の数値に変わる問題を修正しました。元の表記のまま残ります。
- Some XLSX workbooks listed no values in the header filter.
  - ja: 一部のXLSXブックで、見出しのフィルターに値が表示されない（0件になる）問題を修正しました。
- Opening the Markdown sample put the first block into editing and showed its tooltip, without anything being pressed.
  - ja: 見本のMarkdownを開くと、何も押していないのに、最初の要素が編集状態になりツールチップが出る問題を修正しました。
- Esc now leaves the formula bar.
  - ja: 数式バーでEscを押しても、フォーカスが外れない問題を修正しました。
- Only the bottom-right corner of a dialog lit up and had a tooltip. All edges and corners now look the same.
  - ja: ダイアログの右下の角だけが強調され、ツールチップが出る問題を修正しました。

## [0.17.0] - 2027-01-02

### Added

- Rows can be added to a CSV or TSV file without converting it to a spreadsheet: with **Insert Row Above** and **Insert Row Below**, the **+** below the table, **Insert Copied Rows**, and a paste that reaches past the last row. A new row is written like the row above it, with the same line ending and quotation marks, and every other byte of the file stays as it was. Undo takes the rows back, also after a save.
  - ja: CSV・TSVファイルに、スプレッドシートに変換しないで行を追加できるようにしました。**「上に行を挿入」**・**「下に行を挿入」**、表の下の **「+」**、**「コピーした行を挿入」**、最後の行からはみ出す貼り付けで追加できます。新しい行は、すぐ上の行と同じ改行コードと引用符で書き込みます。ほかの部分のバイト列は変わりません。保存したあとでも「元に戻す」で取り消せます。
- **Compare Two Files** tells when the values of a column went to other rows, as they do when a cell is deleted in one column or a table is sorted without one of its columns. It names the column and how far its values moved. Worksheets are compared the same way.
  - ja: **「2つのファイルを比較」** で、列の値が別の行に移ったことがわかるようにしました。1 つの列だけでセルを削除したときや、1 つの列だけを残して並べ替えたときに起きるずれです。列の名前と、何行ずれたかを表示します。ワークシートどうしの比較でも使えます。
- **Compare Two Files** lists the differences in how two CSV files are written, with their number and place: the encoding, BOM, line endings, quotation marks, and `""` instead of nothing. They are listed also when values differ.
  - ja: **「2つのファイルを比較」** に、CSVファイルの書き方の違いを、件数と場所が分かる形で表示するようにしました。文字コード、BOM、改行コード、引用符、空欄と `""` の違いなどです。値の違いがあるときにも表示します。
- A change record can be made from two compared files with **Make Change Record…**, also when they were edited in another program. The result can be copied as text for a message too. The text holds no values of the cells.
  - ja: 比較した2つのファイルから、**「変更票を作る…」** で変更票を作れるようにしました。ほかのソフトで直したファイルでも作れます。結果を文章でコピーして、メールなどに貼り付けることもできます。文章にセルの値は入りません。
- The status bar's **Contains unreadable characters** leads to the cells: each press goes to the next one.
  - ja: 状態バーの **「読み取れない文字を含みます」** から、その文字があるセルへ移動できるようにしました。押すたびに次のセルへ移ります。
- **File > Check File…** lists in one place what is worth a look before a CSV, XLSX or RSF file goes to somebody else: changes not saved yet, unreadable and unusual characters, values other software changes (such as leading zeros), duplicate rows, uneven columns, formula errors, values that break a validation rule, hidden sheets, rows and columns, and comments. Choose an entry to go to its place. The file is not changed. The list is also behind **Check** in the status bar, on the home screen and at the bottom of a phone's screen.
  - ja: **「ファイル > ファイルを検証…」** を追加しました。CSV・XLSX・RSFのファイルを人に渡す前に見ておきたいところを、1か所にまとめて表示します。保存していない変更、読み取れない文字や注意したい文字、先頭の0のようにほかのソフトで変わりやすい値、重複している行、列数のずれ、数式のエラー、入力規則を満たさない値、隠れたシート・行・列、コメントがわかります。選ぶと、その場所へ移動します。ファイルは変わりません。ステータスバーの **「検証」**、ホーム画面、スマートフォンの画面の下からも開けます。
- **The header row of a CSV or TSV file looks like one.** It is bold, lines up with the values under it, and stays in place when you scroll. Point at a column name, or tap it on a phone, for a button to sort and filter by that column. Nothing of this is written to the file. Turn it off with **View > Grid Look > Pin and Highlight Header Row**.
  - ja: **CSVやTSVの見出しの行が、見出しに見えるようになりました。** 太字で、下の値と位置がそろい、スクロールしても動きません。列の名前にポインターを合わせるか、スマートフォンでタップすると、その列で並べ替えや絞り込みができるボタンが出ます。ファイルには何も書き込みません。**「表示 > 表の見た目 > 見出し行を固定して強調」** でオフにできます。
- **Data > Column List…** shows every column of a table with its name, the kind of its values, how many are blank or distinct, and the smallest and largest one. Type part of a name to find a column, and choose it to go there.
  - ja: **「データ > 列の一覧…」** を追加しました。列ごとに、名前、値の種類、空のセルの数、値が何種類あるか、最小と最大の値を表示します。名前の一部を入力して列を探し、選ぶとその列へ移動できます。
- **ZIP and gz files can be opened.** When a ZIP file holds several files, you pick one from a list or open all of them. Files in a ZIP can be compared with **Compare Two Files** too. The ZIP file itself never changes: saving makes a file of its own.
  - ja: **ZIPファイルとgzファイルを開けるようにしました。** ZIPに複数のファイルが入っているときは、一覧から選ぶか、すべてを開きます。**「2つのファイルを比較」** でも、ZIPの中のファイルを選べます。ZIPファイル自体は変わりません。保存すると、別のファイルになります。
- **Table View** in the status bar has the choices for how a table looks in one place, such as the header row, the row spacing, gridlines and wrapping. The space between the rows of a CSV file, **Narrow**, **Regular** or **Wide**, is new.
  - ja: ステータスバーに **「表の見え方」** を追加しました。見出し行、行の間隔、目盛り線、折り返しなど、表の見た目をここでまとめて変えられます。CSVファイルの行の間隔を **「狭い」** **「標準」** **「広い」** から選べるのは、新しい機能です。
- A sheet of an XLSX file has empty rows and columns around its values, so you can go on typing below or beside them. They are written to the file only once something is in them.
  - ja: XLSXファイルのシートで、値のある範囲の下や右にも、続けて入力できるようにしました。空の行と列は、値を入れるまでファイルに書き込みません。

### Changed

- **Compare Two Files** shows everything that differs as a list beside the comparison, column by column. Pressing an entry shows its rows alone.
  - ja: **「2つのファイルを比較」** で、違いの一覧を比較の横に表示するようにしました。違いは列ごとに並び、項目を選ぶと、その行だけを表示します。
- Change records use a new version of their format, which also lists added rows. A record made earlier still opens in a browser and still checks files.
  - ja: 変更票の形式を新しい版にし、追加した行も載せるようにしました。以前に作った変更票も、これまでどおりブラウザで開いてファイルを照合できます。
- **The home screen** has **Check File…** and **Compare Two Files…** beside **Open File…**, and **Settings** beside **Getting Started**. Point at one of the large buttons to see what it is for.
  - ja: **ホーム画面** の「ファイルを開く…」と並べて、**「ファイルを検証…」** と **「2つのファイルを比較…」** を置きました。「はじめに」の右には **「設定」** があります。大きいボタンにポインターを合わせると、何をするボタンかがわかります。
- **The colors around the table can be chosen:** **Paper**, the one so far, **Gray**, **Blue**, **Green** or **Rose**, in **Settings > General > Colors**. Each goes with the light, dark and hybrid themes. The area outside the table is less prominent, and text has more contrast.
  - ja: **表のまわりの配色を選べるようにしました。** **「設定 > 一般 > 配色」** で、これまでの **「生成り」** のほか、**「グレー」** **「ブルー」** **「グリーン」** **「ローズ」** から選べます。ライト、ダーク、ハイブリッドのどのテーマとも組み合わせられます。表の外側は目立たなくし、文字をはっきりさせました。
- **Dialogs can be resized from every corner and edge**, and close when you press outside them. If you changed something in the dialog, the app asks first.
  - ja: **ダイアログの大きさを、すべての角と上下左右の端から変えられるようにしました。** 外側を押すと閉じます。ダイアログの中で何かを変えていたときは、閉じる前に確認します。
- The list of recent files can be turned off in **Settings > Files**. **Clear List** asks before it clears the list.
  - ja: 最近使ったファイルの一覧を、**「設定 > ファイル」** でオフにできるようにしました。**「一覧を消去」** は、消去する前に確認します。
- **Save with Options…** shows the line ending the file has now beside **Keep current**.
  - ja: **「オプションを指定して保存…」** の改行コードの **「元のまま」** に、今の改行コードを括弧書きで表示するようにしました。
- Closing a file closes the panels opened for it. Panels of other files stay open.
  - ja: ファイルを閉じると、そのファイルで開いたパネルも閉じるようにしました。ほかのファイルのパネルは開いたままです。
- In the formatted view of a Markdown document, the handles that change the text width show only when the pointer is near them.
  - ja: Markdownの見たまま表示で、本文の幅を変えるつまみを、ポインターが近付いたときだけ表示するようにしました。
- The kinds of new files are together in **File > New**, with **Import JSON as Table…**. **Data > Validation** is now **Data > Check Values**, and **Check Data…** in it is now **Check Cells…** and lists formula errors too.
  - ja: 新しいファイルの種類を **「ファイル > 新規作成」** にまとめ、**「JSONを表として読み込む…」** もここに移しました。「データ > 入力規則」は **「データ > 値を確かめる」** に、その中の「データのチェック…」は **「セルのチェック…」** に名前を変え、数式のエラーも表示するようにしました。
- A CSV file whose rows have different numbers of values opens right away. What is uneven is listed under **Check File…**. An XLSX file with something the app cannot show opens right away too, and the message leads to the list.
  - ja: 列数がそろっていないCSVファイルも、確認なしですぐに開くようにしました。そろっていない行は **「ファイルを検証…」** の一覧でわかります。このアプリで表示できないものを含むXLSXファイルもすぐに開き、メッセージから一覧を見られます。
- On a phone, a panel makes room as soon as you go to a cell from it, so the cell is in view.
  - ja: スマートフォンで、パネルからセルへ移動すると、パネルが小さくなり、そのセルが見えるようにしました。
- The **+** below a table says **Add row**.
  - ja: 表の下の **「+」** に、**「行を追加」** と表示するようにしました。
- **Check Values Other Software Changes…** lists dates with their full year, such as 2026-11-01, apart from the other dates. They stay the same day in other software, and only how they are written changes.
  - ja: **「ほかのソフトで変わる値…」** で、2026-11-01 のように年からそろった日付を、ほかの日付と分けて表示するようにしました。ほかのソフトで開いても同じ日付のままで、変わるのは書き方だけです。
- On a touch screen, the round grip at the corner of the selection is smaller, so it no longer covers the end of a value. You can still drag it from just beside it.
  - ja: タッチ操作の画面で、選択範囲の角にある丸いつまみを小さくし、値の終わりが隠れないようにしました。つまみの少し外側からでも、これまでどおりドラッグできます。

### Fixed

- A value that is still being typed is part of the file when you save with the menu, the toolbar or the shortcut.
  - ja: 入力中の値が、メニュー・ツールバー・ショートカットキーでの保存に含まれるようにしました。
- **Compare Two Files** no longer suggests leaving out a column that differs, and no longer says that all values are the same while a column is left out.
  - ja: **「2つのファイルを比較」** で、違いのある列を比較から外すように勧めないようにしました。外した列があるときに「値はすべて同じです」と表示することもなくしました。
- In **Compare Two Files**, the heading of a column of numbers stands over its numbers, at the right. In the hybrid theme, the links between the rows are easy to read on the white table.
  - ja: **「2つのファイルを比較」** で、数字の列の見出しを、数字と同じ右側にそろえました。ハイブリッドのテーマでは、行の間にあるリンクを、白い表の上でも読みやすい色にしました。

## Older versions

Earlier series are archived, unchanged, one file per minor version:
[0.16.x](docs/changelog/0.16.md) ·
[0.15.x](docs/changelog/0.15.md) ·
[0.14.x](docs/changelog/0.14.md) ·
[0.13.x](docs/changelog/0.13.md) ·
[0.12.x](docs/changelog/0.12.md) ·
[0.11.x](docs/changelog/0.11.md) ·
[0.10.x](docs/changelog/0.10.md) ·
[0.9.x](docs/changelog/0.9.md) ·
[0.8.x](docs/changelog/0.8.md) ·
[0.7.x](docs/changelog/0.7.md) ·
[0.6.x](docs/changelog/0.6.md) ·
[0.5.x](docs/changelog/0.5.md) ·
[0.4.x](docs/changelog/0.4.md) ·
[0.3.x](docs/changelog/0.3.md) ·
[0.2.x](docs/changelog/0.2.md) ·
[0.1.x](docs/changelog/0.1.md).
