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
- **File > Check Before Sending…** lists in one place what is worth a look before a CSV, XLSX or RSF file goes to somebody else: changes not saved yet, unreadable and unusual characters, values other software changes (such as leading zeros), duplicate rows, uneven columns, formula errors, values that break a validation rule, hidden sheets, rows and columns, and comments. Choose an entry to go to its place. The file is not changed. The list is also behind **Check** in the status bar, on the home screen and at the bottom of a phone's screen.
  - ja: **「ファイル > 渡す前に確かめる…」** を追加しました。CSV・XLSX・RSFのファイルを人に渡す前に見ておきたいところを、1か所にまとめて表示します。保存していない変更、読み取れない文字や注意したい文字、先頭の0のようにほかのソフトで変わりやすい値、重複している行、列数のずれ、数式のエラー、入力規則を満たさない値、隠れたシート・行・列、コメントがわかります。選ぶと、その場所へ移動します。ファイルは変わりません。ステータスバーの **「確かめる」**、ホーム画面、スマートフォンの画面の下からも開けます。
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
- **The home screen starts with the three things people come for:** open a file, check one before sending it, or compare two files. The files you used last are right below.
  - ja: **ホーム画面を、よく使う 3 つの仕事から始められるようにしました。** 「ファイルを開く」「渡す前に確かめる」「2つのファイルを比較」が並び、すぐ下に最近使ったファイルを表示します。
- **The app looks calmer, and the table stands out.** The screen around it is a neutral gray instead of a warm one, the area outside the table recedes, and text has more contrast, in the light, dark and hybrid themes.
  - ja: **表が見やすいように、画面全体の色を落ち着かせました。** 表のまわりの色を、黄みのある色から中立な灰色に変え、表の外側を目立たなくし、文字をはっきりさせました。ライト、ダーク、ハイブリッドのどのテーマにも当てはまります。
- The kinds of new files are together in **File > New**, with **Import JSON as Table…**. **Data > Validation** is now **Data > Check Values**, and **Check Data…** in it is now **Check Cells…** and lists formula errors too.
  - ja: 新しいファイルの種類を **「ファイル > 新規作成」** にまとめ、**「JSONを表として読み込む…」** もここに移しました。「データ > 入力規則」は **「データ > 値を確かめる」** に、その中の「データのチェック…」は **「セルのチェック…」** に名前を変え、数式のエラーも表示するようにしました。
- A CSV file whose rows have different numbers of values opens right away. What is uneven is listed under **Check Before Sending…**. An XLSX file with something the app cannot show opens right away too, and the message leads to the list.
  - ja: 列数がそろっていないCSVファイルも、確認なしですぐに開くようにしました。そろっていない行は **「渡す前に確かめる…」** の一覧でわかります。このアプリで表示できないものを含むXLSXファイルもすぐに開き、メッセージから一覧を見られます。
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

### Removed

- The editor for Markdown display themes, and theme files (`.mdtheme.json`). The five themes of the app, the line spacing, the text width and the look of tables stay. If you used a theme of your own, documents are shown in the standard one.
  - ja: Markdownの表示テーマを自分で作る画面と、テーマのファイル（`.mdtheme.json`）をなくしました。用意してある 5 つのテーマ、行間、本文の幅、表の見え方は、これまでどおり選べます。自分で作ったテーマを使っていた場合は、標準のテーマで表示します。
- New grid-paper sheets, and **Add CSV Sheet**. Files that have a grid-paper sheet still open, and its shapes and texts can still be edited. Use **Sheet > Add Sheet** for an empty sheet.
  - ja: 方眼紙シートの追加と、「CSVシートを追加」をなくしました。方眼紙シートのあるファイルは、これまでどおり開いて、図形や文字を編集できます。空のシートは **「シート > シートを追加」** で作れます。
- **Background Picture…** in **View > Grid Look**. A picture that is already in a file is still shown and saved, and **Remove Background Picture** takes it away.
  - ja: 「表示 > 表の見た目」の「背景の画像…」をなくしました。ファイルにすでにある背景の画像は、これまでどおり表示して保存します。**「背景の画像を削除」** で取り除けます。
- The TSV, JSONL, JSON, YAML and plain text samples. A spreadsheet, a CSV file and Markdown notes are left to try things on.
  - ja: TSV・JSONL・JSON・YAML・テキストの見本をなくしました。スプレッドシート、CSV、Markdownの見本は、これまでどおり試せます。

## [0.16.0] - 2026-12-31

### Added

- **Data > Clean Up Values > Full-width and Half-width…** and **Uppercase or Lowercase…** work in a text, Markdown, JSON or YAML file too. They change the text you selected, or all of it when you selected none, and show the lines that will change first.
  - ja: **「データ > 値を整える」** の **「全角と半角をそろえる…」** と **「大文字と小文字をそろえる…」** を、テキスト・Markdown・JSON・YAMLのファイルでも使えるようにしました。選択した部分だけを変えます。何も選択していないときは、テキスト全体が対象です。変わる行を、実行する前に確認できます。
- **File > Save with Options…** works for text, Markdown, JSON and YAML files too: it changes the encoding, the BOM and the line endings. Press the encoding and line endings in the status bar to open it, such as "UTF-8 · LF". When you change only the BOM or the line endings, everything else in the file stays as it is.
  - ja: **「ファイル > オプションを指定して保存…」** を、テキスト・Markdown・JSON・YAMLのファイルでも使えるようにしました。文字コード、BOM、改行コードを変えて保存できます。ステータスバーの「UTF-8・LF」のような表示を押しても開きます。BOMや改行コードだけを変えたときは、ファイルのほかの部分は変わりません。
- **Text files keep the indentation they are written with.** The app reads from the file whether it is indented by tabs or spaces, and by how many. The Tab and Enter keys and **Format Document** for JSON and YAML follow it; before, they always used a tab or two spaces. Backspace takes back a whole step of spaces. The status bar shows it, such as "Spaces: 4". Press it, or choose **Edit > Lines > Indentation…**, to change the indentation, also of the lines already in the file, and how wide tabs are shown.
  - ja: **テキストファイルの字下げに合わせて編集できるようにしました。** 字下げがタブかスペースか、何文字分かを、ファイルの内容から見分けます。TabキーとEnterキー、JSONとYAMLの **「整形」** は、その字下げを使います。これまでは、いつもタブ1つかスペース2つでした。Backspaceキーは、スペースの字下げを1段分まとめて消します。ステータスバーに「スペース: 4」のように表示します。これを押すか、**「編集 > 行の操作 > 字下げ…」** を選ぶと、字下げを変えられます。今ある行の字下げや、タブを表示する幅も変えられます。
