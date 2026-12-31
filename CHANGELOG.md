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

## [0.15.2] - 2026-12-30

### Added

- Help > Release Notes shows what changed in each version, back to 0.1.0, in the language of the app. Pressing the app's version opens it too: on the home screen, in Details and in Help > About. The CSV-only edition does not have it.
  - ja: 「ヘルプ > リリースノート」で、初版（0.1.0）からの変更点をバージョンごとに確認できます。表示言語はアプリの設定に従います。ホーム画面、「詳細」、「ヘルプ > このアプリについて」のバージョンを押しても開きます。CSV専用版にはありません。
- The web app gets changes before the next version is released. While it has some, its version is followed by a "+", as in v0.15.1+, and the release notes list them first.
  - ja: Webアプリでは、次のバージョンが出る前の変更も使えます。未リリースの変更があるときは、バージョン番号の末尾に「+」が付きます（例：v0.15.1+）。変更内容はリリースノートの先頭に表示されます。
- **File > This File > Compare with Saved File** shows what you changed in a text, Markdown, JSON or YAML file since it was last opened or saved. An icon in the status bar opens it too, and so does "Unsaved changes" in Details.
  - ja: **「ファイル > このファイル > 保存済みのファイルと比較」** で、テキスト・Markdown・JSON・YAMLのファイルを開いたあと、または最後に保存したあとの変更点を確認できます。ステータスバーのアイコンと、「詳細」の「未保存の変更」からも開きます。
- Code, settings and log files open as text at once, without the question of what kind they are: SQL, Python, JavaScript, TypeScript, HTML, XML, CSS, shell, PowerShell, batch, VBA, Rust, Go, INI, TOML and `.log` files. Each is coloured by its language, and a log shows its errors and warnings in colour.
  - ja: コード・設定・ログのファイルは、種類を選ばずにテキストとして開けるようになりました。SQL、Python、JavaScript、TypeScript、HTML、XML、CSS、シェル、PowerShell、バッチ、VBA、Rust、Go、INI、TOML、`.log`のファイルです。それぞれの言語に合わせて色分けし、ログではエラーと警告に色が付きます。
- Text files of any length, and Markdown files shown as Markdown text, have line numbers, and the line with the caret is marked, as in JSON and YAML files.
  - ja: JSONやYAMLのファイルと同じように、テキストのファイルと、Markdownテキストで表示したMarkdownのファイルにも、長さにかかわらず行番号が付き、カーソルのある行に印が付きます。
- Code blocks in a Markdown preview are coloured for PowerShell, batch, VBA, INI and TOML too, and for SQL in capital letters.
  - ja: Markdownのプレビューのコードブロックで、PowerShell、バッチ、VBA、INI、TOMLと、大文字のSQLにも色が付きます。
- The status bar says when a text, Markdown, JSON or YAML file has mixed line endings, and when it contains unreadable characters, as it does for a CSV file.
  - ja: テキスト・Markdown・JSON・YAMLのファイルでも、CSVファイルと同じように、改行コードが混在しているときと、読み取れない文字があるときに、ステータスバーで知らせます。
- **Edit > Find and Replace > Go to Line…** goes to a line of a text, Markdown, JSON or YAML file by its number, in a protected file too. Ctrl+G opens it there. On a sheet with cells, Ctrl+G opens Go to Cell as before.
  - ja: **「編集 > 検索と置換 > 行に移動…」** で、テキスト・Markdown・JSON・YAMLのファイル内で、行番号を指定して移動できます。保護されたファイルでも使えます。これらのファイルでは Ctrl+G で開きます。セルのあるシートでは、これまでどおり Ctrl+G で「セルに移動」が開きます。
- **View > Show Invisible Characters** marks what cannot be seen in a text, Markdown, JSON or YAML file: full-width spaces, tabs, spaces at the end of a line, and characters such as a zero-width space, which show their name. When a file has mixed line endings, it also shows how each line ends, beside the line numbers. It changes nothing in the file.
  - ja: **「表示 > 見えない文字を表示」** で、テキスト・Markdown・JSON・YAMLのファイル内にある全角スペース、タブ、行末の空白に印を付けます。ゼロ幅スペースなど、目に見えない文字は名前で示します。改行コードが混在しているファイルでは、それぞれの行の改行コードを行番号の横に示します。ファイルの内容は変わりません。
- **Edit > Lines** works on whole lines of a text, Markdown, JSON or YAML file: move them up or down (Alt+Up, Alt+Down), duplicate them (Alt+Shift+Down), delete them (Ctrl+Shift+K), sort them, remove duplicate lines, and remove spaces at line ends. The last three take the lines you selected, or all lines when you selected none. In a Markdown file, two spaces that start a new line stay.
  - ja: **「編集 > 行の操作」** で、テキスト・Markdown・JSON・YAMLのファイルの行を、まとめて編集できます。上下への移動（Alt+↑、Alt+↓）、複製（Alt+Shift+↓）、削除（Ctrl+Shift+K）、並べ替え、重複する行の削除、行末の空白の削除があります。並べ替えと、重複する行や行末の空白の削除は、選択した行が対象です。選択していないときは、すべての行が対象になります。Markdownのファイルでは、改行を表す行末の空白2つは残します。
- **Edit > Lines > Toggle Comment** (Ctrl+/) turns the line with the caret, or the lines you selected, into comments, and back. It knows how each kind of code and settings file writes them, and works in Markdown and YAML files too. In a file that has no comments, such as plain text or JSON, Ctrl+/ still opens Keyboard Shortcuts.
  - ja: **「編集 > 行の操作 > コメントの切り替え」**（Ctrl+/）で、カーソルのある行や選択した行をコメントにしたり、元に戻したりできます。コードや設定ファイルの種類に合った書き方でコメントにします。MarkdownとYAMLのファイルでも使えます。プレーンテキストやJSONのように、コメントのないファイルでは、Ctrl+/ でこれまでどおりショートカットの一覧が開きます。