- **Several cursors in a text.** Change the same word in many places at once: press Ctrl+D to select the next match too, or Ctrl+Shift+L to select them all, and type. Ctrl+Alt+Up and Ctrl+Alt+Down add a cursor in the next line, Alt+Click adds one where you click, and Esc goes back to one. The commands are in the new menu **Edit > Select**, which also has **Select All Cells**. They work in text, Markdown, JSON and YAML files. On a Mac, use Cmd in place of Ctrl, and Option in place of Alt.
  - ja: **テキストで、複数のカーソルを使えるようにしました。** 同じ単語を、何か所もまとめて書き換えられます。Ctrl+Dで次の同じ文字も選択し、Ctrl+Shift+Lですべて選択してから、入力します。Ctrl+Alt+↑とCtrl+Alt+↓は上下の行に、Altキーを押しながらのクリックはその位置に、カーソルを追加します。Escで1つに戻ります。操作は、新しいメニュー **「編集 > 選択」** にまとめました。 **「すべてのセルを選択」** もここに移りました。テキスト・Markdown・JSON・YAMLのファイルで使えます。Macでは、Ctrlの代わりにCmd、Altの代わりにOptionを使います。
- **Select a rectangle in a text, and number its lines.** Drag with Alt held down to select the same columns of several lines, such as one column of a log, and then type, delete, copy or paste there. Full-width characters count as two columns, so columns stay in line after Japanese. By keyboard or on a phone, select some lines and choose **Edit > Select > Turn Selection into Rectangle**. **Edit > Lines > Insert Numbers…** puts 1, 2, 3 or 001, 002, 003 at each cursor, or at the start of each line selected.
  - ja: **テキストを縦に四角く選択（矩形選択）して編集できるようにし、連番も入力できるようにしました。** Altキー（MacではOptionキー）を押しながらドラッグすると、ログの1つの項目のように、何行かの同じ桁をまとめて選択できます。そのまま、入力、削除、コピー、貼り付けができます。全角文字は2桁と数えるので、日本語の後ろでも桁がそろいます。キーボードやスマートフォンでは、行を選択してから **「編集 > 選択 > 選択範囲を矩形にする」** を選びます。**「編集 > 行の操作 > 連番を入力…」** は、カーソルのある場所や、選択した各行の先頭に、1、2、3や001、002、003のような番号を入れます。
- The question before a save deletes old versions of an RSF file can be turned on again in **File > Settings…**, under Files. Before, nothing brought the question back after choosing "Don't show this question again".
  - ja: RSFファイルの保存で古い版を削除する前の確認は、非表示にしたあとでも、**「ファイル > 設定…」** の「ファイル」でまた表示できます。これまでは、「次回からこの確認を表示しない」を選ぶと、確認をまた表示する方法がありませんでした。
- **Details says how the last save ended.** Press the ⓘ button at the right end of the status bar to see when the file was last saved. When the save only started a download, it says so, because the app cannot know whether the file was saved. When the file could not be written, it says why. Before, only a message said this, and messages go away.
  - ja: **ステータスバーの「詳細」で、最後の保存の結果を確かめられます。** 右端のⓘを押すと、保存した時刻を表示します。ダウンロードを開始しただけのときは、保存できたかどうかをアプリで確かめられないため、そのことを示します。ファイルに書き込めなかったときは、理由を表示します。これまでは、しばらくすると消えるメッセージでしか分かりませんでした。
- **A file that was only downloaded has a ○ on its tab, and you can reopen it after you close it.** Browsers that cannot write to your file, such as Safari and Firefox, download it when you save, and the app cannot know whether the file was saved. The ○ says so. When you close such a file, a message offers to reopen it. **Reopen Closed File** in the right-click menu of a file tab and in the search of actions does the same later, for the last file you closed. Very large files and files with a password cannot be reopened, so the app asks before it closes them. Before, the tab looked as it does after a file was saved, and if the download had failed, closing the tab lost your changes.
  - ja: **ダウンロードしただけのファイルは、タブに○を付け、閉じたあとも開き直せるようにしました。** SafariやFirefoxのように元のファイルへ書き込めないブラウザでは、保存するとファイルをダウンロードします。保存できたかどうかはアプリで確かめられないため、○でそのことを示します。閉じたときに表示されるメッセージの「開き直す」か、ファイルタブの右クリックメニューや「操作を検索」にある **「閉じたファイルを開き直す」** から、最後に閉じた1つを開き直せます。とても大きいファイルとパスワードを付けたファイルは開き直せないため、閉じる前に確認します。以前は、保存できたときと同じ表示になり、ダウンロードできていないまま閉じると、変更が失われていました。
- **Before a CSV or TSV file that needs much memory opens, the app says about how much.** When there is not enough memory, the browser may close the app, and unsaved changes in the other files are lost. The app can save those files first. While a large file is being read, **Cancel** or Esc stops it.
  - ja: **多くのメモリを使うCSVやTSVのファイルを開く前に、必要なメモリの目安を示して確認するようにしました。** メモリが足りないと、ブラウザがこのアプリを終了し、ほかのファイルの未保存の変更が失われることがあるためです。未保存のファイルを先に保存してから開くこともできます。大きいファイルを読み込んでいる間は、「キャンセル」かEscキーでやめられます。
- **The list of edited cells says whether the file is ready to hand over.** It shows what **Check Import** finds in the file as it is now, and how the last save ended. When the file does not meet the check sheet, or was not checked against it yet, a button takes you to **Check Import**. A change record has this result too, also when that panel is closed.
  - ja: **「編集済みセル」の画面で、ファイルを渡す前に確かめることがそろうようにしました。** 今の内容が検品表に合っているかと、最後の保存の結果を表示します。合っていないときや、まだ検品していないときは、ボタンから「取り込み前の検品」に移れます。変更票にも、検品の画面を閉じたまま検品の結果を載せられるようにしました。
- **Insert and delete columns in a CSV or TSV file without converting it.** **Insert Columns Left**, **Insert Columns Right** and **Delete Columns** in **Insert > Rows & Columns** add or delete only those columns. Before, the file had to become an RSF spreadsheet first. Every other value keeps its quotation marks, spaces and line endings in the file. When some rows have another number of values or a broken quotation mark, the app shows them and changes nothing.
  - ja: **CSVやTSVのファイルを、変換せずに列の挿入と削除ができるようにしました。** **「挿入 > 行と列」** の **「左に列を挿入」** **「右に列を挿入」** **「列を削除」** が、その列だけを加えたり削除したりします。これまでは、先にRSFスプレッドシートに変換する必要がありました。ほかの値は、引用符も空白も改行コードも、ファイルの中でそのままです。値の数がほかの行と違う行や、引用符が正しくない行があるときは、その行を示し、何も変えません。
- **Data > Clean Up Values > Split Column…** divides the values of a column in a CSV or TSV file at a space, a hyphen or another separator you choose. The parts go into new columns next to it. You see the first results, and how many values are divided, before anything changes.
  - ja: **「データ > 値を整える > 列を分割…」** を追加しました。CSVやTSVのファイルで、列の値を空白やハイフンなど、選んだ区切りのところで分け、右に加える新しい列に入れます。変更する前に、最初の数行の結果と、分かれる値の数を確かめられます。
- **Insert > Rows & Columns > Add Columns from Another CSV…** looks up each row in another CSV file by a column both files have, such as an ID, and adds the columns you choose. It says first how many rows match, which ones do not, and whether an ID is in the other file more than once.
  - ja: **「挿入 > 行と列 > 別のCSVから列を追加…」** を追加しました。IDのように両方のファイルにある列を手がかりに、別のCSVファイルから同じ行を探し、選んだ列を加えます。加える前に、見つかった行の数、見つからなかった行、別のファイルに同じIDが2回以上あるかを確かめられます。
- **File > Export > Split CSV File…** writes the rows of a CSV or TSV file into several new files, by a number of rows or by the values of a column. Each file has the headings, and the rows keep their bytes. You choose a folder for them, and a file that is in it already is never replaced. A browser that cannot write into a folder, such as Safari or Firefox, downloads the files in one ZIP file.
  - ja: **「ファイル > 書き出し > CSVファイルを分割…」** を追加しました。CSVやTSVのファイルの行を、行数か列の値で分けて、いくつかの新しいファイルに書き出します。どのファイルにも見出しが付き、行のバイト列は変わりません。保存するフォルダを選びますが、そこに元からあるファイルを置き換えることはありません。SafariやFirefoxのようにフォルダへ書き込めないブラウザでは、1つのZIPファイルでダウンロードします。
- **File > New TSV, JSONL or Text File > Join CSV Files…** puts the rows of several CSV or TSV files into one new table, with the headings once. The rows keep their bytes. When a file differs from the others in its columns, delimiter or encoding, the app says which one and how, and joins nothing.
  - ja: **「ファイル > 新規TSV・JSONL・テキスト > CSVファイルを結合…」** を追加しました。いくつかのCSVやTSVのファイルの行を、見出しを1つにして、1つの新しい表にまとめます。行のバイト列は変わりません。列、区切り文字、文字コードがほかと違うファイルがあるときは、どのファイルの何が違うかを示し、結合しません。
- **Data > Validation > Check Values Other Software Changes…** lists the values of a CSV or TSV file that Excel and other spreadsheets often read as something else, such as 0123, 1-2, 12E5 or numbers with 12 or more digits. Use it before you hand a file over. It changes nothing.
  - ja: **「データ > 入力規則 > ほかのソフトで変わる値のチェック…」** を追加しました。0123、1-2、12E5、12桁以上の数字のように、Excelなどの表計算ソフトが別の値として読むことの多い値を、CSVやTSVのファイルから探して一覧にします。ファイルを渡す前の確認に使えます。値は変えません。

### Changed

- **The same thing has the same name everywhere in the app.** Some menus, buttons and settings have a new name. What they do has not changed:
  - ja: **同じものを、アプリのどこでも同じ名前で呼ぶようにしました。** 次のメニュー・ボタン・設定は名前が変わりましたが、動作は変わりません。
  - The kind of sheet called RSF sheet is now **Spreadsheet**, because XLSX files have it too.
    - ja: シートの種類の「RSFシート」を「表計算シート」に変えました。XLSXファイルにもあるためです。
  - A button says Save only when what it saves stays after you close the file. **Save to Sheet** in Print is now **Apply to Sheet**, **Save Comment** is **Set Comment**, and **Save Changes** in Defined Names is **Apply Changes**. In the comparison, **Save Changes as CSV…** is **Export Changes as CSV…**, because it makes a new file.
    - ja: 「保存」と書くのは、ファイルを閉じても残るときだけにしました。印刷の「シートに保存」は「シートに適用」、「コメントを保存」は「コメントを設定」、名前の定義の「変更を保存」は「変更を適用」に変えました。比較の「変更をCSVで保存…」は、新しいファイルを作るので「変更をCSVで書き出す…」にしました。
  - The questions before rows, columns, sheets and folders are deleted ask in the title, such as "Delete Rows?", and say below it what goes.
    - ja: 行・列・シート・フォルダを削除する前の確認は、「行を削除しますか？」のように見出しで尋ね、なくなるものをその下に示します。
  - In Japanese, the commands in the menus end in a verb, such as シートを追加 (before: シートの追加), シート名を変更… (シート名の変更…) and 列幅を自動調整 (列幅の自動調整).
    - ja: メニューの操作の名前を「〜を＋動詞」の形にそろえました。「シートの追加」は「シートを追加」、「シート名の変更…」は「シート名を変更…」、「列幅の自動調整」は「列幅を自動調整」のように変わります。
  - In Japanese, these commands have a new name too: 前後の空白を削除… (before: 前後の空白を除く…), セル内の改行を削除… (セル内の改行を除く…), セルへ移動… (セルに移動…), 行へ移動… (行に移動…), 文法を確認 (文法を確かめる) and しま模様の行 (縞模様の行). The submenu ほかの形式でコピー was 他の形式でコピー, and the button リンクを設定 was リンクにする.
    - ja: 次の操作も名前を変えました（かっこの中は以前の名前）。「前後の空白を削除…」（前後の空白を除く…）、「セル内の改行を削除…」（セル内の改行を除く…）、「セルへ移動…」（セルに移動…）、「行へ移動…」（行に移動…）、「文法を確認」（文法を確かめる）、「しま模様の行」（縞模様の行）。サブメニューの「他の形式でコピー」は「ほかの形式でコピー」、ボタンの「リンクにする」は「リンクを設定」に変えました。
  - The search of actions finds a command by the name it had before. In Japanese it also takes a name with another particle, or with none: シートの追加 and シート追加 find シートを追加.
    - ja: 操作は、以前の名前で検索しても見つかります。助詞が違っていても、なくても構いません。「シートの追加」や「シート追加」で「シートを追加」が見つかります。