### Changed

- Japanese progress messages are shorter. Save and update notices explain what happened to the file and what to do next.
  - ja: 日本語の進捗表示を短くしました。保存や更新のお知らせでは、ファイルの状態と次の操作を分かりやすく説明します。
- The home screen shows the app's version under the logo only. It is no longer at the bottom right too.
  - ja: ホーム画面のバージョンは、ロゴの下だけに表示するようにしました。右下には表示しません。
- **Sheet Tabs on the Left** is in **View > Toolbar, Tabs & Status Bar** now.
  - ja: **「シートタブを左に表示」** を、「表示 > ツールバー・タブ・ステータスバー」の中に移しました。
- **Move Selected Cells** is in **Edit > Fill & Move Cells** now. It is still in the right-click menu of a cell.
  - ja: **「選択セルを移動」** を、「編集 > フィルとセルの移動」の中に移しました。セルの右クリックメニューからは、これまでどおり使えます。
- When you search for an action by name, the ones you can use now come first among equally good matches.
  - ja: 操作を名前で検索すると、検索語との一致度が同じ場合は、今使える操作を先に表示します。
- In **Go to Cell**, what you type replaces the cell shown at first, without deleting it before. In a text, Markdown, JSON or YAML document, which has no cells, the menu now shows it disabled.
  - ja: **「セルに移動」** で、最初に表示されているセル参照を消さなくても、そのまま入力すれば置き換わるようになりました。テキスト・Markdown・JSON・YAMLの文書にはセルがないので、メニューで選べないようにしました。
- Long text, JSON and YAML files open quickly and take typing without a delay, even a log of many megabytes. They are edited in a new code editor, which draws only the lines near the view.
  - ja: 長いテキスト・JSON・YAMLのファイルがすぐに開き、入力も遅れなくなりました。何十メガバイトもあるログでも同じです。編集欄を、見えているあたりの行だけを描く新しいコードエディタに替えました。
- JSON and YAML files have their colours, line numbers and the marks of brackets and errors at any length. Before, a file over 256 KB had no colours, and one over 1 MB had none of them.
  - ja: JSONとYAMLのファイルで、色分け、行番号、括弧の対とエラーの印が、長さにかかわらず付くようになりました。以前は、256 KBを超えると色が付かず、1 MBを超えるとどれも付きませんでした。
- In a text, Markdown, JSON or YAML file shown as text, the Home key goes to the first character after the line's indentation, and once more to the start of the line.
  - ja: テキスト・JSON・YAMLのファイルとMarkdownテキストで、Homeキーを押すと、字下げの次の最初の文字に移ります。もう一度押すと行の先頭に移ります。
- Text files are shown in a fixed-pitch font, so columns and indentation line up. **View > Spreadsheet Font** chooses another one.
  - ja: テキストのファイルを等幅のフォントで表示し、桁や字下げがそろって見えるようにしました。**「表示 > スプレッドシートのフォント」** で、ほかのフォントを選べます。
- Every button on the toolbar is an icon alone, on a computer too. The names that stood beside some of them, such as Sort, Filter and Customize Toolbar, took room; a tooltip still gives the name and the shortcut.
  - ja: パソコンでも、ツールバーのボタンをすべてアイコンだけにしました。並べ替え、フィルター、「ツールバーを変更」などに添えていた名前は、場所を取っていました。名前とショートカットは、これまでどおりツールチップで分かります。
- The sheet has more room: about two and a half more rows in a laptop's window. The formula bar and the toolbar share one row, with the formula bar on the left. In a narrow window the toolbar has a row of its own, as before.
  - ja: シートが広くなりました。ノートパソコンのウィンドウで、およそ2行半多く見えます。数式バーとツールバーを1行にまとめ、数式バーを左に置きました。ウィンドウの幅が狭いときは、これまでどおりツールバーが1行を使います。
- The worksheet tabs and the status bar share one row, except on a phone.
  - ja: シートのタブとステータスバーを1行にまとめました。スマートフォンでは2行のままです。
- A file that opened protected has a Start Editing button beside the toolbar instead of a bar above the table. The bar appears only when you try to change something, and Enter and Esc answer it as before.
  - ja: 保護された状態で開いたファイルでは、表の上の帯の代わりに、ツールバーの横に「編集を始める」ボタンを表示します。帯は、変更しようとしたときだけ出ます。EnterキーとEscキーの働きは変わりません。
- The toolbar no longer says which kind of file its layout is for. Customize Toolbar does.
  - ja: どの種類のファイル用の並びかを、ツールバーに表示しなくなりました。「ツールバーを変更」で分かります。
- When the window is a little too narrow for the file tabs beside the menus, Search Actions becomes an icon first, and the tabs stay in the top row. Press the icon, or Alt+/, to type in it.
  - ja: ウィンドウの幅が少し足りず、ファイルのタブがメニューの横に入らないときは、先に「操作を検索」がアイコンになり、タブは一番上の行に残ります。アイコンを押すか Alt+/ を押すと、文字を入力できます。
- The status bar no longer repeats what the file's tab shows: the kind of file and "Unsaved changes" are in its details. Customize Status Bar puts the kind of file back in the bar. "Editing" and "Details" are icons there.
  - ja: ファイルの種類と「未保存の変更」は、タブを見れば分かるため、ステータスバーに表示しなくなりました。どちらも「詳細」で確かめられます。ファイルの種類は「ステータスバーを変更」でバーに戻せます。「編集中」と「詳細」はアイコンだけにしました。