- **File > This File > Encrypt with Password…** works for spreadsheet (`.rsf`) files only. In any other file you cannot choose it, and its tooltip says why.
  - ja: **「ファイル > このファイル > パスワードで暗号化…」** を使えるのは、スプレッドシート（`.rsf`）のファイルだけにしました。ほかのファイルでは選べず、その理由を表示します。
- **Messages say what happened first, then what you can do.** Before a check sheet or steps are deleted from this device, the app says that they cannot be brought back. After you discard all edits, it says how to undo that. When a download has only started, it no longer says "downloaded".
  - ja: **メッセージは、起きたこと、できることの順に書くようにしました。** 端末に保存した検品表や手順を削除する前には、元に戻せないことを示します。すべての編集を破棄したあとは、元に戻す方法を知らせます。始まっただけのダウンロードを「ダウンロードしました」とは書きません。

### Fixed

- The logotype on the home screen follows a theme chosen in Settings at once. Before, it kept the colours of the theme before it, so that the name could not be read after a change from light to dark or back.
  - ja: 設定でテーマを変えると、ホーム画面のロゴの色もすぐに切り替わるようにしました。以前は変更前のテーマの色のまま残り、ライトとダークを切り替えるとロゴの文字が読めなくなっていました。
- **A new CSV, TSV or JSONL file stays marked as unsaved when you insert or delete rows or columns in it**, and closing it asks first. Before, the mark on its tab went away, and closing the file lost what you had typed without a question.
  - ja: **新規のCSV・TSV・JSONLファイルで行や列を挿入・削除しても、未保存の印が残るようにしました。** 閉じる前に確認も表示します。以前は印が消え、そのまま閉じると、それまでに入力した内容が確認なしで失われていました。
- Changing the timezone, or the date and weekday language, of an RSF file in **File > This File** counts as an unsaved change, so the app asks before you close the file. Before, the setting was lost without a question. XLSX, text, Markdown, JSON and YAML files cannot store these settings, and the dialogs say so.
  - ja: 「ファイル > このファイル」の「タイムゾーン…」と「日付と曜日の言語…」でRSFファイルの設定を変えると、未保存の変更として扱い、閉じる前に確認するようにしました。以前は確認なしで設定が消えていました。XLSX・テキスト・Markdown・JSON・YAMLのファイルにはこれらの設定を保存できないため、設定を変える画面にそのことを表示します。
- **When a file cannot be saved, you choose what to do.** The app says why, as far as the browser tells it, and offers **Try Again**, **Save As…** and **Download**. Before, it downloaded the file on its own, which could leave a copy in a place you had not chosen, and it said that writing was not allowed even when there was another reason, such as a full disk. When the browser stopped the writing, it said nothing at all.
  - ja: **ファイルに保存できないときは、次にすることを選べるようにしました。** ブラウザから分かる範囲で理由を伝え、「もう一度保存」「名前を付けて保存…」「ダウンロード」から選べます。以前は自動でダウンロードに切り替わり、選んでいない場所に写しが残ることがありました。空き容量の不足など別の理由でも「許可されなかった」と表示し、ブラウザが書き込みを止めたときは何も表示しませんでした。
- When you choose the file to save to, the message after the save names it. Before, it said that the original file was overwritten, even for a new file.
  - ja: 保存先のファイルを選んで保存したときは、そのファイルの名前を知らせるようにしました。以前は、新しいファイルに保存したときも「元のファイルに上書き保存しました。」と表示していました。
- **Exports and the other files the app makes ask too when they cannot be written**: an export, a list of changes, a change record, steps, a check sheet, a Markdown theme or a picture of objects. Before, some of them were downloaded on their own and others only showed an error. After an export that takes long, the browser may not open its Save dialog; you can now choose where to save without exporting again.
  - ja: **書き出したファイルなどを保存できないときも、次にすることを選べるようにしました。** 書き出し、変更の一覧、変更票、手順、検品表、Markdownのテーマ、オブジェクトの画像が対象です。以前は、自動でダウンロードに切り替わるものと、エラーを表示するだけのものがありました。書き出しに時間がかかると、ブラウザが保存先を選ぶ画面を開かないことがありますが、そのときも、書き出し直さずに保存先を選べます。
- The messages after an export, a list of changes and a change record name the file you chose. Before, they named the one the app had suggested, also after you had changed it. After **Export Changes as CSV…** in a comparison, the app now says where the changes went.
  - ja: 書き出し、変更の一覧、変更票のあとのメッセージに、選んだファイルの名前を示すようにしました。以前は、名前を変えて保存しても、アプリが候補に出した名前を示していました。比較の「変更をCSVで書き出す…」では、書き出した先を知らせるようにしました。以前は何も表示しませんでした。
- **Changes that could not be written to the file stay unsaved.** When the app cannot overwrite a file, the tab still shows that it has unsaved changes, also when you choose to download the file. **Save and Close** keeps the file open, and your next save writes all of the changes. Before, the app showed them as saved, so you could close the file and miss that it had not changed. The same goes for a password you set with **File > This File > Encrypt with Password…**.
  - ja: **ファイルに書き込めなかった変更は、未保存のまま残すようにしました。** 上書きできなかったときは、ダウンロードを選んでも、タブに未保存の表示が残ります。「保存して閉じる」を選んでいても、ファイルは開いたままです。次に保存すると、変更をすべて書き込みます。以前は保存済みとして表示していたため、元のファイルが変わっていないことに気づかずに閉じるおそれがありました。「ファイル > このファイル > パスワードで暗号化…」で設定したパスワードも同じ扱いです。
- **A file that was not written completely no longer counts as saved.** After a save or an export writes a file on your device, the app checks its size. When it is not the size it should be, the app says so and asks what to do, and your changes stay unsaved. Before, the app showed the file as saved.
  - ja: **最後まで書き込めていないファイルを、保存済みにしないようにしました。** 端末のファイルに保存したり書き出したりしたあとに、ファイルの大きさを確かめます。書き込んだ内容と違うときは、そのことを伝え、次にすることを選べるようにします。変更は未保存のまま残ります。以前は保存済みとして表示していました。
- **A file that was changed on Google Drive is not overwritten without a question.** Before the app saves over a Google Drive file, it checks whether the file has changed since you opened or last saved it. If it has, you can overwrite it, save a new file, or cancel. A file that was renamed on Google Drive also keeps its new name. Before, a save replaced the change and the new name without telling you.
  - ja: **Google ドライブで変更されたファイルを、確認なしで上書きしないようにしました。** 上書きする前に、開いたか保存したあとにファイルが変わっていないかを調べます。変わっていたときは、上書きするか、新しいファイルとして保存するか、やめるかを選べます。Google ドライブで名前を変えたファイルも、新しい名前のまま残ります。以前は、変更も新しい名前も、何も知らせずに置き換えていました。
- **Each file is saved to where you opened it from, also when another open file has the same name.** Before, when you went to another tab while a file from Google Drive was still being shown, the app could take the file in that tab for the one on Google Drive. If both had the same name, the next save of that tab wrote it over the file on Google Drive. Otherwise, the file from Google Drive was no longer saved there. Also, a file with the same name and content as an open one, but from another folder or from Google Drive, now opens in a tab of its own. Before, the app showed the tab that was open, so your changes could go to the other file.
  - ja: **同じ名前のファイルを開いているときも、それぞれを開いた場所に保存するようにしました。** 以前は、Google ドライブのファイルを表示している途中でほかのタブに移ると、移った先のファイルをGoogle ドライブのファイルとして扱うことがありました。名前が同じだと、そのタブの次の保存で、Google ドライブのファイルを上書きしていました。名前が違うと、Google ドライブから開いたファイルを、Google ドライブに保存できなくなっていました。また、開いているファイルと名前も内容も同じで、別のフォルダーやGoogle ドライブにあるファイルを、別のタブで開くようにしました。以前は、すでに開いているほうのタブを表示していたため、変更がもう一方のファイルに保存されることがありました。
- **Only what you change during a save is left unsaved.** When you edit a CSV, TSV or JSONL file while it is being saved, the changes that were written count as saved, and only the later ones are marked and listed. Before, all of them stayed marked, and **Discard All Edits** also took back what had just been written. Undoing a change during a save could also show the file as saved although it held that change.
  - ja: **保存中に変更した分だけを、未保存として残すようにしました。** CSV・TSV・JSONLのファイルを保存している間に編集すると、書き込んだ変更は保存済みになり、そのあとの変更だけに印が付き、変更の一覧にも出ます。以前は、すべての変更が未保存のまま残り、**「すべての編集を破棄」** を選ぶと、書き込んだばかりの変更まで取り消されていました。また、保存中に変更を元に戻すと、その変更がファイルに書き込まれていても、保存済みと表示されることがありました。
- **A change record says what it was made from.** The app reads the saved file again, compares it with what was written, and says in the record that they are the same. When the browser only downloaded the file, the record says so instead, because the app cannot know whether the file was saved; drop the downloaded file on the record to check it. When the saved file holds something else, the app asks what to do and makes no record. Before, the app and the record treated a download as a saved file. A record is now also made when you go on editing while the file is being saved, and it lists what was written; before, none was made.
  - ja: **変更票に、何を調べて作ったかを書くようにしました。** 保存したファイルを読み直して、書き込んだ内容と同じことを確かめ、そのことを変更票に書きます。ダウンロードを開始しただけのときは、保存できたかどうかをアプリで確かめられないため、そのことを書きます。変更票を開いてダウンロードしたファイルをドロップすると、確かめられます。保存したファイルの中身が違っていたときは、変更票を作らずに、次にすることを選べます。以前は、ダウンロードしただけのときも、保存したファイルとして扱っていました。また、保存している間に続けて編集しても、変更票を作れるようにしました。載せるのは書き込んだ変更だけです。以前は、作られませんでした。
- **Converting a file keeps the original and your unsaved changes.** When a CSV file becomes an RSF spreadsheet in its own tab, for a formula or a comment for example, the next save makes a new file, also when the original is on Google Drive. Before, that save wrote the spreadsheet over the original there, and so did saving a text file from Google Drive after you had added a sheet. The converted tab counts as unsaved at once. Before, if you had unsaved changes and cancelled what you converted the file for, you could close the tab without being asked, and the changes were lost.
  - ja: **ファイルを変換しても、元のファイルと未保存の変更が残るようにしました。** 数式やコメントなどを使うためにCSVファイルのタブをRSFスプレッドシートに変換すると、元のファイルがGoogle ドライブにあるときも、次の保存では新しいファイルを作ります。以前は、この保存でGoogle ドライブの元のファイルを上書きしていました。Google ドライブのテキストファイルにシートを追加して保存したときも同じでした。また、変換したタブは、すぐに未保存として扱うようにしました。以前は、未保存の変更があるファイルを変換し、続きの操作を取り消すと、確認なしでタブを閉じられるため、変更が失われることがありました。
- **Converting a CSV file while it is being saved keeps the original too.** The conversion starts when the save has ended, and so do **Reopen with Encoding…** and **Reopen as…**. Before, the tab could go back to the CSV file after the conversion, and the next save wrote the RSF spreadsheet over that file. A file reopened during a save could show what it held before the save.
  - ja: **CSVファイルの保存中に変換しても、元のファイルが残るようにしました。** 変換は、保存が終わってから行います。**「文字コードを指定して開き直す…」** と **「種類を指定して開き直す…」** も同じです。以前は、変換したあとにタブの保存先が元のCSVファイルに戻り、次の保存でRSFスプレッドシートを上書きすることがありました。保存中に開き直すと、保存する前の内容が表示されることもありました。
- When a save makes a new `.rsf` file because the XLSX or text file cannot hold what the tab has, the tab goes on with the file that was written. It keeps the new file when you type while it is written, and the original when you cancel the save. Before, typing took an XLSX file's tab back to the original, and cancelling separated a text file's tab from its file.
  - ja: XLSXファイルやテキストファイルに保存できない内容があり、新しい `.rsf` ファイルに保存するとき、タブの保存先が、実際に書き込んだファイルと合うようにしました。書き込んでいる間に入力しても新しいファイルのままで、保存を取り消したときは元のファイルのままです。以前は、XLSXファイルのタブは途中で入力すると元のファイルに戻り、テキストファイルのタブは取り消しても元のファイルに戻りませんでした。
- For a CSV file opened in a browser that cannot write to it, such as Firefox or Safari, Details says that a save downloads it. Before, it said "Not saved yet".
  - ja: FirefoxやSafariのように元のファイルへ書き込めないブラウザで開いたCSVファイルについて、「詳細」の「保存先」に、保存するとダウンロードになることを表示するようにしました。以前は「まだ保存していません」と表示していました。