- The column of row numbers is as wide as the numbers need, instead of always having room for a million.
  - ja: 行番号の列を、番号の桁数に合わせた幅にしました。これまでは、いつも100万行分の幅を取っていました。
- In JSON and YAML, the line under the text appears only when there is a syntax error. Where the cursor is in the structure is in the status bar, and Open All and Close All are icons in the title bar of the preview.
  - ja: JSONとYAMLで、テキストの下の行を、文法エラーがあるときだけ表示します。カーソルが構造のどこにあるかはステータスバーに表示し、「すべて開く」と「すべて閉じる」はプレビューのタイトルバーのアイコンにしました。
- After an update, the web app opens the files again that were open, with the same one in front. Nothing is sent or saved for it. The undo history starts over, a file with a password asks for it again, and files with unsaved changes hold the update back until you save or close them; the message names them.
  - ja: Webアプリを更新したあと、開いていたファイルを開き直し、同じファイルを前に表示するようにしました。このためにファイルを送ったり保存したりはしません。「元に戻す」の履歴はなくなり、パスワード付きのファイルではパスワードをもう一度聞きます。未保存の変更があるファイルは、保存するか閉じるまで更新を止め、その名前を表示します。

### Fixed

- Saving a text, Markdown, JSON or YAML file changes only the lines you edited. Before, a file with mixed line endings got one kind throughout, and characters that could not be read were written back as `�`. Lines you did not touch now keep their bytes, also when they are moved.
  - ja: テキスト・Markdown・JSON・YAMLのファイルを保存しても、編集した行だけが変わるようにしました。以前は、改行コードが混在するファイルではすべて同じ改行コードになり、読み取れない文字は `�` として書き込まれていました。これからは、編集していない行は、移動したときも元のバイト列のまま残ります。
- In a long JSON or YAML file, the keyboard stays in the text while the preview follows the cursor. Before, it could go to the preview when you stopped typing past the 100th item of a list, and what you typed next was lost.
  - ja: 長いJSONやYAMLのファイルで、プレビューがカーソルを追うときも、キー入力がテキストに残るようにしました。以前は、101件目以降の項目で入力の手を止めると、キー入力がプレビューに移り、続けて入力した文字が入らないことがありました。
- In a text, JSON or YAML file, Undo and Redo from the toolbar and Replace All keep the caret and the view where they were, instead of going back to the start of the text.
  - ja: テキスト・JSON・YAMLのファイルで、ツールバーの「元に戻す」「やり直し」と「すべて置換」のあとも、カーソルと表示位置が文章の先頭に戻らず、そのまま残るようにしました。
- In a protected text, JSON or YAML file, Ctrl+End goes to the end of the text. In some browsers it went to the start.
  - ja: 保護したテキスト・JSON・YAMLのファイルで、Ctrl+Endを押すと文章の末尾に移ります。ブラウザによっては先頭に移っていました。
- Pressing **Reload to update** shows at once that the app is updating, and the button cannot be pressed again meanwhile. If the new version does not start, the app says so and stays as it was. Before, nothing on the screen changed for a second or longer.
  - ja: **「再読み込みして更新」** を押すと、更新中であることをすぐに表示し、その間はボタンを押せないようにしました。新しいバージョンに切り替わらないときは、そのことを知らせ、元の画面のまま使えます。以前は、1秒以上、画面が何も変わりませんでした。
- A double click, a key held down, or a second press on a slow screen no longer does things twice: one new file, one shape, one download, one file dialog, one side panel. The second half of a double click no longer presses a button of the dialog that has just opened. Undo, zoom and inserting rows still repeat.
  - ja: ダブルクリックしたとき、キーを押し続けたとき、画面の反応が遅くてもう一度押したときに、同じ操作が2回行われないようにしました。新しいファイル、図形、ダウンロード、ファイルを選ぶ画面、サイドパネルは、1つだけ作られます（開きます）。ダブルクリックの2回目が、開いたばかりのダイアログのボタンを押すこともなくなりました。「元に戻す」、拡大・縮小、行の挿入は、これまでどおり続けて行えます。
- What you type while a file is being saved stays, and the file still counts as unsaved. Before, a change made in that moment to a CSV, JSON Lines, text or spreadsheet file could be lost or counted as saved. Saving again before the last save has ended no longer writes the file twice.
  - ja: ファイルの保存中に入力した内容が残り、ファイルは未保存のままになるようにしました。以前は、CSV・JSON Lines・テキスト・スプレッドシートのファイルで、保存している間の変更が失われたり、保存済みとして扱われたりすることがありました。保存が終わらないうちにもう一度保存しても、ファイルを2回書き込まなくなりました。
- The menus take Esc and the arrow keys after the mouse has opened a submenu. Before, Esc did not close the menu then.
  - ja: マウスでサブメニューを開いたあとも、メニューをEscキーで閉じ、矢印キーで選べるようにしました。以前は、Escキーを押してもメニューが閉じませんでした。
- A file from Google Drive is saved back to Google Drive when you close it with **Save and Close**, and when its JSON text is saved to be edited as a table. Before, it was downloaded to the device instead, and the file on Google Drive stayed as it was. If the save fails, the file stays open.
  - ja: Google ドライブのファイルを閉じるときに **「保存して閉じる」** を選んだとき、またはJSONのテキストを保存して表として編集するときに、Google ドライブのファイルに保存するようにしました。以前は端末にダウンロードされ、Google ドライブのファイルは元のままでした。保存できなかったときは、ファイルを開いたままにします。

## [0.15.1] - 2026-12-29

### Added

- The furigana of the text in an .xlsx file is kept when the file becomes an .rsf file or is exported as .xlsx, and `PHONETIC` gives it. Changing the text of a cell ends its furigana, as in other spreadsheets.
  - ja: .xlsxファイルの文字に付いたふりがなを、.rsfファイルに変換したときも.xlsxとして書き出したときも残します。`PHONETIC` で取り出せます。ほかの表計算アプリと同じく、セルの文字を変えるとふりがなはなくなります。