- **Save with Options…** on a CSV file from Google Drive downloads the file, and now your changes stay unsaved, as the file on Google Drive does not have them. Before, the app showed them as saved, so you could close the tab without a question.
  - ja: Google ドライブから開いたCSVファイルで「ファイル > オプションを指定して保存…」を選ぶと、ファイルをダウンロードし、変更は未保存のまま残すようにしました。Google ドライブのファイルは変わらないためです。以前は保存済みと表示し、確認なしでタブを閉じられました。
- When a save only downloads a CSV file, the status bar no longer says how many places were rewritten. It says so when the app has written your file.
  - ja: CSVファイルの保存がダウンロードになったときは、ステータスバーに「3か所だけを書き換えました」のような表示を出さないようにしました。この表示は、ファイルに書き込めたときだけ出します。
- **A save leaves the sheet where it is, and what you are typing.** A CSV, TSV or JSONL file stays where you scrolled it. Before, every save took you back to the first row. When a save finishes while you type in a cell or in the formula bar, the text you have not entered yet stays too, in every kind of file. Before, it could be lost.
  - ja: **保存しても、見ている場所と入力中の文字がそのまま残るようにしました。** CSV・TSV・JSONLのファイルは、スクロールした位置のままです。以前は、保存するたびに先頭の行に戻っていました。セルや数式バーに入力している途中で保存が終わっても、入力中の文字は残ります。以前は、どの種類のファイルでも消えることがありました。
- Help, tooltips and messages say that formulas, formatting, shapes and pictures work in XLSX files too. Before, some of them named RSF files only.
  - ja: 数式・書式・図形・画像がXLSXファイルでも使えることを、ヘルプやメッセージに書きました。以前は、RSFファイルだけで使えるように書いていたところがありました。
- What the app says about swapping the two files of a comparison, about the conditions of a filter and about the preview of a document is right on every screen. Before, it named places, such as "between the two file names", that were wrong on a phone or in the menu of a heading.
  - ja: 比較する2つのファイルの入れ替え、フィルターの条件、文書のプレビューについての説明が、どの画面でも合うようにしました。以前は「2つのファイル名の間」のように、スマートフォンや見出しのメニューでは合わない場所を示していました。
- Messages about characters that an encoding cannot store name the cells as the formula bar does, such as G4. Before, they said R4C7.
  - ja: 文字コードで表せない文字についてのメッセージで、セルの位置を数式バーと同じ「G4」の形で示すようにしました。以前は「R4C7」のように表示していました。
- In a JSON or YAML file, **Format When Leaving the Editor** says that it is kept only until you close the file, and no longer counts as an unsaved change. Before, the app asked you to save the file, but the file cannot store the setting. RSF files store it as before.
  - ja: JSON・YAMLのファイルで「エディタを離れたら整形」をオンにすると、ファイルを閉じるまでの設定であることを知らせ、未保存の変更としては扱わないようにしました。以前は保存を求めましたが、この設定はファイルに保存できません。RSFファイルには、これまでどおり保存します。
- In an XLSX, text, Markdown, JSON or YAML file, **File > Settings…** says which display settings of the file and its sheets are kept only until you close the file. Before, it said that the next save stores all of them.
  - ja: XLSX・テキスト・Markdown・JSON・YAMLのファイルでは、「ファイル > 設定…」の「表示」に、ファイルを閉じると消える設定を示すようにしました。以前は、どの設定も次の保存でファイルに記録されると表示していました。
- When the app finds nothing to paste, the message says so and what you can do, on a phone too. Before, it said that the browser did not allow it, also when nothing had been copied.
  - ja: 貼り付ける内容を読み取れなかったとき、そのことと、できる対処を表示するようにしました。スマートフォンでは、キー操作ではなく画面でできる対処を示します。以前は、何もコピーしていないときも、ブラウザが許可しなかったと表示していました。
- When unsaved changes hold back an update of the app, the message puts each file name in quotation marks. Before, you could not tell where one name ended when a name had a comma in it.
  - ja: 未保存の変更があってアプリを更新できないとき、対象のファイル名を1つずつ「」で囲んで表示するようにしました。以前は、名前にカンマが入っていると、どこまでが1つの名前か分かりませんでした。
- When your device turns dark or light, such as in the evening, the app follows at once, also with the theme **Hybrid**, which it uses until you choose another one. Before, Hybrid followed only when you opened the app again.
  - ja: テーマが最初の設定の「ハイブリッド」のときも、端末の表示がダークやライトに切り替わると、アプリの色もすぐに変わるようにしました。以前は、アプリを開き直すまで変わりませんでした。
- On a small screen, such as a phone held sideways, you can read the whole list of the changes that an XLSX file cannot store before you save. Before, the list could be cut off or not show at all.
  - ja: 横向きのスマートフォンなどの小さい画面でも、XLSXファイルに保存できない変更の一覧を、保存する前に最後まで読めるようにしました。以前は一覧が途中で切れたり、まったく見えなかったりすることがありました。
- More fits on a small screen, such as a phone:
  - ja: スマートフォンなどの小さい画面で、見切れたり重なったりしていたものを、次のように直しました。
  - On a phone held sideways, **Settings** and the filter of a column scroll as a whole. Before, there was only a line or two of room for the settings, or for the values to choose from.
    - ja: 横向きのスマートフォンで、**「設定」** と列のフィルターは、全体をスクロールできるようにしました。以前は、設定の項目やフィルターの値が、1〜2行分しか見えませんでした。
  - On a narrow phone, the color list shows every color. Before, the last ones in each row were cut off.
    - ja: 幅の狭いスマートフォンで、色の一覧のすべての色を選べるようにしました。以前は、右端の色が切れていました。
  - A small window that gets taller with what you choose, such as **Number Format**, moves back into the screen. Before, its buttons could end up below the edge.
    - ja: **「数値の書式」** のように、選んだ内容によって縦に伸びる小さい画面は、はみ出さない位置に動くようにしました。以前は、ボタンが画面の外に出ることがありました。
  - In **All Actions** on a narrow phone, a long title no longer runs under **Back** and the close button. Before, it could keep **Back** from working.
    - ja: 幅の狭いスマートフォンの **「すべての操作」** で、長い見出しが **「戻る」** と閉じるボタンに重ならないようにしました。以前は、**「戻る」** を押せないことがありました。
  - In **Keyboard Shortcuts** on a phone, a long combination of keys no longer covers what it does.
    - ja: スマートフォンの **「キーボードショートカット」** で、長いキーの組み合わせが説明の文字に重ならないようにしました。
  - Long names in the right-click menu, in **Customize Toolbar**, in **Customize Status Bar** and in the bar at the bottom are no longer cut off.
    - ja: 右クリックメニュー、**「ツールバーを変更」**、**「ステータスバーを変更」**、画面下のバーで、長い名前が途中で切れないようにしました。