- Pictures, shapes and charts have an alternative text: write it in their settings, and a screen reader says it in place of the name. The alternative texts of an .xlsx file are kept and can be changed.
  - ja: 画像・図形・グラフに代替テキストを付けられます。それぞれの設定で入力すると、スクリーンリーダーが名前の代わりに読み上げます。.xlsxファイルの代替テキストもそのまま残り、変更できます。
- New functions: `GETPIVOTDATA` gives a value that a pivot table shows, also one of an .xlsx file. `FILTERXML` takes values out of XML text by XPath. `EUROCONVERT` converts between the euro and the currencies it replaced, at the fixed rates. `INFO` gives facts such as the number of worksheets.
  - ja: 新しい関数を追加しました。`GETPIVOTDATA` は、ピボットテーブルに表示されている値を取り出します（.xlsxファイルのものも使えます）。`FILTERXML` は、XMLの文字列からXPathで値を取り出します。`EUROCONVERT` は、ユーロと、ユーロに切り替わった通貨を固定レートで換算します。`INFO` は、ワークシートの数などの情報を返します。
- `XLOOKUP` and `XMATCH` can look for a regular expression: set the match mode to 3.
  - ja: `XLOOKUP` と `XMATCH` で正規表現を使って検索できます。一致モードに3を指定します。
- A range can leave out the blank rows and columns at its ends: `A1:.C9` those at the end, `A1.:C9` those at the start and `A1.:.C9` both. Formulas of .xlsx files keep this spelling.
  - ja: 範囲の端にある空の行と列を省けます。`A1:.C9` は末尾側、`A1.:C9` は先頭側、`A1.:.C9` は両側を省きます。.xlsxファイルの数式でも、この書き方を保ちます。
- When a workbook that was opened from an .xlsx file is converted to .rsf or exported, the app says what only the original file keeps: the names of cell styles, replies to comments, the properties of the document, and sheets that are only a chart.
  - ja: .xlsxファイルから開いたブックを.rsfに変換したり書き出したりするとき、元のファイルにしか残らないものを知らせます。セルのスタイルの名前、コメントへの返信、文書のプロパティ、グラフだけのシートです。
- Dialogs have a Maximize button at the right of the title bar. It makes the dialog fill the window, and pressing it again puts the dialog back where it was, at the size it had. Small confirmations, which already show all they have, do not have it.
  - ja: ダイアログのタイトルバーの右に、最大化ボタンを付けました。押すとダイアログがウィンドウいっぱいに広がり、もう一度押すと元の位置と大きさに戻ります。すべてが見えている小さな確認画面には付きません。
- The home screen shows the app's version under the logo.
  - ja: ホーム画面のロゴの下に、アプリのバージョンを表示します。

### Changed

- `SUMIF` and `AVERAGEIF` add up as many cells as they ask, from the first cell of the last argument on, whatever size that range is written with. Before, ranges of two sizes gave `#VALUE!`.
  - ja: `SUMIF` と `AVERAGEIF` は、最後の引数の範囲がどの大きさで書かれていても、その先頭のセルから必要な数だけ計算します。これまでは、2つの範囲の大きさが違うと `#VALUE!` になっていました。
- `COUNTIF`, `SUMIF` and the other functions with conditions take numbers for the same when they are to 15 digits, as `=` does. So `=COUNTIF(A1:A9,0.3)` counts the result of `=0.1+0.2`.
  - ja: `COUNTIF`、`SUMIF` など条件を取る関数は、`=` と同じく、15桁まで一致する数値を同じ値とみなします。そのため `=COUNTIF(A1:A9,0.3)` は `=0.1+0.2` の結果も数えます。
- `CHOOSECOLS` and `CHOOSEROWS` take several places in one argument, as in `=CHOOSECOLS(A1:D9,{1,3})`.
  - ja: `CHOOSECOLS` と `CHOOSEROWS` は、`=CHOOSECOLS(A1:D9,{1,3})` のように、1つの引数で複数の位置を指定できます。
- `VDB` with a start inside a period, such as 0.5, counts whole periods from there on, which changes such results slightly.
  - ja: `VDB` の開始が0.5のように期間の途中のとき、そこから1期間ずつ数えます。このため、該当する結果がわずかに変わります。
- Formulas read more texts as numbers and dates: `$ 1,000` and `24-Dec-26`. Typing `¥ 1,000` into a cell gives an amount, too.
  - ja: 数式の中で、数値や日付として読める文字列が増えました（`$ 1,000`、`24-Dec-26` など）。セルに `¥ 1,000` と入力したときも金額になります。
- A cell with a date format shows `####` for a number that is no date, such as a negative one.
  - ja: 日付の書式のセルで、負の数など日付にできない数値は `####` と表示します。
- Help > Getting Started is written anew. Instead of walking through the buttons, it starts from what you want to do: correct a CSV file, add up numbers, compare two files, tidy the same CSV every month, or write a document. Each has buttons that start it on the spot. Below are answers for when you are stuck, such as "You cannot type in a file you opened" or "The text is garbled", and links to the other help.
  - ja: 「ヘルプ > はじめに」を書き直しました。ボタンを順に説明するのではなく、やりたいことから始められます。CSVファイルを直す、数字を集計する、2つのファイルを比べる、毎月届くCSVを整える、文章を書く、のそれぞれに、その場で始めるボタンがあります。その下には、「開いたファイルに入力できない」「文字化けしている」など困ったときの答えと、ほかのヘルプへのリンクがあります。
- The home screen no longer has the description under the logo. The book icon that stood at its end is now a button named Getting Started.
  - ja: ホーム画面のロゴの下にあった説明文をなくしました。その末尾にあった本のアイコンは、「はじめに」というボタンになりました。
- Dragging the corner of a dialog no longer makes it smaller than it opened, which only hid what it holds.
  - ja: ダイアログの角をドラッグしても、開いたときより小さくはならないようにしました。小さくすると中身が隠れるだけだったためです。
- On a phone, the buttons at the bottom of dialogs, panels and small windows fill the width: two stand side by side in equal halves, and three or more are stacked, with the main one at the top. Before, a button that did not fit moved up out of line, as in "Save Changes Before Closing?".
  - ja: スマートフォンでは、ダイアログ・パネル・小さなウィンドウの下のボタンが、幅いっぱいに並びます。2つなら左右に半分ずつ、3つ以上なら縦に並び、主なボタンが一番上に来ます。これまでは、「閉じる前に変更を保存しますか？」のように、入りきらないボタンが上の段にずれていました。
- On a phone or a tablet, buttons no longer show a focus outline or a hover color after you touch the screen. The outline comes back when you press Tab or an arrow key on a keyboard. The handles that change a column's width show only on the selected columns.
  - ja: スマートフォンやタブレットで画面に触れたあと、ボタンにフォーカスの枠やマウスを載せたときの色が出なくなりました。キーボードでTabキーか矢印キーを押すと、枠はまた表示されます。列の幅を変えるつまみは、選択した列にだけ表示します。

### Fixed

- Letters are no longer cut off at the top or the bottom in rows that are lower than usual, as many .xlsx files have them.
  - ja: 標準より低い行で、文字の上下が切れなくなりました。.xlsxファイルによくある行です。
- Formulas can use names with a middle dot (`売上・仕入`), and sheet names that other software wrote without quotes (`2024_plan!A1`). Before, such formulas of an .xlsx file showed only their last result.
  - ja: 数式で、中黒を含む名前（`売上・仕入`）と、ほかのソフトが引用符なしで書いたシート名（`2024_plan!A1`）を使えます。これまでは、.xlsxファイルのこのような数式は最後の計算結果だけが表示されていました。
- Adding a sheet to some .xlsx files and saving made a file that other applications could not open. This happened when the file still listed a sheet that was no longer in it.
  - ja: 一部の.xlsxファイルで、シートを追加して保存すると、ほかのアプリで開けないファイルになっていたのを直しました。すでにないシートがファイルの一覧に残っていると起きていました。
- Some formulas that a file saved by the app had, such as those with a name nobody defined, were `#ERROR!` when it was opened again.
  - ja: 定義されていない名前を含む数式など、アプリで保存した数式の一部が、開き直すと `#ERROR!` になっていたのを直しました。
- Formulas of files that were made by other software and never calculated keep the results that are in the file, when the app cannot work them out.
  - ja: ほかのソフトが書き出し、開くときに計算し直すことになっている.xlsxファイルで、アプリで計算できない数式には、ファイルに入っている結果を表示するようにしました。
- Long titles of a chart and its axes go on in a second line instead of ending in "…", and charts use the font that the .xlsx file has for them.
  - ja: グラフと軸の長いタイトルは、「…」で省略せず2行目に続けます。グラフの文字には、.xlsxファイルで指定されたフォントを使います。
- Times with the format `h:mm a/p` keep their small letters.
  - ja: 書式 `h:mm a/p` の時刻が、小文字のまま表示されます。
- On an iPhone or iPad, files other than CSV were saved with `.csv` added to their name, such as `notes.txt.csv`. They now keep the name they have.
  - ja: iPhoneとiPadで、CSV以外のファイルを保存すると `notes.txt.csv` のように名前に `.csv` が付いていたのを直しました。元の名前のまま保存します。
- Small green marks at the corners of the rows in Open Recent on an iPhone, and the same marks in other lists, bars and panels, are gone. They were pieces of a focus outline that was cut off.
  - ja: iPhoneの「最近使ったファイル」の行の角などに出ていた、緑の小さな印がなくなりました。ほかの一覧、バー、パネルにもありました。フォーカスの枠が途中で切れて見えていたものです。
- Many small flaws in the look of the app are gone: file names in Latin and Japanese letters that stood a pixel apart, a faint line under the title of some dialogs, notches in the outline of a selected range, column handles drawn over frozen columns, and names on a phone that broke before their last letter.
  - ja: 見た目の細かなずれを数多く直しました。英字と日本語のファイル名が1ピクセルずれる、一部のダイアログのタイトルの下に薄い線が出る、選択範囲の枠が欠ける、列のつまみが固定した列の上に描かれる、スマートフォンで名前が最後の1文字の前で折り返す、などです。

## [0.15.0] - 2026-12-29

### Added

- While the app starts, the page shows the logo on the app's own background instead of a blank white screen, and the home screen appears around it. When starting takes longer, the four cells of the logo are written one after the other. With reduced motion set on the device, nothing moves.
  - ja: アプリの起動中、白い画面の代わりに、アプリの背景の上にロゴを表示します。そのまわりにホーム画面が現れます。起動に時間がかかるときは、ロゴの4つのマスが順に書かれていきます。端末で視差効果を減らす設定にしていると、何も動きません。
- Filling works on CSV, TSV and JSON Lines files as they are. Fill Down, dragging the fill handle and Flash Fill write into the cells the file has, and saving changes only those cells. The app asks to convert to a spreadsheet only when the fill holds a formula or goes past the last row or column. The CSV-only edition has Fill Down and Flash Fill too.
  - ja: CSV・TSV・JSON Linesのファイルのまま、フィルを使えます。「下方向にフィル」、フィルハンドルのドラッグ、フラッシュフィルはファイルにあるセルに書き込み、保存で変わるのはそのセルだけです。スプレッドシートへの変換を尋ねるのは、数式を入れるときと、最後の行か列を越えるときだけです。CSV専用版でも「下方向にフィル」とフラッシュフィルを使えます。