- When saving an RSF file would delete old versions from its version history, the app says how many before it saves, and asks only when some would go. Before, it always spoke of the oldest one, even when the save deleted none or several.
  - ja: RSFファイルの保存でバージョン履歴の古い版が消えるときは、保存する前に、消える件数を示して確認するようにしました。以前は、1件も消えないときや何件も消えるときにも、最も古い版が消えると表示していました。
- Restoring a version in **File > This File > File Version History…** always goes back to the one you pick, also when you saved the file while the list was open. Before, it could go back to another version.
  - ja: 「ファイル > このファイル > ファイルのバージョン履歴…」では、一覧を開いたままファイルを保存しても、選んだ版に戻すようにしました。以前は、別の版に戻ることがありました。
- When you switch to another file, the version history panel says whose history it shows, and you cannot restore a version or apply the settings until you switch back. You can still preview a version. Before, both changed the file that was out of sight. Choosing **File Version History…** in the other file now shows the history of that file.
  - ja: バージョン履歴を開いたまま別のファイルに切り替えると、どのファイルの履歴かを表示し、元のファイルに切り替えるまで「この版に戻す…」と「設定を適用」を選べないようにしました。プレビューは使えます。以前は、見えていないファイルのほうが変わっていました。別のファイルで「ファイルのバージョン履歴…」を選ぶと、そのファイルの履歴に替わります。
- Text, Markdown, JSON and YAML files cannot store versions, so **File Version History…** no longer opens for them. For a file that is not an RSF file, the menu says why. Before, the panel said that versions were kept, though none were.
  - ja: テキスト・Markdown・JSON・YAMLのファイルには版を保存できないため、「ファイルのバージョン履歴…」を開けないようにしました。RSF以外のファイルでは、開けない理由をメニューに表示します。以前は、版が1つも残らないのに、記録すると表示していました。
- The version history texts say what happens to the file: restoring a version, or deleting the history, changes the file only when you save it. **Unlimited** is now **Maximum (500)**, the number of versions a file could always have at most.
  - ja: バージョン履歴の説明に、ファイルがいつ変わるかを書きました。版に戻したときも、履歴を削除したときも、ファイルが変わるのは保存したときです。「無制限」は、もともと500件が上限だったため、「最大（500）」に改めました。
- In a protected file, Restore… and Clear Version History… cannot be chosen until you unprotect the file, since neither can be undone. Previewing a version still works, and you can unprotect the file in File Version History… too. Before, you could restore a version or delete the history while the file was protected.
  - ja: 保護中のファイルでは、保護を解除するまで「この版に戻す…」と「バージョン履歴を削除…」を選べないようにしました。どちらも元に戻せない操作だからです。版のプレビューは保護中でも使えます。保護は「ファイルのバージョン履歴…」の画面でも解除できます。以前は、保護中でも版に戻したり履歴を削除したりできました。
- A CSV file can be saved again whichever deleted rows Undo brings back after a save. Before, the app could refuse the save, in rare cases, when the file had old line breaks (CR only) and an emptied row.
  - ja: CSVファイルを保存したあと、削除した行を「元に戻す」でどこまで戻しても、続けて保存できるようにしました。以前は、古い形式の改行（CRのみ）と空にした行があると、まれに保存できないことがありました。
- Undoing every change in a CSV file brings its empty lines back as they were, too. Before, when you typed in an empty line, saved, undid that, and then deleted the row next to it and saved, the empty line could stay as `""` in the file.
  - ja: CSVファイルで変更をすべて取り消すと、空の行も元のとおりに戻るようにしました。以前は、空の行に入力して保存し、取り消したあとで隣の行を削除して保存すると、空の行がファイルの中で `""` に変わったままになることがありました。
- **Find reads a large file to its last row.** It no longer gives up after two seconds, and you can type and scroll while it searches. When a search takes long, the find bar shows how much has been read. **Find and Replace** also shows the rows read and the matches so far, and lets you stop the search and continue it. "No matches" and the total appear only once every row was read. Before, the search of a very large file stopped partway, and the find bar showed what had been found until then as "No matches" or as the total.
  - ja: **大きいファイルでも、最後の行まで検索するようにしました。** 2秒で打ち切らなくなり、検索している間も入力やスクロールができます。時間がかかるときは、どこまで検索したかを検索バーに表示します。「検索と置換」のパネルには、検索した行数とそこまでに見つかった件数も表示し、検索を止めたり、続きから検索したりできます。「一致なし」と全体の件数は、すべての行を検索したあとにだけ表示します。以前は、とても大きいファイルでは検索が途中で止まり、検索バーには、そこまでの結果を「一致なし」や全体の件数として表示していました。
- **Find Next and Find Previous go where you expect** in these cases too:
  - ja: **「次を検索」と「前を検索」で、次の場合も正しい場所に移るようにしました。**
  - After you select another cell yourself, they start from there. Before, they went on from the match shown last.
    - ja: 自分で別のセルを選択したあとは、そのセルから探します。以前は、最後に表示した一致箇所から探していました。
  - The first press of Find Previous goes back. Before, it went to the next match.
    - ja: 「前を検索」を最初に押したときも、前の一致箇所に移ります。以前は、次の一致箇所に移っていました。
  - When you press Enter right after typing, they look for what you typed. Before, they could look for the text before your last keys.
    - ja: 入力してすぐにEnterキーを押しても、入力した文字列を探します。以前は、変更する前の文字列を探すことがありました。
  - When Find Previous goes past the first match, the panel says that it went round to the last one. Before, it said the same as when Find Next goes round to the first. In Japanese, that was 先頭に戻りました (back to the first).
    - ja: 「前を検索」で先頭の一致箇所から末尾に移ったときは、「末尾に移りました」と表示します。以前は「先頭に戻りました」と表示していました。
  - In a text, Find Next goes on when a regular expression such as `X*` matches a place with no text. Before, it stayed there.
    - ja: テキストで、`X*` のような正規表現が文字のない位置に一致しても、「次を検索」で先に進みます。以前は、同じ位置から進みませんでした。
- **A large CSV or TSV file opens without holding the screen, and with less memory.** The app reads it in parts and shows how much has been read. This also goes for comparing files and for adding a CSV file as a sheet. Before, the screen stood still until the whole file was read.
  - ja: **大きいCSVやTSVのファイルを開いている間に画面が止まらないようにし、使うメモリも減らしました。** ファイルを少しずつ読み、どこまで読んだかを表示します。ファイルを比較するときや、CSVファイルをシートとして追加するときも同じです。以前は、すべて読み終わるまで画面が止まっていました。
- **Saving a few changes in a large CSV or TSV file is several times faster, and takes less than half the memory.** After a save, the app reads only what the save changed. Before, it read the whole file again, and the screen stood still. With a file of several hundred megabytes, the browser could then close the app: the file had been written, but unsaved changes in the other files were lost.
  - ja: **大きいCSVやTSVのファイルで少しだけ直したとき、数倍速く、半分以下のメモリで保存できるようにしました。** 保存したあとは、変わったところだけを読み込みます。以前はファイル全体を読み込み直していたため、その間は画面が止まりました。数百MBのファイルでは、ブラウザがこのアプリを終了することもありました。保存はできていましたが、ほかのファイルの未保存の変更が失われていました。
- **When a file cannot be opened, the message says why, as far as the app knows, and what you can do.** Before, it could show words that say nothing to you, such as "unreachable". When you choose several files and one of them cannot be read, the others open. Before, none of them did, and nothing said so.
  - ja: **ファイルを開けないとき、分かる範囲の理由と、できる対処を表示するようにしました。** 以前は「unreachable」のような、意味の分からない言葉を表示することがありました。また、いくつかのファイルを選び、そのうちの1つを読み込めないときも、ほかのファイルは開くようにしました。以前は、どのファイルも開かず、そのことも表示していませんでした。
- **What you are typing stays when another file opens.** A large file or a file from Google Drive takes a while to open. If you are typing in another file by then, your text is entered there first. This also goes for a comparison that opens and for a CSV file that is added as a sheet. Before, the text was lost.
  - ja: **入力している間に別のファイルが開いても、入力中の文字が残るようにしました。** 大きいファイルやGoogle ドライブのファイルは、開くまでに時間がかかります。その間に別のファイルで入力していると、入力中の文字をそのファイルに確定してから、開いたファイルを表示します。比較を開くときや、CSVファイルをシートとして追加するときも同じです。以前は、入力中の文字が消えていました。
- **Add Sheet from CSV File…** adds every file you chose, also when you go to another tab while they are read. Before, the rest were left out without a message.
  - ja: **「CSVファイルからシートを追加…」** で選んだファイルを読んでいる間に別のタブに移っても、すべてのファイルを追加するようにしました。以前は、残りのファイルが追加されず、そのことも表示していませんでした。
- The number of replacements stays in sight after **Replace All**, until your next action. Before, the count of the matches left took its place at once.
  - ja: **「すべて置換」** のあと、置換した件数を次の操作まで表示するようにしました。以前は、すぐに「一致なし」などの表示に変わっていました。
- When you press a cell in the list of **Check Import**, **Check Characters**, **Check Data**, **Comments** or the edited cells, what you type next goes into that cell. Before, you had to press the cell in the sheet first.
  - ja: 「取り込み前の検品」「文字のチェック」「データのチェック」「コメント」「編集済みセル」の一覧でセルを押したあとに入力すると、そのセルに入るようにしました。以前は、シートのセルも押さないと入力できませんでした。
- When you open one of two compared files in a tab of its own and turn to another tab meanwhile, the comparison keeps the right file. Before, it could go on with the file you had turned to.
  - ja: 比較しているファイルを別のタブで開いている間にほかのタブに移っても、比較するファイルが変わらないようにしました。以前は、移った先のファイルに替わることがありました。
- **What you type while a large file is converted, exported or copied is kept.** It is in the RSF spreadsheet, also when you have not pressed Enter yet, in the exported file, and in the copy that **Duplicate Sheet…** makes. Before, it was missing there, and it was lost when the spreadsheet took the place of the CSV file in its tab, for a formula or a new row for example.
  - ja: **大きいファイルを変換したり、書き出したり、シートを複製したりしている間に入力した内容も、残るようにしました。** 変換したRSFスプレッドシート、書き出したファイル、複製したシートに入ります。変換では、Enterキーをまだ押していない入力中の文字も残ります。以前は入らず、数式や行の挿入などのためにCSVファイルのタブをRSFスプレッドシートに変換したときは、入力した内容が失われていました。
- **What you do in a large file is done where you began it**, also when you select another cell or go to another sheet while the app works. This goes for pasting, Flash Fill, filters, and rows and columns inserted into a CSV file. Before, a new row could go to the cell you had selected since, and a paste into the sheet you had gone to.
  - ja: **大きいファイルでの操作は、始めたときの場所に行うようにしました。** 処理している間に別のセルを選択したり、別のシートに移ったりしても変わりません。貼り付け、フラッシュフィル、フィルター、CSVファイルへの行と列の挿入が対象です。以前は、あとから選択したセルの位置に行が入ったり、移った先のシートに貼り付けたりすることがありました。
- **What you choose while a CSV, TSV or JSONL file is being saved is done too.** The tools in **Data > Clean Up Values**, **Remove Duplicate Rows…** and the corrections in **Check Import** wait until the save has ended. A filter, a sort or a cell to go to that you were choosing when the save ended, and a large paste, are done as well. Before, nothing changed, and no message said so.
  - ja: **CSV・TSV・JSONLのファイルを保存している間に選んだ操作も、行うようにしました。** 「データ > 値を整える」の操作、「重複する行を削除…」、「取り込み前の検品」での修正は、保存が終わってから始めます。フィルター、並べ替え、移動先のセルを選んでいる間に保存が終わっても、選んだとおりに行います。大きい範囲の貼り付けも同じです。以前は、何も変わらず、そのことも表示していませんでした。
- **After you save a file to another place, the app goes on with the file there.** After **Save to Drive as…**, the file on your device stays as it is. Before, **Save with Options…** then wrote over it without a question. When you save a text file from Google Drive to a file on your device with **Save with Options…**, the next save goes to that file too. Before, it went to Google Drive.
  - ja: **別の場所に保存したあとは、その場所のファイルに保存を続けるようにしました。** 端末のファイルを「ドライブに名前を付けて保存…」で保存したあとは、端末の元のファイルを変えません。以前は、続けて「オプションを指定して保存…」を選ぶと、確認なしで上書きしていました。Google ドライブのテキストファイルを「オプションを指定して保存…」で端末のファイルに保存したときは、次の保存もそのファイルに行います。以前は、Google ドライブのファイルに保存していました。

## Older versions

Earlier series are archived, unchanged, one file per minor version:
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