- Dragging the fill handle continues more than numbers. Two or more dates go on by days, months or years (2026-01-31, 2026-02-28, then 2026-03-31), and text that ends in a number counts on (item-08, item-09, then item-10). One cell is still copied, and values that show no clear step, such as times, are repeated as before.
  - ja: フィルハンドルのドラッグで、数値以外も続けられます。2つ以上の日付は日・月・年の単位で続き（2026-01-31、2026-02-28、次は2026-03-31）、数字で終わる文字列は番号が進みます（item-08、item-09、次はitem-10）。1つのセルはこれまでどおりコピーし、時刻のように間隔がはっきりしない値は繰り返します。
- A JSON file that lists objects can be edited as a table and saved into the same file: open it, then choose Edit as Table on the toolbar or in Format > JSON and YAML. Saving rewrites only the values you changed, and keeps the order of the keys, the indentation and every digit. An object or a list inside a value shows as JSON in its cell. The table can also be exported as JSONL.
  - ja: オブジェクトを並べたJSONファイルを表として編集し、同じファイルに保存できます。開いてから、ツールバーか「書式 > JSON・YAML」の「表として編集」を選びます。保存では変えた値だけを書き換え、キーの順序、字下げ、数値の桁をそのまま保ちます。値の中のオブジェクトやリストは、セルにJSONとして表示します。表はJSONLとして書き出すこともできます。
- Undo and Redo go on past a save, in every kind of file. After saving, Undo still takes back what you did before, deleted rows included, and the file shows as having unsaved changes until you save again. In a CSV file, undoing everything and saving gives the original file back byte for byte. Closing the file still ends it.
  - ja: どの種類のファイルでも、保存をまたいで元に戻す・やり直すを使えます。保存したあとでも、行の削除を含めてその前の操作を戻せます。もう一度保存するまで、未保存の変更があると表示します。CSVファイルでは、すべて元に戻して保存すると、元のファイルとバイト単位で同じになります。履歴は、これまでどおりファイルを閉じると消えます。
- Rows and columns can be added to a Markdown table and deleted from it in the formatted view: click in a cell and choose Table Rows & Columns on the toolbar or above the table. Insert > Rows & Columns works there too, and Ctrl+Enter adds a row below.
  - ja: Markdownの表の行と列を、見たまま表示で追加・削除できます。セルをクリックし、ツールバーか表の上の「表の行と列」を選びます。「挿入 > 行と列」も使え、Ctrl+Enter で下に行を追加できます。
- A table, or any other block, of a Markdown document can be copied from the formatted view: as a table that goes into the cells of a spreadsheet, as Markdown or in Backlog notation. The button is above each block, and Copy Table or Document As… on the toolbar and in Edit > Copy As also copies the whole document. It works in a protected file too. Codes such as 007 are marked as text, so that a spreadsheet keeps their zeros.
  - ja: Markdownの文書の表などのブロックを、見たまま表示からコピーできます。スプレッドシートのセルに入る表、Markdown、Backlog記法から選びます。ボタンは各ブロックの上にあり、ツールバーと「編集 > 他の形式でコピー」の「表や文書を形式を選んでコピー…」では文書全体もコピーできます。保護されたファイルでも使えます。007のようなコードは、スプレッドシートで先頭の0が残るよう、文字列として扱います。
- The width of the text in the formatted view of a Markdown document can be changed: drag either edge of the text, or choose Narrow, Standard, Wide or Full Width in View > Markdown > Text Width…. A double-click on the edge goes back to the standard width.
  - ja: Markdownの文書の見たまま表示で、文章の幅を変えられます。文章の左右の端をドラッグするか、「表示 > Markdown > 表示幅…」で「狭い」「標準」「広い」「画面いっぱい」を選びます。端をダブルクリックすると標準の幅に戻ります。
- A Markdown table that is wider than the text can be fitted to it, widened and scrolled sideways, or enlarged in a window: choose Table View… above the table, on the toolbar or in View > Markdown.
  - ja: 文章より幅の広いMarkdownの表を、幅に収めるか、広げて横にスクロールするか、ウィンドウで拡大するかを選べます。表の上、ツールバー、「表示 > Markdown」の「表の見せ方…」を使います。
- Password-protected .xlsx files can be opened: type the password when the app asks. Saving writes your changes into the same file, which keeps its password. The password itself is not stored.
  - ja: パスワードで保護された.xlsxファイルは、画面の案内に従ってパスワードを入力すると開けます。同じファイルに変更を保存しても、パスワード保護は維持されます。アプリはパスワードを記録しません。
- When you change cells that a pivot table of an .xlsx file summarizes and save the file, Excel refreshes the pivot table the next time it opens the file. In the app the pivot table still shows the values it had.
  - ja: .xlsxファイルのピボットテーブルが集計しているセルを変えて保存すると、次にExcelで開いたときにピボットテーブルが更新されます。このアプリでは、ピボットテーブルに元の値を表示します。
- .xlsx files that count dates from 1904, as files from old versions for the Mac do, are saved into directly. Before, they opened as a new .rsf file.
  - ja: 日付を1904年から数える.xlsxファイル（Mac用の古いバージョンなどが作るもの）に、直接保存できます。これまでは、新しい.rsfファイルとして開いていました。
- Insert > Defined Names… gives cells, a value or a formula a name, and formulas can use it: `=SUM(Sales)*Tax_rate`. Names can be of the whole file or of one sheet. They complete while you type a formula, follow their cells when rows, columns and sheets change, and Go to Cell takes you to them.
  - ja: 「挿入 > 名前の定義…」で、セル・値・数式に名前を付け、`=SUM(Sales)*Tax_rate` のように数式で使えます。名前はファイル全体か1つのシートに付けられます。数式の入力中に候補に出て、行・列・シートを変えてもセルに付いていき、「セルに移動」でも使えます。
- Formulas, rules and lists of an .xlsx file keep the names they use. Before, the names were replaced by the cells they stand for. Names you add, change or delete are saved into the .xlsx file.
  - ja: .xlsxファイルの数式・ルール・リストで使われている名前を、そのまま残します。これまでは、名前を指すセルに置き換えていました。追加・変更・削除した名前は、.xlsxファイルにも保存します。
- Charts show more of what an .xlsx file has: bars, areas and slices filled with patterns or gradients, a table of the values below the chart, labels that differ from series to series, and value axes that begin with the highest value. Saving keeps these, too.
  - ja: .xlsxファイルのグラフを、より元に近い形で表示します。模様やグラデーションで塗った棒・面・扇形、グラフの下の値の表、系列ごとに違うラベル、大きい値から始まる軸に対応し、保存しても残ります。
- In the settings of a chart you can put a table of the values below it, set the labels of one series on its own, move the axes to the right or to the top, and start the values from the highest one.
  - ja: グラフの設定で、下に値の表を付ける、系列ごとにラベルを決める、軸を右や上に移す、大きい値から並べる、ができます。
- Shapes and pictures can have a shadow: choose its direction, color, blur and distance in their settings. Shadows in .xlsx files are shown.
  - ja: 図形と画像に影を付けられます。設定で向き・色・ぼかし・距離を選びます。.xlsxファイルの影も表示します。
- View > Grid Look > Background Picture… puts a picture behind the cells of a sheet. Background pictures of .xlsx files are shown. As in other spreadsheets, they are not printed.
  - ja: 「表示 > 表の見た目 > 背景の画像…」で、シートのセルの後ろに画像を置けます。.xlsxファイルの背景画像も表示します。ほかの表計算アプリと同じく、印刷はしません。
- Typing, pasting or filling right below a table makes the table longer. The new rows take its look and the formulas of its columns, and formulas, charts and the filter over the table reach over them. Undo once to keep the text and leave the table as it was.
  - ja: テーブルのすぐ下に入力・貼り付け・フィルをすると、テーブルがその行まで広がります。新しい行にはテーブルの見た目と列の数式が付き、テーブルを参照する数式・グラフ・フィルターもその行まで広がります。元に戻すを1回使うと、入力した文字を残してテーブルだけを元の大きさに戻せます。
- When the result of a formula such as SEQUENCE or FILTER runs past the last row or column, the sheet gets the rows and columns it needs. Before, the cell showed #SPILL!.
  - ja: SEQUENCEやFILTERなどの数式の結果が最後の行や列を越えるとき、必要な行と列をシートに足します。これまでは、セルに#SPILL!と表示していました。
- Typing `1 1/2` gives 1.5 shown as a fraction, `12/24` and `4-Dec` give a day of this year, and `26/12/29` gives a day in 2026. Two digits stand for the years 1950 to 2049. Errors such as `#N/A` can be typed too.
  - ja: `1 1/2` と入力すると1.5になり、分数で表示します。`12/24` と `4-Dec` は今年の日付、`26/12/29` は2026年の日付になります。2桁の年は1950年から2049年とみなします。`#N/A` などのエラー値も入力できます。
- New functions for text: REGEXTEST, REGEXEXTRACT and REGEXREPLACE find, take out and replace what matches a regular expression.
  - ja: 文字列の新しい関数を追加しました。REGEXTEST、REGEXEXTRACT、REGEXREPLACEで、正規表現に合う部分を調べる・取り出す・置き換えることができます。
- New functions that make tables: GROUPBY and PIVOTBY put data into groups and add up each one, with totals, and PERCENTOF gives the share of a whole. The function is given by its name, such as `=GROUPBY(A2:A9,C2:C9,SUM)`, or several as `HSTACK(SUM,COUNT)`.
  - ja: 表を作る新しい関数を追加しました。GROUPBYとPIVOTBYはデータをまとめて集計し、合計も付けます。PERCENTOFは全体に対する割合を返します。集計の関数は `=GROUPBY(A2:A9,C2:C9,SUM)` のように名前で指定し、`HSTACK(SUM,COUNT)` のように複数も指定できます。
- New functions that forecast: FORECAST.ETS goes on from past values by their trend and their season, FORECAST.ETS.CONFINT gives the margin, FORECAST.ETS.SEASONALITY the length of the season and FORECAST.ETS.STAT the errors. Results can differ from those of Excel, most of all the margin with a season, because Excel does not publish how it chooses its weights.
  - ja: 予測の新しい関数を追加しました。FORECAST.ETSは、過去の値の傾向と季節性から先の値を予測します。FORECAST.ETS.CONFINTは誤差の幅、FORECAST.ETS.SEASONALITYは季節の長さ、FORECAST.ETS.STATは誤差の統計を返します。Excelは重みの決め方を公開していないため、結果が異なることがあります。季節性があるときの誤差の幅で、特に違いが出ます。

### Changed

- The app is about 27% smaller, 3.7 MB instead of 5.1 MB, with everything it had, and starts a little faster. The hosted app, which was already compressed on its way to the browser, downloads about 7 to 10% less.
  - ja: 機能はそのままで、アプリの大きさを5.1MBから3.7MBへ約27%小さくしました。起動も少し速くなります。Webアプリはもともと圧縮して送られているため、ダウンロードの量は約7〜10%減ります。
- An .rsf file with defined names opens only in this version or a later one. Files without names open in 0.14 as before.
  - ja: 名前を定義した.rsfファイルは、このバージョン以降でだけ開けます。名前のないファイルは、これまでどおり0.14でも開けます。
- Insert > Link… and Table for Markdown sheets are now in Insert > Markdown.
  - ja: Markdownシート用の「挿入 > リンク…」と「表」を、「挿入 > Markdown」に移しました。
- The samples on the home screen and in Help > Open a Sample are new: the papers of a small café, from its sales, regulars and stock to its meeting notes and the notice on its door. They are made like the files people really work with, refer to each other, and are meant to be fun to read.
  - ja: ホーム画面と「ヘルプ > 見本を開く」の見本を新しくしました。小さなカフェの売上、常連名簿、在庫から、会議メモ、店先の貼り紙までの書類です。実際に使われるファイルに似せて作り、互いに関係していて、読んでも楽しめます。
- The Getting Started guide on the home screen is now the book icon at the end of the line under the logo.
  - ja: ホーム画面の「はじめに」は、ロゴの下の行の末尾にある本のアイコンになりました。
- When you edit a comment with replies in an .xlsx file, the replies stay replies, with their authors and times. Before, all of it was saved as one note. To add a reply, start a new line with the name of someone who has already commented in the file, such as "Ann: Thanks".
  - ja: .xlsxファイルで返信の付いたコメントを編集しても、返信は書いた人と時刻が付いた返信のまま残ります。これまでは、全体を1つのメモとして保存していました。返信を足すには、「Ann: ありがとう」のように、そのファイルですでにコメントした人の名前で始まる行を加えます。
- Wide Markdown tables in the formatted view are easier to read. Each column gets room by how much text it has, so short labels stay on one line and long text is no longer squeezed. A table with too many columns to read scrolls sideways by itself, on a phone too.
  - ja: 見たまま表示で、幅の広いMarkdownの表が読みやすくなりました。文字の量に応じて列の幅を割り当てるので、短い見出しは1行に収まり、長い文章も窮屈になりません。列が多くて読めない表は、スマートフォンでも表だけが横にスクロールします。

### Removed

- The XLSX sample. To try an .xlsx file, open the sales sample and export it as XLSX.
  - ja: XLSXの見本をなくしました。.xlsxファイルを試すには、売上表の見本を開いてXLSXとして書き出してください。

### Fixed

- With a theme chosen in the settings that is not the one of the device, the page no longer flashes in the other one while the app starts.
  - ja: 設定で端末と違うテーマを選んでいるとき、起動中に別のテーマの色が一瞬見えることがなくなりました。
- The home screen no longer scrolls sideways on a narrow phone, or on a phone set to larger text. In Japanese, the line under the logo now breaks between phrases to fit.
  - ja: 幅の狭いスマートフォンや、文字を大きくしたスマートフォンで、ホーム画面が横にスクロールしなくなりました。日本語では、ロゴの下の文が文節で折り返します。
- Times and durations in an .xlsx file that counts dates from 1904 no longer show 1,462 days too many.
  - ja: 日付を1904年から数える.xlsxファイルで、時刻と経過時間に1,462日が余分に足されていたのを直しました。
- Data > Import JSON as Table… keeps values as the file has them. A whole number with 16 digits or more, such as a long ID, no longer ends in zeros, a code in quotes such as "00123" keeps its zeros in front, text that starts with = is no longer run as a formula, and columns whose names are numbers, such as years, stay where the file has them.
  - ja: 「データ > JSONを表として読み込む…」で、ファイルにある値をそのまま保ちます。16桁以上の整数（長いIDなど）の末尾が0にならず、"00123"のように引用符で囲まれたコードの先頭の0も残ります。=で始まる文字列を数式として実行することもなく、年のように名前が数字の列もファイルの順に並びます。
- Text you type in the formula bar is no longer lost when you click another cell, a row number or a column letter without pressing Enter first. It goes into the cell you typed it for, as text typed in the cell itself does. On a protected file, the bar that asks whether to start editing keeps it for that cell.
  - ja: 数式バーに入力してEnterを押さずに別のセル・行番号・列記号をクリックしても、入力が消えなくなりました。セルに直接入力したときと同じように、入力していたセルに入ります。保護されたファイルでは、編集を始めるかどうかを確認するバーが表示され、その間も入力内容は保持されます。
- A UTF-8 file in which a few characters are broken, such as one cut in half by another tool, opens as UTF-8. Before, one such character made the whole file open as Shift_JIS, with every Japanese character garbled. Only the broken character now shows as �, and its bytes stay in the file unless its cell is edited.
  - ja: 数文字だけ壊れたUTF-8のファイル（ほかのツールで文字の途中で切れたものなど）を、UTF-8として開きます。これまでは、1文字壊れているだけで全体をShift_JISとして開き、日本語がすべて文字化けしていました。壊れた文字だけを�と表示し、そのセルを編集しないかぎり元のバイトを保ちます。
- Entering a formula in the formula bar of a CSV file asks once, not twice, whether to convert the file to a spreadsheet.
  - ja: CSVファイルの数式バーに数式を入力したとき、スプレッドシートに変換するかを2回ではなく1回だけ尋ねます。
- A tab-separated file with numbers such as 1,234,567 is no longer split at the commas, and a comma-separated file whose text has many semicolons is no longer split at those. The app now looks for the separator that gives the rows their columns, not the one that is most frequent.
  - ja: 1,234,567のような数値を含むタブ区切りのファイルを、カンマで分けてしまうことがなくなりました。セミコロンの多い文章を含むカンマ区切りのファイルも同様です。最も多く出てくる記号ではなく、行がきちんと列に分かれる記号を区切り文字とみなします。

## Older versions

Earlier series are archived, unchanged, one file per minor version:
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
