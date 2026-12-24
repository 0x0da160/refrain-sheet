// SPDX-License-Identifier: MIT
// Build-time copy dictionary, read by scripts/build/landing.mjs. Not loaded
// by the browser — the pre-rendered pages carry the text already. A "\n" in
// a value becomes a <br> in the page. The drawn demos' and the hero
// figure's app labels are not here: they come from src/locales, exactly as the app shows them.
export const I18N = {
  ja: {
    'meta.title': 'CSVを壊さず編集できる無料の表計算ソフト｜Refrain Sheet',
    'meta.desc':
      '先頭ゼロ・文字コード（Shift_JISなど）・改行コードを変えずにCSVを編集できる、無料の表計算ソフト。数式やフィルタ、ピボットテーブルでの集計にも対応。ブラウザで開くだけで、インストールもログインも不要です。',
    'og.title': 'CSVを壊さず\n編集できる、\n軽い表計算ソフト',
    'og.fact1': '無料',
    'og.fact2': 'インストール不要',
    'og.fact3': 'ログイン不要',
    'og.alt':
      'Refrain Sheetの紹介画像。「CSVを壊さず編集できる、軽い表計算ソフト」の見出しと、CSVの1つのセルを直して保存しても、書き換わるのはそのセルのバイトだけだと示す図',
    'a11y.skip': '本文へスキップ',
    'nav.features': '機能',
    'nav.csv': 'CSVの保持',
    'nav.security': 'セキュリティ',
    'nav.compare': '比較',
    'nav.faq': 'よくある質問',
    'nav.cta': '無料で開く',
    'theme.label': 'テーマ',
    'theme.system': 'システム設定に合わせる',
    'theme.light': 'ライト',
    'theme.dark': 'ダーク',
    'hero.eyebrow': 'ブラウザで開くだけ。無料・インストール不要',
    'hero.h1': 'CSVを壊さず編集できる、\n軽い表計算ソフト',
    'hero.lead':
      '先頭の「0」も、文字コードも、改行コードも、開いたときのまま。保存して変わるのは、直したセルだけです。数式やフィルタを使った集計もできます。',
    'hero.cta1': 'ブラウザで開いてみる',
    'hero.cta2': 'オフライン版をダウンロード',
    'hero.badge1': 'Shift_JIS対応',
    'hero.badge2': 'オフラインでも動く',
    'hero.badge3': 'オープンソース（MIT）',
    'hero.badge4': 'ログイン・アカウント登録不要',
    'proof.switch': '図の場面',
    'proof.before': '開いたとき',
    'proof.after': '1つ直して保存',
    'proof.sheet': '編集する表',
    'proof.bytes': '保存されるファイル',
    'proof.total': '119',
    'proof.kept': '111',
    'proof.ratio': '--kept: 111; --total: 119',
    'proof.sumBefore': '何も直さずに保存すれば、119バイトすべてが元のファイルのままです。',
    'proof.sumAfter':
      'D3を「在庫僅少」から「要発注」に直して保存。書き換わったのはこのセルの8バイトだけで、ほかの111バイトは元のファイルのままです。',
    'demo.file.csv': 'uriage.csv',
    'demo.file.rsf': 'uriage.rsf',
    'demo.h.name': '商品名',
    'demo.h.qty': '数量',
    'demo.h.sales': '売上',
    'demo.h.unit': '単価',
    'demo.r1': '抹茶 ラテベース',
    'demo.r2': '抹茶 セレモニアル',
    'demo.r3': 'ほうじ茶 パウダー',
    'demo.n1': '1',
    'demo.n4': '4',
    'demo.crlf': 'CRLF',
    'demo.step1': 'Shift_JIS・CRLFのCSVを開く',
    'demo.step2': 'セルに数式を入力して、Enter キーを押す',
    'demo.step3': 'もう一度 Enter キーで編集を始め、RSFスプレッドシートに変換する',
    'demo.step4': '計算できた。元のCSVファイルは別に残る',
    'demo.step5': 'D2〜D4 を選び、「下方向にフィル」で数式をコピー',
    'demo.pause': 'デモを一時停止',
    'demo.play': 'デモを再生',
    'demo.csv.h.code': '商品コード',
    'demo.csv.h.note': '備考',
    'demo.csv.old': '在庫僅少',
    'demo.csv.new': '要発注',
    'demo.csv.step1': 'Shift_JIS・CRLFのCSVを開く（最初は保護された状態）',
    'demo.csv.step2': '「編集を始める」を押して、1つのセルを書き換える',
    'demo.csv.step3': '直したセルだけに色がつく',
    'demo.csv.step4': '上書き保存。変わったのは、直したセルだけ',
    'why.h2': 'CSVは、開いて保存するだけで壊れることがある。',
    'why.lead':
      '一般的な表計算ソフトでCSVを開くと、開き方や設定によっては、値が数値や日付に読み替えられたり、文字化けしたりします。Refrain Sheetは書かれたとおりに扱います。',
    'why.risk': '開き方によっては',
    'why.s1h': '先頭のゼロ',
    'why.s1v': '0012',
    'why.s1x': '12',
    'why.s1p': 'コードや社員番号は書かれたとおりの文字のまま扱います。',
    'why.s2h': '長い番号',
    'why.s2v': '4901234567894',
    'why.s2x': '4.90123E+12',
    'why.s2p': 'JANコードのような長い番号も書かれた桁のまま表示します。指数表記にはなりません。',
    'why.s3h': '文字コード',
    'why.s3v': '抹茶',
    'why.s3x': '謚ｹ闌ｶ',
    'why.s3p': '文字コードを判定して開き、同じ文字コードで保存します。',
    'feat.h2': '集計も、整理も、見比べも。\n表計算ソフトとして、ここまでできます。',
    'feat.lead':
      '大きな表計算ソフトの代わりではありません。手元のデータを安全に、手早く扱うための表計算ソフトです。',
    'stage.label': 'デモ',
    'stage.csv': 'CSVの1つのセルを直す',
    'stage.rsf': '数式で計算する',
    'feat.g1': '計算する',
    'feat.g2': '整える・確かめる',
    'feat.g3': 'CSVのほかのファイル',
    'feat.g4': '手早く使う',
    'feat.f1h': '数式と493の関数',
    'feat.f1p':
      'SUMIFS、XLOOKUP、FILTER、UNIQUEなど。シートをまたぐ参照にも対応しています。入力中は関数の候補と、いま入力している引数を示します。',
    'feat.f2h': '並べ替えとフィルタ',
    'feat.f2p':
      '必要な行だけを絞り込み、最大8つの列を組み合わせて並べ替えられます。今月や過去7日などの日付、上位10件でも絞り込めます。CSVのままでも使え、保存すると元と同じバイト列になります。',
    'feat.f3h': '入力規則と条件付き書式',
    'feat.f3p':
      '入力できる値を決めたり、条件に合うセルに色をつけたり、数値の大きさをバーやアイコンで示したりできます。条件付き書式の規則は一覧で確かめられ、数値の表示形式は見本を見ながら選べます。',
    'feat.f4h': 'SQLで集計',
    'feat.f4p':
      '表にSQLで問い合わせて、結果を読み取り専用で表示します。SQLを書かずに、列・条件・グループを選んで問い合わせを作ることもできます。',
    'feat.f5h': '2つの表の比較',
    'feat.f5p': 'タブを並べて、どこが違うかを確かめられます。',
    'feat.f6h': 'コメントと版の履歴',
    'feat.f6p': 'セルにメモを残し、前の版と比べて変わったセルを確かめ、元に戻せます。',
    'feat.f7h': 'XLSX・JSONの読み書き',
    'feat.f7p':
      'CSV・JSON・XLSXを読み込み、書き出せます。XLSXは数式や書式、画像、グラフも扱います（CSVとJSONは値のみ）。',
    'feat.f8h': 'Markdownのメモ',
    'feat.f8p':
      'Markdownやテキストを、ファイルのまま開いて保存できます。Markdownは見たまま編集でき、チェックリストはクリックで印をつけられます。表示テーマは5つあり、書体や文字の大きさ、色を変えた自分のテーマも作れます。',
    'feat.f9h': 'ピボットテーブル',
    'feat.f9p':
      '行の項目を3段まで重ね、合計・件数・平均・中央値・重複なしの件数などを並べて集計できます。日付は年や月でまとめられ、総計に対する割合も出せます。CSVのままでも使え、元の表は変わりません。',
    'feat.f10h': 'グラフ・図形・画像',
    'feat.f10p':
      'RSFスプレッドシートに、棒・折れ線・面・円・ドーナツのグラフを作れます。図形、テキストボックス、PNG・JPEG・WebP・SVGの画像も配置できます。',
    'feat.f11h': '印刷・PDF',
    'feat.f11p':
      '印刷範囲を決め、用紙や向き、倍率を選んで印刷できます。何ページになるかは、プレビューで確かめられます。PDFにするときは、印刷画面で「PDFとして保存」を選びます。',
    'feat.f13h': 'JSON・YAMLの設定ファイル',
    'feat.f13p':
      'JSONやYAMLも、ファイルのまま開いて保存できます。キーや値は色分けされ、行番号が付きます。文法の誤りがあると、その行に印が付き、何が誤りでどう直せばよいかを示します。構造は木の形でも見られます。',
    'feat.f14h': '操作を名前で探せる',
    'feat.f14p':
      '「操作を検索」に名前や別の言い方（「ソート」など）を入れると、メニューのどの操作も見つかります。よく使う作業はキーボードだけでもできます。',
    'feat.f15h': '「はじめに」と見本',
    'feat.f15p':
      '「ヘルプ > はじめに」で、最初に知っておきたいことを6つの手順で確かめられます。保存のしかたや文字コードは「用語と仕組み」にまとめてあり、家計簿とMarkdownのメモの見本もあります。',
    'feat.f16h': 'ファイルに合ったツールバー',
    'feat.f16p':
      '表計算・CSV・Markdown・JSONとYAML・テキストのそれぞれで、ツールバーはそこで使える操作から並びます。並びは種類ごとに変えられます。',
    'feat.f17h': 'デスクトップから開く',
    'feat.f17p':
      'パソコンのChromeかEdgeでWebアプリをインストールすると、CSVファイルを右クリックから開けます。既定のアプリにすれば、ダブルクリックでも開きます。',
    'csv.h2': '変わるのは、直したセルだけ。\nほかは1バイトも変えません。',
    'csv.p':
      '文字化けしない、先頭ゼロが消えない。会計や給与、受発注のシステムに取り込み直すCSVも、開いたときのまま保存します。何も変えずに保存すれば、元のファイルとバイト単位で同じです。',
    'csv.p2':
      '内部では、編集したフィールドのバイト範囲だけを書き直し、それ以外は元のファイルのバイトをそのまま書き戻しています。',
    'csv.k1': '先頭ゼロ: そのまま',
    'csv.k2': '文字コード: そのまま',
    'csv.k3': '改行コード: そのまま',
    'csv.k5': '区切り文字・引用符: そのまま',
    'csv.k6': 'BOM・空白: そのまま',
    'csv.k7': '壊れた箇所: 勝手に直さない',
    'csv.k4': '変わるのは、直したセルだけ',
    'csv.alt': 'Refrain Sheetの画面。Shift_JISのCSVを開き、編集したセルだけが色づいている',
    'csv.cap':
      'Shift_JISの売上台帳を開いたところ。編集したセルだけが色づき、ステータスバーには文字コード・区切り文字・改行コードが表示されます。',
    'csv.f1h': '文字コードを判定して、開き直せる',
    'csv.f1p':
      'UTF-8（BOMあり／なし）、UTF-16、Shift_JIS / CP932、EUC-JPを判定して開きます。違っていたら、文字コードを指定して開き直せます。元のバイトは変わりません。',
    'csv.f2h': '保存するときに、形式を選べる',
    'csv.f2p':
      '「オプションを指定して保存」で、文字コード・BOM・改行コードを選べます。選んだ文字コードで保存できない文字があるときは、保存する前に止めて、対象のセルを知らせます。',
    'csv.f3h': '数値や日付に変換しない',
    'csv.f3p': '「0123」も「2024-01-01」も16桁の番号も、書かれたとおりの文字のまま扱います。',
    'csv.f4h': '壊れたCSVは、直さずに診断',
    'csv.f4p':
      '閉じていない引用符やフィールド数の違いを、行と列の位置つきで一覧にします。自動では直さず、開くかどうかを選べます。',
    'csv.f5h': '開くときは、読み取り専用',
    'csv.f5p':
      '既存のファイルは保護された状態で開くので、うっかり書き換えません。直すときは、表の上の帯にある「編集を始める」を押します。そのまま入力して Enter キーを押しても、編集を始められます。',
    'csv.f6h': '日本語入力とキーボード操作',
    'csv.f6p':
      '変換中の Enter や矢印キーは日本語入力のほうで使われ、確定してからセルに入ります。メニューのどの操作も、Alt+/（Macでは Option+/）で名前から探して、キーボードだけで実行できます。',
    'csv.more.h3': 'まとめて直しても、書き換わるのは直したセルだけ。',
    'csv.more.p':
      '毎月届くCSVの手直しも、Refrain Sheetだけで済みます。列の値をまとめて整え、重複した行を消し、保存の前に変更を一覧で確かめられます。どの操作でも文字コードや改行コードは変わらず、手を付けていない行とセルは元のバイト列のまま保存します。',
    'csv.more.alt':
      'Refrain Sheetの「編集済みセル」の画面。Shift_JISの会員名簿で、会員番号を6桁にゼロ埋めし、半角カナのフリガナを全角にした10セルの変更前と変更後が並び、文字コードと改行コードは変わらないと示している',
    'csv.more.cap':
      '会員番号をゼロ埋めし、フリガナの全角と半角をそろえたあとの、編集済みセルの一覧。変わる10セルの変更前と変更後に加えて、文字コード・改行コード・ほかのセルが変わらないことを示します。',
    'csv.m1h': '列の値を、まとめて整える',
    'csv.m1p':
      '「データ > 値を整える」で、前後の空白、全角と半角、大文字と小文字、セル内の改行、ゼロ埋め、列の中の置換を、列ごとにまとめて直せます。変わるセルの数と前後の値を確かめてから実行し、元に戻すときは Ctrl+Z を1回押すだけです。',
    'csv.m2h': '行の削除と、重複する行の削除',
    'csv.m2p':
      'CSVのまま行を削除できます。「重複する行を削除」は、選んだ列の値が前の行と同じ行を、最初の1行を残して削除します。保存すると、削除した行のバイト列だけがなくなります。',
    'csv.m3h': '毎月の作業を、手順にして繰り返す',
    'csv.m3p':
      '「値を整える」と「重複する行を削除」で行った操作を「手順として保存」しておけば、来月の同じ形のCSVにも「手順を実行」で一度に行えます。列は見出しで探すので、列の順番が変わっても使えます。',
    'csv.m4h': '表の上の注記行も、警告なしで開く',
    'csv.m4p':
      'Google アナリティクス 4のレポートのように、表の上に # で始まる注記行があるCSVも、そのまま開きます。注記行は表の上の帯から1回で削除でき、手順にも入れられます。',
    'csv.m5h': '取り込みで困る文字を、先に見つける',
    'csv.m5p':
      '「データ > 入力規則 > 文字のチェック」で、①や㈱などの機種依存文字、ゼロ幅スペースなどの見えない文字、半角カナ、保存する文字コードで表せない文字があるセルを一覧にします。ファイルは変更しません。',
    'csv.m6h': '保存の前に、変わるセルを一覧で',
    'csv.m6p':
      'ステータスバーの編集済みセルの数から、直したセルごとに変更前と変更後の値を確かめられます。一覧はCSVファイルに書き出して、確認する人に渡せます。',
    'use.h2': '業務のCSVで、よくある困りごとに。',
    'use.c1t': '経理・税務',
    'use.c1h': '科目コードの「0」が消えて、取り込みでエラーになる',
    'use.c1p':
      'コードは文字列のまま保つので、指定された列構成やShift_JISの文字コードを崩さずに、仕訳や提出用のCSVを直せます。',
    'use.c2t': '人事・給与',
    'use.c2h': '社員番号や時刻が、勝手に数値や日付に変わる',
    'use.c2p':
      '値を型推論で変換しないので、社員番号・郵便番号の先頭ゼロや「HH:mm」の時刻も、書かれたとおりの文字のままです。',
    'use.c3t': '受発注・EC',
    'use.c3h': 'JANコードが 4.9E+12 のような表記になる',
    'use.c3p':
      '長い番号も書かれた桁のまま表示するので、指数表記になりません。取引先が指定した列の順・区切り文字・引用符もそのままです。',
    'use.c4t': '集計・確認',
    'use.c4h': '書き出したCSVを、ちょっと集計して確かめたい',
    'use.c4p':
      'CSVのままピボットテーブルやSQLで集計できます。数式を使うときは、RSFスプレッドシートに変換します。どちらも、元のCSVファイルは変更しません。',
    'use.c5t': '原因の調査',
    'use.c5h': 'どこが壊れているのか分からないCSVがある',
    'use.c5p':
      '閉じていない引用符やフィールド数の違いを、自動で直さずに、行と列の位置つきで確かめられます。①や㈱などの機種依存文字や、ゼロ幅スペースのような見えない文字があるセルも一覧にできます。',
    'use.c6t': '毎月の作業',
    'use.c6h': '毎月ダウンロードするCSVを、毎回同じ手順で直している',
    'use.c6p':
      '空白の除去やゼロ埋め、重複した行の削除を手順として保存すれば、来月のファイルにも一度に行えます。Google アナリティクス 4のレポートの注記行も、手順の中で削除できます。',
    'use.more': '困りごと別の使い方ガイドを見る',
    'mobile.h2': 'スマートフォンやタブレットでも。\n操作は、指の届くところに。',
    'mobile.lead':
      'ブラウザで開けば、スマートフォンやタブレットでも同じように使えます。画面の大きさと向きに合わせて、操作の置き場所が変わります。',
    'mobile.p1h': '画面の下に、よく使う操作',
    'mobile.p1p':
      'スマートフォンでは、元に戻す・入力・書式・挿入・すべての操作が、画面の下に並びます。「すべての操作」ではメニューのどの操作も選べ、名前で探すこともできます。',
    'mobile.p2h': '入力中の文字は、キーボードのすぐ上に',
    'mobile.p2p':
      'スマートフォンでは、セルをタップしても選ぶだけで、キーボードは開きません。ダブルタップするか画面下の「入力」を押すと、セルの位置と入力中の文字がキーボードのすぐ上に出ます。その横に「破棄」と「確定」があります。',
    'mobile.p3h': '指で選んで、長押しでメニュー',
    'mobile.p3p':
      '選んだ範囲の角にある丸いつまみをドラッグすると、範囲を広げたり狭めたりできます。長押しすると、右クリックと同じメニューが開きます。',
    'mobile.p4h': 'タブレットでは、表の幅はそのまま',
    'mobile.p4p':
      '縦向きのタブレットでは、並べ替えやフィルターなどのパネルが表の下に開きます。横向きにすると、表の横に移ります。',
    'mobile.alt1':
      'スマートフォンでCSVを開き、1つのセルを直したところ。直したセルだけが色づき、画面の下に「元に戻す」「入力」「書式」「挿入」「すべての操作」が並んでいる',
    'mobile.alt2':
      'スマートフォンの「すべての操作」。上に「操作を検索」の欄があり、その下にメニューの操作が並んでいる',
    'mobile.cap': 'スマートフォンの画面。左はCSVの1つのセルを直したところ、右は「すべての操作」です。',
    'sec.h2': '社外秘のデータも、パソコンの外に出さずに。',
    'sec.lead':
      '送信しない、実行しない、隠さない。社内のルールに照らして判断するための材料を、ひとつずつ確かめられます。',
    'sec.c1h': 'サーバーに送信しない',
    'sec.c1p':
      '開いたファイルはブラウザの中だけで処理します。Google ドライブ連携を使う場合を除き、外部には送信しません。',
    'sec.c2h': 'スクリプトを実行しない',
    'sec.c2p':
      'セルの内容は常に文字として表示します。ファイルにHTMLやスクリプトが紛れ込んでいても、動き出すことはありません。',
    'sec.c3h': 'ソースコードを公開',
    'sec.c3p':
      'オープンソース（MITライセンス）なので、誰でも中身を確認できます。1つのHTMLファイルとして配布しています。',
    'sec.c4h': '配布版はネットワークに接続しない',
    'sec.c4p':
      'ダウンロードして使うオフライン版は、Content Security Policyでネットワーク接続そのものを禁止しています。',
    'sec.c5h': '依存を減らし、出どころを示す',
    'sec.c5p':
      '外部ライブラリは最小限に絞り、インストール時のスクリプトは実行しません。リリースにはSHA-256、SBOM、ビルドの来歴の署名が付きます。',
    'sec.c6h': 'Google ドライブ連携は、使うときだけ',
    'sec.c6p':
      'Webアプリで「ドライブから開く」「ドライブに保存」を選んだときだけ、Googleと通信します。アクセスできるのは、この機能で開いたファイルと作ったファイルだけです（drive.file）。',
    'sec.c7h': 'RSFファイルをパスワードで暗号化',
    'sec.c7p':
      'RSFファイルは、AES-256-GCMで暗号化して保存できます（鍵の導出はArgon2id）。パスワードは12文字以上です。パスワードを忘れると、ファイルは復元できません。',
    'sec.more': '導入を審査する方へ：通信先、データの保存場所、確かめ方をまとめた資料',
    'off.h2': 'オフライン版の開き方は、4ステップ。',
    'off.lead':
      'ネットワークにつながっていないパソコンでも使える、ダウンロード版です。ZIPを展開して、中の index.html をブラウザで開くだけで、インストールはいりません。',
    'off.f1': 'リリースのファイルの一覧。refrain-sheet-v で始まる .zip に印が付いている',
    'off.f1tag': 'これを押す',
    'off.s1h': 'リリース一覧から、ZIPをダウンロード',
    'off.s1p':
      'GitHubのリリース一覧で、いちばん上のバージョンの「Assets」から、名前が refrain-sheet-v で始まる .zip を押します。「Source code」の2つは、開発用のソースコードです。',
    'off.f2': 'ZIPを展開すると、同じ名前のフォルダができる',
    'off.f2do': '展開',
    'off.s2h': 'ZIPを展開する',
    'off.s2p':
      'Windowsでは右クリックして「すべて展開」を、Macではダブルクリックします。できたフォルダは、ドキュメントなど、消さない場所に置きます。',
    'off.f3': '展開したフォルダの中身。index.html に印が付いている',
    'off.f3tag': 'ダブルクリック',
    'off.s3h': 'index.html を開く',
    'off.s3p':
      'フォルダの中の index.html をダブルクリックすると、ブラウザでアプリが開きます。拡張子を表示しない設定では「index」と表示されます。',
    'off.f4': 'アドレスは file:// で始まる。Windowsは Ctrl と D、Macは ⌘ と D を押してブックマークする',
    'off.s4h': 'ブックマークしておく',
    'off.s4p':
      '開いたページをCtrl＋D（Macは ⌘＋D）でブックマークします。次からは、ブックマークから開けます。フォルダを移したときは、ブックマークし直します。',
    'off.cta': 'リリース一覧を開く',
    'cmp.h2': '一般的な表計算ソフトとの違い',
    'cmp.lead':
      '大きな表計算ソフトの代わりではありません。違いはCSVを開いて保存するときの扱いと、使いはじめるまでの手間です。',
    'cmp.col0': '比べるところ',
    'cmp.col1': '一般的な表計算ソフト',
    'cmp.col2': 'Refrain Sheet',
    'cmp.r1': '何も変えずに保存したとき',
    'cmp.r1a': '開き方や設定によっては、文字コード・引用符・改行コードが変わることがある',
    'cmp.r1b': '元のファイルとバイト単位で同じ',
    'cmp.r2': '1つのセルだけ直したとき',
    'cmp.r2a': '製品や設定による',
    'cmp.r2b': '直したセル以外のバイトはそのまま',
    'cmp.r3': '先頭ゼロ・日付・長い番号',
    'cmp.r3a': '表示や計算のために、数値や日付に変換されることがある',
    'cmp.r3b': '書かれたとおりの文字のまま',
    'cmp.r4': 'Shift_JISのCSV',
    'cmp.r4a': '開き方によっては文字化けすることがある',
    'cmp.r4b': '文字コードを判定し、同じ文字コードで保存',
    'cmp.r5': '壊れたCSV',
    'cmp.r5a': '製品による',
    'cmp.r5b': '自動で直さず、問題の位置を示して開く',
    'cmp.r6': '数式・関数・書式',
    'cmp.r6a': '豊富にそろっている',
    'cmp.r6b': '493の関数、ピボットテーブル、グラフ。数式と書式はRSFスプレッドシートで使う',
    'cmp.r7': '使いはじめるまで',
    'cmp.r7a': 'インストールやアカウント登録が必要なことがある',
    'cmp.r7b': 'ブラウザで開くだけ。ログインもアカウント登録も不要',
    'cmp.note':
      '※ 一般的な表計算ソフトの動きは、製品・バージョン・設定によって異なります。Refrain Sheetの動きは、リポジトリのREADMEとテストで確かめられます。',
    'faq.h2': 'よくある質問',
    'faq.q0': 'Refrain Sheetとは何ですか？',
    'faq.a0':
      'Refrain Sheetは、CSVを開いたときのまま編集・保存できる、無料の表計算ソフト（CSVエディタ）です。保存して変わるのは直したセルだけで、先頭ゼロ、文字コード（UTF-8、Shift_JIS、EUC-JP）、改行コード、引用符はそのまま残ります。数式や複数のシートを使うときは、RSFスプレッドシートに変換します。ブラウザで動くWebアプリと、ネットワークにつながずに使えるオフライン版があり、どちらもインストールやアカウント登録はいりません。MITライセンスのオープンソースです。',
    'faq.q10': '無料で使えますか？',
    'faq.a10':
      'はい、無料です。MITライセンスのオープンソースで、アカウントの登録もいりません。ブラウザで開くWebアプリと、ダウンロードして使うオフライン版があります。',
    'faq.q2': 'Excelの代わりになりますか？',
    'faq.a2':
      '目的が違います。Refrain Sheetは手元のデータを壊さずに扱うための軽い表計算ソフトで、Excel互換を保証するものではありません。CSVはそのまま編集し、数式や書式を使うときはRSFスプレッドシートに変換します。',
    'faq.q8': 'CSVの先頭の0が消えないようにできますか？',
    'faq.a8':
      'はい。値を型推論で変換しないため、「0123」や16桁以上の番号は書かれたとおりの文字列として扱われ、保存時もそのまま書き戻されます。ただし、取り込み先のシステムがその値を受け付けるかどうかは、取り込み先の仕様で事前にご確認ください。',
    'faq.q4': 'Shift_JISのCSVが文字化けしませんか？',
    'faq.a4':
      '開くときに文字コードを判定し、保存するときも同じ文字コードで書き戻します。判定と違う場合は、文字コードを指定して開き直せます。対応しているのはUTF-8（BOMあり／なし）、UTF-16、Shift_JIS / CP932、EUC-JPです。UTF-32とISO-2022-JPには対応しておらず、該当しそうなファイルは警告を表示したうえでベストエフォートで開きます（元のバイトは変更されません）。',
    'faq.q19': 'タブ区切り（TSV）やセミコロン区切りのファイルも開けますか？',
    'faq.a19':
      '開けます。区切り文字はカンマ・セミコロン・タブから判定し、違っていたら区切り文字を指定して開き直せます。保存するときも、元の区切り文字のまま書き戻します。拡張子が.tsvのファイルも、CSVと同じように開きます。1行に1つのJSONオブジェクトを書いたJSONL（.jsonl、.ndjson）も、表として開いて編集できます。',
    'faq.q18': 'XLSXファイルを開けますか？',
    'faq.a18':
      '開いて編集し、同じファイルに保存できます。数式、書式、セルの結合、リンク、列の幅、テーブルの見た目、条件付き書式、コメント、画像、グラフなどを読み込みます。保存すると、値、数式、書式、セルの結合、リンク、テーブル、列の幅、コメント、フィルター、画像、図形、グラフ、行・列・シートの挿入や削除、表示と非表示の切り替えなど、変更したところだけを書き換え、マクロのように対応していないものも、ファイルにはそのまま残ります。XLSXファイルに保存できない変更があるときは、保存する前に一覧でお知らせし、新しいRSFファイルとして保存することもできます。表をXLSXファイルとして書き出すこともできます。',
    'faq.q6': 'CSVのまま数式や色を付けられますか？',
    'faq.a6':
      'CSVのままでは、数式や書式（太字・色・罫線など）は使えません。数式や書式はRSFスプレッドシートの機能で、使うときはRSFへ明示的に変換します。並べ替え・フィルタ・ピボットテーブル、「値を整える」、行の削除と重複する行の削除は、CSVのままでも使えます。変換しても元のCSVファイルは変更されず、書式設定はセルの値・数式の結果・CSVの書き出しを変えません。',
    'faq.q17': 'RSFファイルとは何ですか？',
    'faq.a17':
      'Refrain Sheetの表計算ファイルの形式（Refrain Sheet Format、拡張子は.rsf）です。数式、複数のシート、セルの書式、グラフや画像、版の履歴を1つのファイルに保存します。CSVで数式や書式を使いたいときはRSFに変換し、元のCSVファイルはそのまま残ります。パスワードで暗号化して保存することもできます。中身はZstandardで圧縮したJSONで、仕様はGitHubで公開しています。',
    'faq.q1': 'データは外部へ送信されますか？',
    'faq.a1':
      '通常の編集では送信されません。ファイルはブラウザ内で読み込まれ、お使いの端末に保存されます。Webアプリで Google ドライブ連携を使ったときだけ、操作に応じてブラウザと Google ドライブの間で直接ファイルをやり取りします。',
    'faq.q11': 'インターネットにつながっていないパソコンで使えますか？',
    'faq.a11':
      '使えます。リリースページからオフライン版（ZIP）をダウンロードして展開し、index.html をブラウザで開くだけです。file:// でも動き、ネットワークには接続しません。Webアプリも、一度開いたあとはオフラインで使えます。',
    'faq.q20': 'どのパソコンやブラウザで使えますか？',
    'faq.a20':
      'Chrome・Edge・Firefox・Safariで動きます。ブラウザで開くので、Windows・Mac・Linuxのパソコンで使え、スマートフォンやタブレットのブラウザでも使えます。元のファイルへの上書き保存ができるのはChromium系のブラウザ（Chrome・Edgeなど）で、ほかのブラウザではダウンロードとして保存します。',
    'faq.q3': '大きなCSVを開けますか？',
    'faq.a3':
      '既定の上限は512MiBで、設定で16MiB〜2GiBに変更できます。上限を超えるファイルは読み込む前に拒否されます。表示は仮想化されていますが、数百MB級のファイルは環境によって描画・編集が重くなることがあります。RSFスプレッドシートは、変更したセルに関係する数式を中心に再計算します。当方のベンチマーク（100万行・数式200万個）では、変更後の再計算が約0.1秒でした。',
    'faq.q9': '壊れたCSVでも開けますか？',
    'faq.a9':
      '開けます。閉じていない引用符やフィールド数の不一致などを行・列つきで示したうえで、自動修復せずに開くかどうかを選べます。不正な箇所は編集しない限りバイト単位で保持されますが、壊れたままのデータを取り込み先のシステムが受け付けるとは限りません。',
    'faq.q5': '元のファイルに上書き保存できますか？',
    'faq.a5':
      'Chromium系のブラウザ（Chrome・Edgeなど）では、元のファイルに直接上書きできます。Firefox・Safariではダウンロードでの保存になり、その旨が通知されます。',
    'faq.q7': 'この紹介ページにアクセス解析は入っていますか？',
    'faq.a7':
      'この紹介ページ（refrain-sheet.com）のみ、訪問数を把握するためにGoogle Analyticsを使う場合があります。読み込まれるのは、ページ下部の同意バナーで「同意する」を選んだ場合のみで、フッターの「Cookie設定」からいつでも選び直せます。CSVを編集するアプリ本体（app.refrain-sheet.com）はこの紹介ページとは別に配信されており、アクセス解析は含まれません。',
    'faq.q12': 'ログインやアカウント登録は必要ですか？',
    'faq.a12':
      'いりません。ブラウザでWebアプリを開けば、すぐに使えます。Google ドライブ連携を使うときだけ、Google アカウントへのサインインを求めます。',
    'faq.q13': '英語の画面やダークテーマはありますか？',
    'faq.a13':
      'あります。画面の言語は日本語と英語を切り替えられ、テーマはシステムの設定に合わせるほか、ライトやダークを選べます。表示の設定を変えても、ファイルの中身は変わりません。',
    'faq.q14': 'スマートフォンやタブレットでも使えますか？',
    'faq.a14':
      'ブラウザで開けば使えます。ホーム画面に追加して、アプリのように開くこともできます。スマートフォンでは、よく使う操作が画面の下に並び、セルに入力するときは、入力中の文字がキーボードのすぐ上に出ます。タッチで操作する端末では、ボタンを指で押しやすい大きさで表示し、長押しで右クリックと同じメニューが開きます。',
    'faq.q16': 'ファイルをパスワードで保護できますか？',
    'faq.a16':
      'はい。RSFスプレッドシートは、AES-256-GCMでパスワード暗号化して保存できます。パスワードは12文字以上で、大文字と小文字を区別します。暗号化できるのはRSFファイルだけで、CSVは対象外です。パスワードを忘れると、ファイルは開けず、復元もできません。',
    'faq.q21': '保存する前に、どこを変えたか確かめられますか？',
    'faq.a21':
      'はい。ステータスバーの「詳細」にある編集済みセルの数を押すと、直したセルの一覧が開き、セルごとに変更前と変更後の値を確かめられます。文字コード、改行コード、編集していないセルのバイト列が変わらないことも示します。「一覧をCSVで書き出す」で、この一覧をUTF-8のCSVファイルとして保存でき、確認する人に渡せます。元のファイルは変更しません。',
    'faq.q22': '機種依存文字や見えない文字が入っていないか確かめられますか？',
    'faq.a22':
      'はい。CSVファイルなら「データ > 入力規則 > 文字のチェック」で確かめられます。①・㈱・髙のような機種依存文字（Shift_JIS / CP932の拡張部分にある文字）、ゼロ幅スペースや制御文字のような見えない文字、半角カナ、保存する文字コードで表せない文字があるセルを一覧にし、選ぶとそのセルに移動します。ファイルは読むだけで変更しないので、保護された状態のままでも使えます。',
    'faq.q23': 'Google アナリティクス 4（GA4）からダウンロードしたCSVを開けますか？',
    'faq.a23':
      '開けます。GA4のレポートのように、表の上に # で始まる注記行（レポート名や期間など）があるCSVも、警告を出さずに開きます。表の上の帯の「注記行を削除」を押すと、注記行を1回の操作で削除でき、Ctrl+Z で元に戻せます。保存すると、表の行は元のファイルのバイト列のまま書き出します。毎月同じ作業をするなら、注記行の削除と値の整え方を手順として保存しておけます。',
    'faq.q24': 'CSVファイルをダブルクリックで開けますか？',
    'faq.a24':
      'パソコンのChromeかEdgeでWebアプリをインストールすれば、できます。CSVファイルを右クリックしてRefrain Sheetで開くか、Refrain SheetをCSVの既定のアプリにすれば、ダブルクリックで開きます。初めてのときは、ファイルを開いてよいかをブラウザが確かめます。アプリが開いているときは、そのウィンドウの新しいタブとして開きます。TSV・RSF・Markdown・JSON・YAMLのファイルも同じです。オフライン版（index.html）では使えません。',
    'start.h2': '使いはじめは、3ステップ。',
    'start.s1h': 'ブラウザで開く',
    'start.s1p': 'インストールも、ログインやアカウント登録もいりません。',
    'start.s2h': 'CSVをドラッグ＆ドロップ',
    'start.s2p': '文字コードを確かめて開きます。ファイルはパソコンの外に送られません。',
    'start.s3h': '直して、保存',
    'start.s3p': '表の上の帯の「編集を始める」を押してから直します。変わるのは、直したところだけです。',
    'start.cta1': 'ブラウザで開いてみる',
    'start.cta2': 'オフライン版をダウンロード',
    'start.cta3': 'GitHubでソースコードを見る',
    'start.cta4': 'オフライン版の開き方',
    'footer.tagline': 'CSVが壊れない、軽い表計算ソフト',
    'footer.l1': 'Webアプリ',
    'footer.l2': 'GitHub',
    'footer.l3': 'リリース',
    'footer.l4': 'ドキュメント',
    'footer.privacy': 'Cookie設定',
    'footer.privacyPolicy': 'プライバシーポリシー',
    'footer.terms': '利用規約',
    'footer.guides': '使い方ガイド',
    'footer.review': '導入審査の資料',
    'footer.note': 'MIT License · Refrain Sheet公式の紹介ページです',
    'consent.text':
      'このページ（refrain-sheet.com）は、訪問状況を把握するためにGoogle Analyticsを利用します。同意した場合のみ読み込まれ、いつでも取り消せます。CSVを編集するアプリ本体（app.refrain-sheet.com）にアクセス解析は含まれません。',
    'consent.decline': '同意しない',
    'consent.accept': '同意する',
    'privacy.meta.title': 'プライバシーポリシー | Refrain Sheet',
    'privacy.meta.desc':
      'Refrain Sheetの紹介ページ（refrain-sheet.com）とホスト版アプリ（app.refrain-sheet.com）における、アクセス解析やGoogleドライブ連携などの情報の取り扱いについて説明します。',
    'privacy.h1': 'プライバシーポリシー',
    'privacy.intro.p':
      '本ページは、Refrain Sheetの紹介ページ（refrain-sheet.com）およびホスト版アプリ（app.refrain-sheet.com）における情報の取り扱いについて説明します。ダウンロードして使う配布版（ブラウザ上で完全オフライン動作する版）は、いかなるネットワーク通信も行わないため、本ポリシーの対象外です。',
    'privacy.analytics.h2': '紹介ページのアクセス解析',
    'privacy.analytics.p1':
      '紹介ページ（refrain-sheet.com）は、訪問状況を把握するためにGoogle Analyticsを利用する場合があります。読み込まれるのは、ページ下部の同意バナーで「同意する」を選んだ場合のみで、同意しない限りスクリプトは一切読み込まれません。同意はいつでもフッターの「Cookie設定」から変更できます。',
    'privacy.analytics.p2':
      '収集されうる情報は、閲覧したページ、参照元、おおよその地域、デバイスやブラウザの種類など、Google Analyticsが標準で取得する情報です。氏名やメールアドレスなど、個人を特定できる情報を本サイトが意図的に収集することはありません。',
    'privacy.analytics.googleLink': 'Google プライバシーポリシー',
    'privacy.drive.h2': 'ホスト版アプリとGoogleドライブ連携',
    'privacy.drive.p1':
      'ホスト版アプリ（app.refrain-sheet.com）では、「Googleドライブから開く」または「Googleドライブに保存」を選んだ場合のみ、Google Identity Servicesを通じてGoogleへのサインインを求めます。要求する権限（スコープ）は drive.file のみで、この機能を通じて開いた、または新規作成したファイルに限定されます。ドライブ内のそれ以外のファイルにはアクセスできません。',
    'privacy.drive.p2':
      '取得したアクセストークンはブラウザのメモリ上にのみ保持され、ページの再読み込みやタブを閉じると失われます。localStorage・Cookie・IndexedDBなど、永続する場所には保存しません。',
    'privacy.drive.p3':
      'ファイルの内容はブラウザとGoogleドライブの間で直接やり取りされ、Refrain Sheetが運営するサーバーを経由しません。Refrain Sheetにはサーバー側のバックエンドが存在しません。',
    'privacy.drive.googleLink': 'Google プライバシーポリシー',
    'privacy.app.h2': 'CSVエディタ本体の通信',
    'privacy.app.p':
      'Googleドライブ連携を使わない限り、CSVを開く・編集する・保存するといった操作は、いかなるネットワーク通信も発生させません。ファイルはすべてブラウザの中だけで処理され、外部に送信されることはありません。',
    'privacy.storage.h2': 'Cookieとローカルストレージ',
    'privacy.storage.p':
      '紹介ページの同意設定（Analyticsに同意したかどうか）と、ライト・ダークを選んだときのテーマの設定は、お使いのブラウザのlocalStorageに保存されます。ブラウザの設定からいつでも削除できます。',
    'privacy.storage.app':
      'ホスト版アプリは、次の情報をお使いのブラウザの中（localStorage、IndexedDB、Cache Storageなど）に保存します。いずれもこのブラウザの中にだけ保存され、開発者に送られることはありません。編集するファイルにも書き込まれません。',
    'privacy.storage.li1':
      '言語、テーマ、表示、ツールバー、ステータスバー、印刷などの設定と、最近使った色や操作',
    'privacy.storage.li2':
      '［最近使ったファイル…］の一覧：ファイル名、開いた日時、ファイルを開き直すための参照（対応するブラウザのみ）。Googleドライブのファイルは、ファイル名とファイルIDです。ファイルの中身は保存しません。',
    'privacy.storage.li3': 'SQLクエリの実行履歴と、保存したクエリ',
    'privacy.storage.li5':
      '［手順として保存…］でこの端末に保存した手順（最大50件）：列の見出しと、置換で検索する文字列・置換後の文字列が、そのまま入ります。',
    'privacy.storage.li4': 'オフラインでも開けるようにするための、アプリ自身のファイル',
    'privacy.storage.clear':
      '最近使ったファイルの一覧は［ファイル］メニューの［最近使ったファイル…］から、クエリ履歴は［SQLクエリ］の画面から、保存した手順は［手順を実行…］の画面から消去できます。ブラウザの設定でこのサイトのデータを削除すると、これらはすべて消えます。以前のホスト版アプリにあったAIアシスタントでダウンロードしたAIモデルがブラウザに残っている場合は、ホスト版アプリを開いたときに自動で削除します。',
    'privacy.changes.h2': '本ポリシーの変更',
    'privacy.changes.p':
      '機能の追加や法令の変更に応じて、本ポリシーを更新することがあります。重要な変更がある場合は、このページの内容を更新してお知らせします。',
    'privacy.contact.h2': 'お問い合わせ',
    'privacy.contact.p':
      'プライバシーに関するご質問やご要望は、以下のGitHub Issuesからお寄せください。開発者: 0x0da160。',
    'privacy.contact.link': 'GitHub Issues',
    'terms.meta.title': '利用規約 | Refrain Sheet',
    'terms.meta.desc': 'Refrain Sheetの紹介ページおよびホスト版アプリのご利用にあたっての条件を説明します。',
    'terms.h1': '利用規約',
    'terms.intro.p':
      '本規約は、Refrain Sheetの紹介ページ（refrain-sheet.com）およびホスト版アプリ（app.refrain-sheet.com、以下「本サービス」）のご利用条件を定めるものです。本サービスをご利用いただくことで、本規約に同意したものとみなします。',
    'terms.license.h2': 'ライセンス',
    'terms.license.p':
      'Refrain Sheetのソースコードは MIT License のもとで公開されています。ダウンロードして使う配布版を含め、ソースコードの取り扱いはMIT Licenseに従います。',
    'terms.license.link': 'MIT License（LICENSEファイル）',
    'terms.asis.h2': '「現状有姿」での提供',
    'terms.asis.p':
      '本サービスは「現状有姿（AS IS）」で提供され、商品性・特定目的への適合性を含め、明示または黙示を問わずいかなる保証も行いません。本サービスの利用により生じたいかなる損害についても、開発者は責任を負いません。重要なCSVファイルなどのデータは、編集の前に必ずバックアップを取ってください。',
    'terms.prohibited.h2': '禁止事項',
    'terms.prohibited.p':
      '本サービスに対して、法令に違反する行為、本サービスや関連インフラへ過度な負荷をかける行為、脆弱性を悪用する行為、その他本サービスの通常の提供を妨げる行為を行わないでください。',
    'terms.third.h2': '第三者サービス',
    'terms.third.p':
      '本サービスは、紹介ページでのGoogle Analytics（同意時のみ）、ホスト版アプリでのGoogleドライブ連携など、第三者のサービスを利用する場合があります。これらの利用には、各サービス提供者自身の利用規約・プライバシーポリシーが別途適用されます。',
    'terms.changes.h2': '規約の変更',
    'terms.changes.p':
      '本規約は、機能の追加や法令の変更に応じて、予告なく変更されることがあります。変更後も本サービスの利用を継続した場合、変更後の規約に同意したものとみなします。',
    'terms.governing.h2': '準拠法・お問い合わせ',
    'terms.governing.p':
      '本規約は特定の国の法律や裁判管轄を指定せず、MIT Licenseと同様に簡易な内容としています。本サービスに関するご質問やご意見は、以下のGitHub Issuesからお寄せください。開発者: 0x0da160。',
    'terms.governing.link': 'GitHub Issues',
    'review.meta.title': '導入審査のための資料 | Refrain Sheet',
    'review.meta.desc':
      'Refrain Sheetの導入を判断する方に向けて、通信先、データの保存場所、ライセンスとSBOM、配布物の確かめ方、更新の仕組み、通信しないことを自分で確かめる手順をまとめています。',
    'review.h1': '導入審査のための資料',
    'review.intro.p':
      '職場でRefrain Sheetを使ってよいかを判断する方（情報システム部門やセキュリティの担当者など）に向けた資料です。どの項目も、公開しているソースコードと配布物、お使いのブラウザで確かめられます。',
    'review.toc': 'このページの内容',
    'review.summary.h2': '要点',
    'review.editions.h2': '配布版とWebアプリの違い',
    'review.network.h2': '通信先',
    'review.data.h2': 'データの保存場所',
    'review.license.h2': 'ライセンスとSBOM',
    'review.verify.h2': '配布物を検証する',
    'review.update.h2': '更新の仕組み',
    'review.check.h2': '通信しないことを自分で確かめる',
    'review.contact.h2': 'お問い合わせ',
    'review.summary.li1':
      'ブラウザだけで動くCSV・表計算エディタです。サーバー側の処理はなく、アカウント登録もいりません。開いたファイルはブラウザの中で読み込み、編集し、保存します。',
    'review.summary.li2':
      'ダウンロードして使う配布版（オフライン版）は、どこにも通信しません。Webアプリ（app.refrain-sheet.com）は、アプリ自身の配信元のほかには、利用者がGoogle ドライブ連携を使うときだけ通信します。',
    'review.summary.li3':
      'MIT Licenseのオープンソースで、無料です。配布版のリリースには、SHA-256のチェックサム、SBOM（CycloneDX形式）、署名付きのビルドの来歴が付きます。',
    'review.summary.li4':
      '開発者は0x0da160（GitHub）です。保証やサポート契約はなく、現状のまま提供しています（利用規約）。ご質問はGitHub Issuesで受け付けます。',
    'review.editions.p':
      '社外との通信を認めていない環境や、使うバージョンを固定して審査したい場合は、配布版をお勧めします。',
    'review.editions.col0': '項目',
    'review.editions.col1': '配布版（オフライン版）',
    'review.editions.col2': 'Webアプリ',
    'review.editions.r1': '使い方',
    'review.editions.r1a':
      'GitHubのリリース一覧からZIPをダウンロードし、展開した index.html をブラウザで開きます。',
    'review.editions.r1b':
      'ブラウザで app.refrain-sheet.com を開きます。ブラウザからインストールもできます。',
    'review.editions.r2': '通信',
    'review.editions.r2a': 'しません。Content Security Policyで、ページからの通信そのものを禁止しています。',
    'review.editions.r2b': '次の「通信先」の表のとおりです。',
    'review.editions.r3': 'Google ドライブ連携',
    'review.editions.r3a': '含みません。ビルドの時点で取り除いています。',
    'review.editions.r3b': 'あります。利用者が選んだときだけ動きます。',
    'review.editions.r4': '更新',
    'review.editions.r4a': '自分では更新しません。新しいバージョンのZIPに置き換えます。',
    'review.editions.r4b': '新しいバージョンを見つけると知らせ、利用者が選んだときに切り替わります。',
    'review.editions.r5': '配布物の検証',
    'review.editions.r5a': 'チェックサムと署名付きのビルドの来歴で確かめられます。',
    'review.editions.r5b': 'バージョンごとの署名はありません。',
    'review.network.offline':
      "配布版は、どこにも通信しません。index.html に書かれたContent Security Policy（connect-src 'none'）により、ページからの通信をブラウザが止めます。default-src 'none' などの指定で、外部のスクリプト・画像・フォントも読み込みません。WebAssemblyのコアもファイルの中に埋め込んであり、外から取得しません。",
    'review.network.hosted':
      'Webアプリが通信する先は、次の表のとおりです。ページからの通信はContent Security Policyでこの表のホストに限っていて、ほかのホストへの通信はブラウザが止めます。',
    'review.network.col0': '通信先',
    'review.network.col1': '通信するとき',
    'review.network.col2': 'やり取りするもの',
    'review.network.app': 'アプリの配信元',
    'review.network.appWhen': 'アプリを開いたとき。アプリの画面に戻ったとき（新しいバージョンの確認）。',
    'review.network.appWhat': 'アプリ自身のファイルを受け取ります。シートの内容は送りません。',
    'review.network.nel': '配信網のCloudflare',
    'review.network.nelWhen': 'ChromeやEdgeなどで、アプリの読み込みに失敗したとき。',
    'review.network.nelWhat':
      '失敗の記録（アドレス、エラーの種類、かかった時間など）を、ページではなくブラウザ自身が送ります（Network Error Logging）。シートの内容は含みません。',
    'review.network.googleWhen':
      '「ファイル > Google ドライブ」で、ドライブから開く・ドライブに保存を選んだときだけ。',
    'review.network.googleWhat':
      'Googleアカウントへのサインインと、開くファイル・保存するファイルのやり取りです。アクセスできるのは、この機能で開いたファイルと作ったファイルだけです（drive.file）。',
    'review.network.firewall':
      'プロキシやファイアウォールで制限する場合、アプリを使うだけなら app.refrain-sheet.com を許可すれば足ります。Googleのホストを許可しなければ、Google ドライブ連携だけが使えなくなり、ほかの機能はそのまま使えます。',
    'review.network.links':
      'アプリの中のリンク（「ヘルプ > このアプリについて」のWebアプリとリリース一覧へのリンクや、Markdownの文書やスプレッドシートのセルの中のリンクなど）は、押したときにだけブラウザで開きます。',
    'review.network.landing':
      'この紹介ページ（refrain-sheet.com）は、アプリとは別のサイトです。アクセス解析（Google Analytics）は、ページ下部のバナーで同意したときだけ読み込みます。アプリには、アクセス解析もテレメトリーもありません。',
    'review.network.browser':
      'ブラウザ自身が行う通信（ブラウザの更新の確認や、危険なサイトの確認など）は、アプリではなくブラウザの設定に従います。',
    'review.data.files':
      '開いたファイルは、お使いの端末の中にあります。アプリはファイルをブラウザの中で読み込んで編集し、元のファイルへの上書き（対応するブラウザ）か、ダウンロードで保存します。Refrain Sheetには、ファイルを受け取るサーバーがありません。Google ドライブ連携を使ったときは、ブラウザとGoogle ドライブの間で直接やり取りします。',
    'review.data.browser':
      'ブラウザの中には、次のものが残ります。どれもその端末のブラウザの中だけにあり、開発者には送られません。',
    'review.data.li1': '設定（言語、テーマ、表示など）。',
    'review.data.li2':
      '最近使ったファイルの一覧（対応するブラウザのみ）：ファイル名、日時、ファイルを開き直すための参照で、最大10件です。参照はブラウザが管理するもので、パスではありません。ファイルの中身は保存しません。',
    'review.data.li3': 'SQLクエリの実行履歴と、保存したクエリ。',
    'review.data.li5':
      '「手順として保存」でこの端末に保存した手順（最大50件）：列の見出しと、置換で検索する文字列・置換後の文字列が、そのまま入ります。',
    'review.data.li4':
      'Webアプリだけにあるもの：オフラインでも開くためのアプリ自身のファイル、Google ドライブで最近使ったファイルの名前とファイルID。',
    'review.data.fileUrl':
      '配布版を index.html から開いたときは、最近使ったファイルの一覧、SQLクエリの履歴、保存した手順を保存せず、ページを閉じると消えます。ブラウザによっては、ほかのローカルのHTMLファイルと保存場所を共有するためです。',
    'review.data.token':
      'Google ドライブのアクセストークンは、メモリの上にだけ置きます（有効期間は約1時間）。ページを再読み込みすると消え、localStorage・Cookie・IndexedDBには保存しません。長く使える更新用のトークンは求めません。',
    'review.data.history':
      'RSFファイル（このアプリの表計算の形式）は、変更して保存するたびに、前の版をファイルの中に記録します（バージョン履歴。既定で有効）。RSFファイルを人に渡すと、前の版も一緒に渡ります。渡す前に消すには「ファイル > このファイル > バージョン履歴を削除」を使います。CSVファイルには、こうした情報は加わりません。',
    'review.data.encrypt':
      'RSFファイルは、パスワードで暗号化して保存することもできます（AES-256-GCM、鍵の導出はArgon2id）。パスワードを忘れると、ファイルは開けません。',
    'review.data.clear':
      '最近使ったファイルの一覧は［一覧を消去］で消せます。Webアプリのデータは、ブラウザの設定でこのサイトのデータを削除すると、すべて消えます。',
    'review.license.p1':
      'Refrain SheetはMIT Licenseのオープンソースです。無料で、仕事でも使えます。ソースコードはGitHubで公開しています。',
    'review.license.p2':
      '組み込んでいるライブラリと、WebAssemblyのコア（Rust）が使うクレートは、どれもMIT、ISC、Apache-2.0などの、再配布を認めるライセンスです。一覧と全文は THIRD-PARTY-NOTICES.md にあり、配布版のZIPにも入っています。',
    'review.license.p3':
      'SBOM（CycloneDX形式）は、リリースごとに refrain-sheet-v（バージョン）.sbom.cdx.json として添付し、ZIPの中にも入れています。npmの本番依存パッケージを載せています。',
    'review.license.link': 'THIRD-PARTY-NOTICES.md',
    'review.verify.p':
      '配布版のZIPは、GitHub Actionsがこのリポジトリのソースコードからビルドし、リリースに公開しています。ダウンロードしたZIPがそのビルドの成果物のままであることを、次の2つの方法で確かめられます。',
    'review.verify.sha.h3': '1. チェックサムを照合する',
    'review.verify.sha.p':
      '同じリリースから、ZIPと、名前が .zip.sha256 で終わるファイルをダウンロードし、2つを置いたフォルダで次のコマンドを実行します。「OK」と表示されれば一致しています。',
    'review.verify.sha.win':
      'WindowsではPowerShellで次の2つを実行し、1つ目のHashの値が、2つ目に表示される値の先頭と同じかを見ます（大文字と小文字の違いは無視します）。',
    'review.verify.sha.note':
      'チェックサムで分かるのは、ダウンロードの途中で壊れていないことです。誰がビルドしたかは、次の来歴で確かめます。',
    'review.verify.prov.h3': '2. 署名付きのビルドの来歴を確かめる',
    'review.verify.prov.p':
      'リリースのZIPには、GitHub Actionsが署名したビルドの来歴（SLSA形式のattestation）があります。GitHub CLI（gh）を入れて gh auth login でサインインし、ZIPを置いたフォルダで次のコマンドを実行します。',
    'review.verify.prov.result':
      '「✓ Verification succeeded!」と表示されれば、このZIPは、このリポジトリのリリース用のワークフロー（.github/workflows/release.yml）がGitHub Actionsでビルドしたもので、その後に変更されていません。',
    'review.verify.prov.win':
      'WindowsのPowerShellでは * が展開されないため、ZIPのファイル名を省かずに書きます。',
    'review.update.offline.h3': '配布版',
    'review.update.offline.p1':
      '配布版は、自分では更新しません。通信しないため、新しいバージョンがあるかどうかも確かめません。新しいバージョンは、バージョン番号を付けてGitHubのリリース一覧に公開し、変更点はCHANGELOGに記録しています。',
    'review.update.offline.p2':
      '更新するときは、新しいバージョンのZIPをダウンロードし、上の手順で検証してから展開して、前のバージョンのフォルダと置き換えます。使っているバージョンは「ヘルプ > このアプリについて」で確かめられます。',
    'review.update.offline.p3':
      '新しいバージョンの公開を知るには、GitHubのリポジトリで「Watch > Custom > Releases」を選ぶか、リリースのフィード（releases.atom）を購読します。',
    'review.update.offline.link': 'リリース一覧',
    'review.update.hosted.h3': 'Webアプリ',
    'review.update.hosted.p1':
      'Webアプリは、公開しているサイトの更新に合わせて新しくなります。リリースの間に更新されることもあります。',
    'review.update.hosted.p2':
      'アプリを開いたときと、アプリの画面に戻ったときに、新しいバージョンがあるかを確かめます。見つかると「Refrain Sheetの新しいバージョンがあります。」と表示し、［再読み込みして更新］を押すまでは今のバージョンのまま動きます。保存していない変更があるときは、押しても再読み込みせず、先に保存するよう知らせます。',
    'review.update.hosted.p3':
      '使うバージョンを固定したい場合や、バージョンごとに審査したい場合は、配布版をお使いください。',
    'review.check.lead': '次の3つの方法で、お使いのパソコンで確かめられます。',
    'review.check.devtools.h3': '1. ブラウザの開発者ツールで見る',
    'review.check.devtools.s1': '配布版の index.html を、ChromeかEdgeで開きます。',
    'review.check.devtools.s2':
      'F12キー（Macは ⌥⌘I）で開発者ツールを開き、［ネットワーク］（Network）タブを選びます。',
    'review.check.devtools.s3':
      '［ログを保持］（Preserve log）にチェックを入れ、ページを再読み込みします（Ctrl＋R、Macは ⌘＋R）。',
    'review.check.devtools.s4': 'CSVファイルを開き、セルを編集して、保存します。',
    'review.check.devtools.s5':
      '一覧に並ぶのは、file:// で読み込んだアプリ自身のファイルと、ページの中に埋め込まれた data: の画像だけです。フィルタ欄に次のとおり入れると、それ以外の通信だけが表示され、何も残らないことを確かめられます。',
    'review.check.devtools.hosted':
      'Webアプリで確かめるときは、app.refrain-sheet.com を開き、フィルタ欄に次のとおり入れます。Google ドライブ連携を使うまでは、何も表示されません。',
    'review.check.devtools.ext':
      'ブラウザの拡張機能が通信すると、それも一覧に表示されることがあります。拡張機能がふだんは動かないシークレットウィンドウ（EdgeではInPrivateウィンドウ）で確かめると確実です。',
    'review.check.offline.h3': '2. ネットワークを切って使う',
    'review.check.offline.s1': '機内モードをオンにするか、Wi-Fiを切ってLANケーブルを抜きます。',
    'review.check.offline.s2': '配布版の index.html を開き、CSVファイルを開いて、編集して、保存します。',
    'review.check.offline.s3': 'どの操作も、ネットワークなしで最後まで動きます。',
    'review.check.offline.hosted':
      'Webアプリも、一度開いたあとは、ネットワークがなくても開けます。このとき、Google ドライブ連携は使えません。',
    'review.check.csp.h3': '3. ファイルの中の指定を読む',
    'review.check.csp.p':
      "配布版の index.html をテキストエディタで開き、Content-Security-Policy を検索すると、次のとおり書かれています。connect-src 'none' は、ページからの通信（fetch、XMLHttpRequest、WebSocketなど）をすべて禁じる指定です。require-trusted-types-for 'script' と trusted-types 'none' は、文字列をHTMLやスクリプトとしてページに書き込む操作を、対応するブラウザに拒否させる指定です。",
    'review.contact.p':
      'ご質問や、審査に足りない情報があれば、GitHub Issuesでお知らせください。このページの内容は、ソースコードの中の脅威モデル（knowledge/operations/security-threat-model.md）に基づいています。',
    'review.contact.link': 'GitHub Issues',
    'review.contact.model': '脅威モデル',
    'notFound.meta.title': 'ページが見つかりません | Refrain Sheet',
    'notFound.meta.desc': 'このアドレスのページはありません。',
    'notFound.h1': 'ページが見つかりません',
    'notFound.p':
      'このアドレスのページはありません。アドレスが正しいかお確かめのうえ、トップページからお探しください。',
    'notFound.home': 'トップページへ',
    'guides.meta.title': 'CSVの困りごと別 使い方ガイド｜Refrain Sheet',
    'guides.meta.desc':
      'CSVの文字化け、数字や日付の勝手な変換、取り込みエラー、改行コードの変化。よくある困りごとを、無料の表計算ソフトRefrain Sheetで解決する手順を、試せるサンプルファイルつきで説明します。',
    'guides.name': '使い方ガイド',
    'guides.h1': 'CSVの困りごと別 使い方ガイド',
    'guides.lede':
      'CSVを開いたら文字化けした、先頭の0が消えた、取り込みでエラーになった。そんなときの手順を、困りごとごとにまとめました。どのページにも、そのまま試せるサンプルファイルがあります。',
    'guides.trail.label': 'パンくずリスト',
    'guides.trail.home': 'ホーム',
    'guides.try.h': 'サンプルで試す',
    'guides.try.p':
      'このページの手順は、下のサンプルファイルで試せます。ダウンロードしたファイルを、Webアプリで開いてください。インストールもログインも要りません。',
    'guides.try.download': 'サンプルをダウンロード',
    'guides.try.app': 'Webアプリを開く',
    'guides.more.h': 'ほかの使い方',
  },

  en: {
    'meta.title': 'Free CSV Editor & Lightweight Spreadsheet | Refrain Sheet',
    'meta.desc':
      'Edit CSV files without losing leading zeros, encoding or line endings. A free, lightweight spreadsheet with formulas, filters and pivot tables that runs in your browser — no install, no sign-in.',
    'og.title': 'Edit CSV\nwithout\nbreaking it',
    'og.fact1': 'Free',
    'og.fact2': 'Nothing to install',
    'og.fact3': 'No sign-in',
    'og.alt':
      'Refrain Sheet: edit CSV without breaking it. A figure shows that fixing and saving one cell of a CSV rewrites only that cell’s bytes',
    'a11y.skip': 'Skip to main content',
    'nav.features': 'Features',
    'nav.csv': 'CSV',
    'nav.security': 'Security',
    'nav.compare': 'Compare',
    'nav.faq': 'FAQ',
    'nav.cta': 'Open free',
    'theme.label': 'Theme',
    'theme.system': 'System default',
    'theme.light': 'Light',
    'theme.dark': 'Dark',
    'hero.eyebrow': 'Runs in your browser. Free, nothing to install.',
    'hero.h1': 'A lightweight spreadsheet that edits CSV without breaking it',
    'hero.lead':
      'Leading zeros, encoding and line endings stay exactly as they were. Saving changes only the cells you edited. Sort, filter and total your data with formulas, too.',
    'hero.cta1': 'Open in your browser',
    'hero.cta2': 'Download the offline version',
    'hero.badge1': 'UTF-8, Shift_JIS & more',
    'hero.badge2': 'Works offline',
    'hero.badge3': 'Open source (MIT)',
    'hero.badge4': 'No sign-in, no account',
    'proof.switch': 'Show the figure',
    'proof.before': 'As opened',
    'proof.after': 'One cell fixed and saved',
    'proof.sheet': 'what you edit',
    'proof.bytes': 'what is saved',
    'proof.total': '113',
    'proof.kept': '104',
    'proof.ratio': '--kept: 104; --total: 113',
    'proof.sumBefore': 'Save without an edit, and all 113 bytes stay exactly as they were.',
    'proof.sumAfter':
      'D3 changed from “Low stock” to “Reorder” and saved. Only that cell’s 9 bytes were rewritten; the other 104 bytes are exactly as they were.',
    'demo.file.csv': 'sales.csv',
    'demo.file.rsf': 'sales.rsf',
    'demo.h.name': 'Product',
    'demo.h.qty': 'Qty',
    'demo.h.sales': 'Sales',
    'demo.h.unit': 'Unit price',
    'demo.r1': 'Matcha latte base',
    'demo.r2': 'Ceremonial matcha',
    'demo.r3': 'Hojicha powder',
    'demo.n1': '1',
    'demo.n4': '4',
    'demo.crlf': 'CRLF',
    'demo.step1': 'Open a Shift_JIS CSV with CRLF line endings',
    'demo.step2': 'Type a formula into a cell and press Enter',
    'demo.step3': 'Press Enter again to start editing, and convert it to an RSF spreadsheet',
    'demo.step4': 'Calculated — the original CSV file stays as it was',
    'demo.step5': 'Select D2:D4 and use Fill Down to copy the formula',
    'demo.pause': 'Pause the demo',
    'demo.play': 'Play the demo',
    'demo.csv.h.code': 'Code',
    'demo.csv.h.note': 'Note',
    'demo.csv.old': 'Low stock',
    'demo.csv.new': 'Reorder',
    'demo.csv.step1': 'Open a Shift_JIS CSV with CRLF line endings (it opens protected)',
    'demo.csv.step2': 'Press Start Editing and change one cell',
    'demo.csv.step3': 'Only the edited cell is highlighted',
    'demo.csv.step4': 'Save over the file — only that cell changed',
    'why.h2': 'Opening and saving a CSV can be enough to break it.',
    'why.lead':
      'Open a CSV in a typical spreadsheet app and, depending on how it is opened, values can turn into numbers or dates, or into garbled text. Refrain Sheet keeps them as written.',
    'why.risk': 'May turn into',
    'why.s1h': 'Leading zeros',
    'why.s1v': '0012',
    'why.s1x': '12',
    'why.s1p': 'Codes and employee IDs stay as the text they were written as.',
    'why.s2h': 'Long numbers',
    'why.s2v': '4901234567894',
    'why.s2x': '4.90123E+12',
    'why.s2p': 'Long numbers like barcodes show every digit as written, never in scientific notation.',
    'why.s3h': 'Encoding',
    'why.s3v': 'café',
    'why.s3x': 'cafÃ©',
    'why.s3p': 'The encoding is detected when the file opens and kept when you save.',
    'feat.h2': 'Total it, tidy it, compare it —\nall in a lightweight spreadsheet.',
    'feat.lead':
      "It isn't meant to replace a full office suite. It's for working with the data in front of you, safely and quickly.",
    'stage.label': 'Demo',
    'stage.csv': 'Fix a CSV cell',
    'stage.rsf': 'Use a formula',
    'feat.g1': 'Calculate',
    'feat.g2': 'Tidy and check',
    'feat.g3': 'Beyond CSV',
    'feat.g4': 'Work faster',
    'feat.f1h': 'Formulas and 493 functions',
    'feat.f1p':
      '493 functions including SUMIFS, XLOOKUP, FILTER and UNIQUE, with references across sheets. As you type, functions are suggested and the argument you are on is shown.',
    'feat.f2h': 'Sort and filter',
    'feat.f2p':
      'Narrow down to the rows you need and sort by up to eight columns at once. Filter by dates such as this month or the last 7 days, or keep the top 10. Works on a CSV as it is, and saving writes the same bytes as before.',
    'feat.f3h': 'Data validation and conditional formatting',
    'feat.f3p':
      'Limit what can be entered, color the cells that match a rule, and show how large numbers are with bars and icons. See every rule on the sheet in one list, and choose a number format with a preview.',
    'feat.f4h': 'Totals with SQL',
    'feat.f4p':
      'Query your tables with SQL and see the results in a read-only view. You can also build a query by choosing columns, conditions and groups, without typing SQL.',
    'feat.f5h': 'Compare two tables',
    'feat.f5p': 'Put two tabs side by side and see exactly what differs.',
    'feat.f6h': 'Comments and version history',
    'feat.f6p': 'Leave notes on cells, see which cells changed since an earlier version, and restore it.',
    'feat.f7h': 'XLSX and JSON in and out',
    'feat.f7p':
      'Import and export CSV, JSON and XLSX. XLSX files keep formulas, formatting, pictures and charts; CSV and JSON exports contain values only.',
    'feat.f8h': 'Markdown notes',
    'feat.f8p':
      'Open and save Markdown and plain-text files as they are. Edit Markdown as it looks and tick checklist items with a click. Pick one of five display themes, or make your own with the typeface, text size and colors you like.',
    'feat.f9h': 'Pivot tables',
    'feat.f9p':
      'Nest up to three row fields and set values side by side: sum, count, average, median, distinct count and more. Group dates by year or month, and show a share of the total. Works on a CSV too, and the original table is not changed.',
    'feat.f10h': 'Charts, shapes and pictures',
    'feat.f10p':
      'In an RSF spreadsheet, make bar, line, area, pie or doughnut charts, and place shapes, text boxes, and PNG, JPEG, WebP or SVG pictures.',
    'feat.f11h': 'Printing and PDF',
    'feat.f11p':
      'Set a print area, choose the paper size, orientation and scale, and see how many pages it takes in the preview. To make a PDF, choose Save as PDF in the print dialog.',
    'feat.f13h': 'JSON and YAML files',
    'feat.f13p':
      'Open and save JSON and YAML files as they are, with keys and values in color and line numbers down the side. A syntax error is marked on its line, with what is wrong and how to fix it. See the structure as a tree, too.',
    'feat.f14h': 'Find any command by name',
    'feat.f14p':
      'Type a name, or another word for it such as "dark mode", into Search Actions to find any menu command. Common tasks can be done with the keyboard alone.',
    'feat.f15h': 'Getting Started and samples',
    'feat.f15p':
      'Help > Getting Started walks through the first things to know in six short steps, Terms and How It Works explains saving and encodings in one place, and a sample budget and sample notes are there to try things on.',
    'feat.f16h': 'A toolbar for each kind of file',
    'feat.f16p':
      'Spreadsheets, CSV files, Markdown, JSON and YAML, and plain text each get a toolbar that starts with what works there. Rearrange each one to suit you.',
    'feat.f17h': 'Open from the desktop',
    'feat.f17p':
      'Install the web app from Chrome or Edge on a computer, and open a CSV file from its right-click menu, or with a double-click once Refrain Sheet is the default app.',
    'csv.h2': 'Only the cells you edit change.\nEvery other byte stays the same.',
    'csv.p':
      'No garbled text, no lost leading zeros. CSV files headed back into accounting, payroll or ordering systems are saved just as they were opened. Save without editing and you get a byte-for-byte identical file.',
    'csv.p2':
      "Under the hood, only the edited field's byte range is rewritten; everything else is written back byte for byte from the original file.",
    'csv.k1': 'Leading zeros: kept',
    'csv.k2': 'Encoding: kept',
    'csv.k3': 'Line endings: kept',
    'csv.k5': 'Delimiters and quotes: kept',
    'csv.k6': 'BOM and spaces: kept',
    'csv.k7': 'Broken parts: never auto-repaired',
    'csv.k4': 'Only the cells you edit change',
    'csv.alt': 'Refrain Sheet with a Shift_JIS CSV open; only the edited cell is highlighted',
    'csv.cap':
      'A Shift_JIS sales ledger open in Refrain Sheet. Only the edited cell is highlighted, and the status bar shows the encoding, delimiter and line endings.',
    'csv.f1h': 'Encoding detection, and reopen with another',
    'csv.f1p':
      'UTF-8 (with or without BOM), UTF-16, Shift_JIS / CP932 and EUC-JP are detected on open. If the guess is wrong, reopen the file with the encoding you choose. The original bytes do not change.',
    'csv.f2h': 'Choose the format when you save',
    'csv.f2p':
      'Save with Options lets you pick the encoding, BOM and line endings. If the chosen encoding cannot represent a character, the save stops first and tells you which cells.',
    'csv.f3h': 'No conversion to numbers or dates',
    'csv.f3p': '"0123", "2024-01-01" and 16-digit IDs all stay exactly as written.',
    'csv.f4h': 'Broken CSV is diagnosed, not repaired',
    'csv.f4p':
      'Unclosed quotes and field-count mismatches are listed with their rows and columns. Nothing is fixed automatically, and you decide whether to open the file.',
    'csv.f5h': 'Files open read-only',
    'csv.f5p':
      'Existing files open protected, so nothing changes by accident. To make an edit, press Start Editing in the bar above the table, or just type and press Enter to start editing.',
    'csv.f6h': 'Japanese input and the keyboard',
    'csv.f6p':
      'While you compose Japanese text, Enter and the arrow keys belong to the input method; the cell only receives the confirmed text. Press Alt+/ (Option+/ on a Mac) to find any menu command by name and run it from the keyboard alone.',
    'csv.more.h3': 'Fix a whole column at once, and still only those cells change.',
    'csv.more.p':
      "The monthly clean-up of a CSV file can happen right here. Tidy a column's values, delete duplicate rows, and check every change in a list before you save. Whatever you do, the encoding and line endings stay, and every row and cell you did not touch is saved byte for byte.",
    'csv.more.alt':
      "Refrain Sheet's Edited Cells list for a Shift_JIS member list: the 10 cells changed by padding member numbers to six digits and making half-width katakana readings full-width, before and after, with the encoding and line endings shown as unchanged",
    'csv.more.cap':
      'The edited-cells list after padding member numbers with zeros and evening out full-width and half-width readings: the 10 changed cells before and after, and the encoding, line endings and other cells that stay as they are.',
    'csv.m1h': 'Tidy a column in one step',
    'csv.m1p':
      'Data > Clean Up Values fixes a whole column at once: spaces before and after values, full-width and half-width characters, letter case, line breaks in cells, padding numbers with zeros, and replacing text in the column. Before anything changes, see how many cells will and the first few before and after; one Ctrl+Z undoes it all.',
    'csv.m2h': 'Delete rows, and duplicate rows',
    'csv.m2p':
      'Delete rows from a CSV file as it is. Remove Duplicate Rows deletes each row whose values in the columns you choose repeat an earlier row, keeping the first. Saving drops only the bytes of the deleted rows.',
    'csv.m3h': 'Save the work as steps for next month',
    'csv.m3p':
      "Save what you did with Clean Up Values and Remove Duplicate Rows with Save as Steps, and Run Steps does it all again to next month's CSV of the same shape. Columns are found by their headings, so it still works when they move.",
    'csv.m4h': 'Notes above the table open without a warning',
    'csv.m4p':
      'A CSV file with # notes above its table, such as a Google Analytics 4 report, opens as it is. Remove the notes in one step from the bar above the table, and save that as a step too.',
    'csv.m5h': 'Spot characters that may not import',
    'csv.m5p':
      'Data > Validation > Check Characters lists the cells that hold platform-dependent characters such as ① and ㈱, invisible ones such as zero-width spaces, half-width katakana, or characters the encoding you save in cannot hold. It only reads the file.',
    'csv.m6h': 'See every change before you save',
    'csv.m6p':
      'The edited-cell count in the status bar opens a list of each edited cell with its value before and after. Export the list as a CSV file for whoever checks the changes.',
    'use.h2': 'For the everyday trouble with business CSV files.',
    'use.c1t': 'Accounting and tax',
    'use.c1h': 'Account codes lose their leading zero and the import fails',
    'use.c1p':
      'Codes stay as text, so you can fix journal and filing CSVs without disturbing the required columns or the Shift_JIS encoding.',
    'use.c2t': 'HR and payroll',
    'use.c2h': 'Employee IDs and times turn into numbers or dates',
    'use.c2p':
      'Values are never type-inferred, so leading zeros in employee IDs and postal codes, and "HH:mm" times, stay exactly as written.',
    'use.c3t': 'Orders and e-commerce',
    'use.c3h': 'A barcode number shows up as 4.9E+12',
    'use.c3p':
      'Long numbers show every digit as written, never in scientific notation. Your partner’s column order, delimiter and quoting stay as they were.',
    'use.c4t': 'Totals and checks',
    'use.c4h': 'You want to total an exported CSV to check it',
    'use.c4p':
      'Total it on the CSV itself with a pivot table or SQL. For formulas, convert it to an RSF spreadsheet. Neither changes the original CSV file.',
    'use.c5t': 'Troubleshooting',
    'use.c5h': 'A CSV is broken and you can’t tell where',
    'use.c5p':
      'See unclosed quotes and mismatched field counts with their row and column, without any automatic repair. Cells with platform-dependent characters such as ① and ㈱, or invisible ones such as zero-width spaces, can be listed too.',
    'use.c6t': 'Monthly reports',
    'use.c6h': 'You fix the same monthly CSV download the same way every time',
    'use.c6p':
      "Save trimming spaces, padding with zeros and removing duplicate rows as steps, and run them on next month's file in one go. The notes above a Google Analytics 4 report can be removed as one of the steps.",
    'use.more': 'See the how-to guides for these problems',
    'mobile.h2': 'On a phone or tablet, too.\nEvery command, within reach.',
    'mobile.lead':
      'Open it in the browser on a phone or tablet and it works the same way. Where the controls sit follows the size and orientation of the screen.',
    'mobile.p1h': 'Everyday commands at the bottom',
    'mobile.p1p':
      'On a phone, Undo, Type, Format, Insert and All Actions sit at the bottom of the screen. All Actions lists every menu command, and finds one by name too.',
    'mobile.p2h': 'What you type, above the keyboard',
    'mobile.p2p':
      "On a phone, tapping a cell only selects it, so the keyboard stays out of the way. Double-tap, or press Type at the bottom, and the cell's reference and your text show right above the keyboard, with Discard and Apply beside them.",
    'mobile.p3h': 'Drag to select, hold for the menu',
    'mobile.p3p':
      'Drag the round grip at the corner of the selection to make it bigger or smaller. Press and hold to open the menu that a right-click opens.',
    'mobile.p4h': 'On a tablet, the table keeps its width',
    'mobile.p4p':
      'On a tablet held upright, panels such as Sort and Filter open below the table, and move beside it when you turn the tablet sideways.',
    'mobile.alt1':
      'Refrain Sheet on a phone with a CSV file open and one cell edited: only that cell is highlighted, and Undo, Type, Format, Insert and All Actions sit at the bottom of the screen',
    'mobile.alt2':
      'All Actions on a phone: a Search Actions field at the top, with the menu commands below it',
    'mobile.cap': 'On a phone: a CSV file with one cell edited (left), and All Actions (right).',
    'sec.h2': 'Keep confidential data on your own computer.',
    'sec.lead':
      "Nothing uploaded, nothing executed, nothing hidden. Everything you need to check it against your company's policies.",
    'sec.c1h': 'Nothing is uploaded',
    'sec.c1p':
      'Files are processed inside your browser. Nothing is sent anywhere unless you choose to use Google Drive.',
    'sec.c2h': 'No scripts are run',
    'sec.c2p': 'Cell contents are always shown as plain text. HTML or scripts hidden in a file never run.',
    'sec.c3h': 'Open source',
    'sec.c3p':
      'Open source under the MIT license, so anyone can inspect it. Distributed as a single HTML file.',
    'sec.c4h': 'The offline version never connects',
    'sec.c4p':
      'The downloadable offline version blocks every network connection with its Content Security Policy.',
    'sec.c5h': 'Few dependencies, known origins',
    'sec.c5p':
      'Third-party libraries are kept to a minimum and no install scripts are run. Releases come with SHA-256 checksums, an SBOM and signed build provenance.',
    'sec.c6h': 'Google Drive, only when you use it',
    'sec.c6p':
      'The web app talks to Google only when you choose Open from Drive or Save to Drive. It can reach only the files opened or created through this feature (drive.file).',
    'sec.c7h': 'RSF files can be password-encrypted',
    'sec.c7p':
      'An RSF file can be saved encrypted with AES-256-GCM, with the key derived by Argon2id. The password must be at least 12 characters. A lost password cannot be recovered.',
    'sec.more': 'For IT and security review: where it connects, where data is kept, and how to check',
    'off.h2': 'Open the offline version in four steps.',
    'off.lead':
      'The offline version is a download that works on a computer with no network connection. Unzip it and open the index.html inside in your browser; there is nothing to install.',
    'off.f1': 'The files of a release, with a mark on the .zip whose name starts with refrain-sheet-v',
    'off.f1tag': 'Click this',
    'off.s1h': 'Download the ZIP from Releases',
    'off.s1p':
      'On the GitHub releases list, under Assets of the top release, click the .zip whose name starts with refrain-sheet-v. The two Source code files are the source code, for developers.',
    'off.f2': 'Unzipping the ZIP makes a folder of the same name',
    'off.f2do': 'Unzip',
    'off.s2h': 'Unzip it',
    'off.s2p':
      'On Windows, right-click it and choose Extract All. On a Mac, double-click it. Keep the folder somewhere you will not delete it, such as Documents.',
    'off.f3': 'The files in the folder, with a mark on index.html',
    'off.f3tag': 'Double-click',
    'off.s3h': 'Open index.html',
    'off.s3p':
      'Double-click index.html in the folder, and the app opens in your browser. If file extensions are hidden, it shows as index.',
    'off.f4':
      'The address starts with file://. Press Ctrl and D on Windows, or ⌘ and D on a Mac, to bookmark it',
    'off.s4h': 'Bookmark it',
    'off.s4p':
      'Press Ctrl+D (⌘D on a Mac) to bookmark the page, and open it from the bookmark next time. If you move the folder, bookmark it again.',
    'off.cta': 'Open the releases list',
    'cmp.h2': 'How it differs from a typical spreadsheet app',
    'cmp.lead':
      "It isn't meant to replace a full office suite. The difference is in how a CSV is opened and saved, and in how quickly you can start.",
    'cmp.col0': 'What to compare',
    'cmp.col1': 'Typical spreadsheet apps',
    'cmp.col2': 'Refrain Sheet',
    'cmp.r1': 'Saving without any edits',
    'cmp.r1a': 'Depending on how the file is opened, encoding, quotes or line endings may change',
    'cmp.r1b': 'Byte-for-byte identical to the original',
    'cmp.r2': 'Fixing a single cell',
    'cmp.r2a': 'Depends on the product and settings',
    'cmp.r2b': 'Every byte outside the edited cell is kept',
    'cmp.r3': 'Leading zeros, dates, long IDs',
    'cmp.r3a': 'May be converted to numbers or dates for display or calculation',
    'cmp.r3b': 'Stay exactly as written',
    'cmp.r4': 'Shift_JIS CSV files',
    'cmp.r4a': 'Text may be garbled depending on how the file is opened',
    'cmp.r4b': 'Encoding detected and kept on save',
    'cmp.r5': 'Broken CSV files',
    'cmp.r5a': 'Depends on the product',
    'cmp.r5b': 'Opened as they are, with the problems pointed out',
    'cmp.r6': 'Formulas, functions, formatting',
    'cmp.r6a': 'A very wide range',
    'cmp.r6b':
      '493 functions, pivot tables and charts. Formulas and formatting are used in an RSF spreadsheet.',
    'cmp.r7': 'Getting started',
    'cmp.r7a': 'May need an install or an account',
    'cmp.r7b': 'Just open it in a browser — no sign-in, no account',
    'cmp.note':
      "Typical spreadsheet apps behave differently by product, version and settings. Refrain Sheet's behavior can be checked against its README and test suite.",
    'faq.h2': 'Frequently asked questions',
    'faq.q0': 'What is Refrain Sheet?',
    'faq.a0':
      'Refrain Sheet is a free, lightweight spreadsheet and CSV editor that edits and saves CSV files just as they were opened. Saving changes only the cells you edited: leading zeros, the character encoding (UTF-8, Shift_JIS, EUC-JP), line endings and quotes stay as they were. For formulas and multiple sheets, you convert the file to an RSF spreadsheet. It comes as a web app that runs in your browser and as an offline version that works without a network, and neither needs an install or an account. It is open source under the MIT license.',
    'faq.q10': 'Is it free?',
    'faq.a10':
      'Yes. It is open source under the MIT license, with no account needed. Use the web app in your browser, or download the offline version.',
    'faq.q2': 'Is it a replacement for Excel?',
    'faq.a2':
      'No — it has a different purpose. Refrain Sheet is a lightweight spreadsheet for handling your data without breaking it, and Excel compatibility is not claimed. CSV files are edited as they are; for formulas and formatting you convert to an RSF spreadsheet.',
    'faq.q8': 'How do I keep leading zeros in a CSV file?',
    'faq.a8':
      'You don’t have to do anything. Values are never type-inferred, so "0123" or a number of 16 digits or more is handled as the text it is written as and written back unchanged on save. Whether the receiving system accepts that value depends on that system, so check its specification beforehand.',
    'faq.q4': 'Will a Shift_JIS CSV turn into garbled text?',
    'faq.a4':
      'No. The encoding is detected when the file opens, and the file is written back in the same encoding; if the detection is wrong, you can reopen the file with a chosen encoding. Supported encodings are UTF-8 (with or without BOM), UTF-16, Shift_JIS / CP932 and EUC-JP. UTF-32 and ISO-2022-JP are not supported; such files still open with a best-effort interpretation and a warning, and their bytes remain untouched.',
    'faq.q19': 'Can it open tab-separated (TSV) or semicolon-separated files?',
    'faq.a19':
      'Yes. The delimiter is detected among comma, semicolon and tab, and if the guess is wrong you can reopen the file with a chosen delimiter. Saving writes the file back with its original delimiter. Files named .tsv open the same way as CSV files. JSONL files (.jsonl and .ndjson, one JSON object on each line) also open as a table you can edit.',
    'faq.q18': 'Can it open XLSX files?',
    'faq.a18':
      'Yes, and you can edit it and save it to the same file. It opens with its formulas, formatting, merged cells, links, column widths, table styles, conditional formatting, comments, pictures, charts and more. Saving rewrites only what you changed, such as values, formulas, formatting, merged cells, links, tables, column widths, comments, filters, pictures, shapes, charts, and inserted, deleted, hidden or shown rows, columns and sheets; anything the app does not support, such as macros, stays in the file as it was. Changes an XLSX file cannot hold are listed before you save, and you can save everything as a new RSF file instead. You can also export a table as an XLSX file.',
    'faq.q6': 'Can I add formulas or colors while keeping the file a CSV?',
    'faq.a6':
      'Formulas and formatting (bold, color, borders) need an RSF spreadsheet, and you convert to RSF explicitly when you want them. Sorting, filtering, pivot tables, Clean Up Values, and deleting rows or duplicate rows work on a CSV as it is. Converting does not change the original CSV file, and formatting never changes a cell’s value, formula results or CSV export.',
    'faq.q17': 'What is an RSF file?',
    'faq.a17':
      'RSF (Refrain Sheet Format, with the .rsf extension) is Refrain Sheet’s spreadsheet file format. One file holds formulas, multiple sheets, cell formatting, charts and pictures, and version history. To use formulas or formatting with a CSV file, you convert it to RSF, and the original CSV file stays as it was. An RSF file can also be saved encrypted with a password. Inside, it is JSON compressed with Zstandard, and the specification is published on GitHub.',
    'faq.q1': 'Is my data sent anywhere?',
    'faq.a1':
      'Not during normal editing. Files are read inside the browser and saved back to your own device. Only when you use the Google Drive integration in the web app are files exchanged, at your request, directly between your browser and Google Drive.',
    'faq.q11': 'Can I use it on a computer that isn’t connected to the internet?',
    'faq.a11':
      'Yes. Download the offline version (ZIP) from the releases page, unzip it and open index.html in your browser. It works from file:// and never connects to the network. The web app also works offline after your first visit.',
    'faq.q20': 'Which computers and browsers does it work on?',
    'faq.a20':
      'It works in Chrome, Edge, Firefox and Safari. Because it runs in the browser, it works on Windows, Mac and Linux computers, and in the browser on a phone or tablet. Saving over the original file works in Chromium-based browsers (Chrome, Edge and others); other browsers save by downloading.',
    'faq.q3': 'How large a file can it open?',
    'faq.a3':
      'The default limit is 512 MiB (adjustable from 16 MiB to 2 GiB) and oversized files are refused before their bytes are read. Rendering is virtualized, but files of hundreds of megabytes can still feel slow. An RSF spreadsheet recalculates mainly the formulas that depend on the cell you change; in our benchmark, a workbook with one million rows and two million formulas recalculated in about 0.1 seconds after an edit.',
    'faq.q9': 'Can I open a broken CSV file?',
    'faq.a9':
      'Yes. Problems such as unclosed quotes or field-count mismatches are listed with their rows and columns, and you choose whether to open the file without any automatic repair. Broken regions are kept byte-for-byte unless you edit them, but there is no guarantee the receiving system will accept the damaged data.',
    'faq.q5': 'Can it overwrite the original file?',
    'faq.a5':
      'In Chromium-based browsers (Chrome, Edge and others), yes. Firefox and Safari save by downloading instead, and the app tells you which kind of save happened.',
    'faq.q7': 'Does this introduction page use analytics?',
    'faq.a7':
      'Only this introduction page (refrain-sheet.com) may use Google Analytics, to measure visits. It loads only if you choose "Accept" in the consent banner at the bottom of the page, and you can change that choice anytime from "Cookie settings" in the footer. The app itself (app.refrain-sheet.com), where you edit CSVs, is served separately and contains no analytics.',
    'faq.q12': 'Do I need to sign in or create an account?',
    'faq.a12':
      'No. Open the web app in your browser and start right away. You are asked to sign in to a Google account only when you use the Google Drive integration.',
    'faq.q13': 'Is there an English interface or a dark theme?',
    'faq.a13':
      'Yes. The interface switches between Japanese and English, and the theme can follow your system setting or be set to light or dark. Display settings never change the contents of your files.',
    'faq.q14': 'Can I use it on a phone or tablet?',
    'faq.a14':
      'Yes, in the browser. You can also add the web app to your home screen and open it like an app. On a phone, the everyday commands sit at the bottom of the screen, and what you type into a cell shows right above the keyboard. On a touch screen, buttons are sized for a finger, and pressing and holding opens the menu a right-click opens.',
    'faq.q16': 'Can I protect a file with a password?',
    'faq.a16':
      'Yes. An RSF spreadsheet can be saved encrypted with a password, using AES-256-GCM. The password must be at least 12 characters and is case-sensitive. Only RSF files can be encrypted; CSV files are not included. If the password is lost, the file cannot be opened and cannot be recovered.',
    'faq.q21': 'Can I check what I changed before I save?',
    'faq.a21':
      'Yes. The count of edited cells, under Details in the status bar, opens a list of every cell you edited with its value before and after, and shows that the encoding, the line endings and the bytes of every cell you did not edit stay as they are. Export List as CSV writes the list to a UTF-8 CSV file you can give to whoever checks the changes. The edited file itself is not changed.',
    'faq.q22': 'Can I check a CSV for platform-dependent or invisible characters?',
    'faq.a22':
      'Yes. In a CSV file, Data > Validation > Check Characters lists the cells that hold platform-dependent characters such as ①, ㈱ and 髙 (the vendor extensions of Shift_JIS / CP932), invisible characters such as zero-width spaces and control characters, half-width katakana, and characters the encoding you save in cannot represent. Choosing an entry goes to the cell. It only reads the file, so it works on a protected file too.',
    'faq.q23': 'Can it open a CSV downloaded from Google Analytics 4 (GA4)?',
    'faq.a23':
      "Yes. A CSV file with # notes above its table, such as the report name and date range in a GA4 download, opens without a warning. Remove Notes, on the bar above the table, deletes those rows in one step that Ctrl+Z undoes, and saving writes the table's rows exactly as they were in the file. If you do this every month, save the notes removal and your clean-up as steps.",
    'faq.q24': 'Can I open a CSV file with a double-click?',
    'faq.a24':
      'Yes, once the web app is installed from Chrome or Edge on a computer. Right-click a CSV file and open it with Refrain Sheet, or make Refrain Sheet the default app for CSV files so a double-click opens it. The first time, the browser asks whether Refrain Sheet may open the file. A file opened while the app is open becomes a new tab in that window. TSV, RSF, Markdown, JSON and YAML files work the same way. The offline version (index.html) cannot do this.',
    'start.h2': 'Get started in three steps.',
    'start.s1h': 'Open it in your browser',
    'start.s1p': 'No install, no sign-in, no account.',
    'start.s2h': 'Drag and drop a CSV file',
    'start.s2p': 'The encoding is checked as it opens. Your file never leaves your computer.',
    'start.s3h': 'Edit and save',
    'start.s3p':
      'Press Start Editing on the bar above the table, then make your changes. Only what you changed is changed.',
    'start.cta1': 'Open in your browser',
    'start.cta2': 'Download the offline version',
    'start.cta3': 'View the source on GitHub',
    'start.cta4': 'How to open the offline version',
    'footer.tagline': 'A lightweight spreadsheet that edits CSV without breaking it',
    'footer.l1': 'Web app',
    'footer.l2': 'GitHub',
    'footer.l3': 'Releases',
    'footer.l4': 'Docs',
    'footer.privacy': 'Cookie settings',
    'footer.privacyPolicy': 'Privacy Policy',
    'footer.terms': 'Terms of Service',
    'footer.guides': 'How-to guides',
    'footer.review': 'For IT review',
    'footer.note': 'MIT License · The official introduction page for Refrain Sheet',
    'consent.text':
      'This page (refrain-sheet.com) uses Google Analytics to understand visits. It loads only with your consent, which you can withdraw at any time. The app itself (app.refrain-sheet.com), where you edit CSVs, contains no analytics.',
    'consent.decline': 'Decline',
    'consent.accept': 'Accept',
    'privacy.meta.title': 'Privacy Policy | Refrain Sheet',
    'privacy.meta.desc':
      "How Refrain Sheet's introduction page (refrain-sheet.com) and hosted app (app.refrain-sheet.com) handle data, including analytics and the Google Drive integration.",
    'privacy.h1': 'Privacy Policy',
    'privacy.intro.p':
      "This page explains how information is handled on Refrain Sheet's introduction page (refrain-sheet.com) and hosted app (app.refrain-sheet.com). The downloadable build, which runs fully offline in the browser, makes no network requests at all and is not covered by this policy.",
    'privacy.analytics.h2': 'Analytics on the introduction page',
    'privacy.analytics.p1':
      'The introduction page (refrain-sheet.com) may use Google Analytics to understand visits. It loads only if you choose "Accept" in the consent banner at the bottom of the page; the script never loads otherwise. You can change that choice anytime from "Cookie settings" in the footer.',
    'privacy.analytics.p2':
      'The information that may be collected is whatever Google Analytics collects by default — pages viewed, referrer, approximate location, and device/browser type. This site does not intentionally collect personally identifying information such as your name or email address.',
    'privacy.analytics.googleLink': 'Google Privacy Policy',
    'privacy.drive.h2': 'The hosted app and the Google Drive integration',
    'privacy.drive.p1':
      'The hosted app (app.refrain-sheet.com) asks you to sign in to Google, via Google Identity Services, only when you choose "Open from Drive" or "Save to Drive". The requested permission (scope) is drive.file only, limited to files you opened or created through this feature — it cannot access any other file in your Drive.',
    'privacy.drive.p2':
      "The access token is kept only in the browser's memory and is gone on reload or when the tab is closed. It is never written to localStorage, cookies, or IndexedDB.",
    'privacy.drive.p3':
      'File contents pass directly between your browser and Google Drive; they never pass through a server operated by Refrain Sheet, because Refrain Sheet has no server-side backend.',
    'privacy.drive.googleLink': 'Google Privacy Policy',
    'privacy.app.h2': 'The CSV editor itself',
    'privacy.app.p':
      'Unless you use the Google Drive integration, opening, editing, and saving a CSV makes no network requests at all. Files are processed entirely inside your browser and are never sent anywhere.',
    'privacy.storage.h2': 'Cookies and local storage',
    'privacy.storage.p':
      "Your analytics consent choice on the introduction page, and the theme if you pick Light or Dark, are stored in your browser's localStorage. You can delete them at any time from your browser's settings.",
    'privacy.storage.app':
      'The hosted app keeps the following in your browser (localStorage, IndexedDB, Cache Storage, and similar storage). All of it stays in this browser and is never sent to the developer. None of it is written into the files you edit.',
    'privacy.storage.li1':
      'Settings such as language, theme, display, toolbar, status bar, and printing, and the colors and actions you used recently',
    'privacy.storage.li2':
      'The "Open Recent…" list: file names, when each was opened, and a reference the browser uses to reopen the file (in browsers that support it). For Google Drive files, the file name and its Drive file ID. File contents are never stored.',
    'privacy.storage.li3': 'Your SQL query history and saved queries',
    'privacy.storage.li5':
      'Steps saved on this device with "Save as Steps…" (up to 50): they hold the column headings and the text to find and replace exactly as typed.',
    'privacy.storage.li4': "The app's own files, so it can open offline",
    'privacy.storage.clear':
      "You can clear the recent files list from File > Open Recent…, the query history in the SQL Query dialog, and saved steps in the Run Steps… dialog. Deleting this site's data in your browser's settings removes all of it. If an AI model downloaded with the AI assistant that earlier versions of the hosted app had is still in your browser, the hosted app deletes it when it opens.",
    'privacy.changes.h2': 'Changes to this policy',
    'privacy.changes.p':
      'This policy may be updated as features change or as required by law. Material changes will be reflected on this page.',
    'privacy.contact.h2': 'Contact',
    'privacy.contact.p':
      'For privacy questions or requests, please reach out via the GitHub Issues linked below. Developer: 0x0da160.',
    'privacy.contact.link': 'GitHub Issues',
    'terms.meta.title': 'Terms of Service | Refrain Sheet',
    'terms.meta.desc': "The terms for using Refrain Sheet's introduction page and hosted app.",
    'terms.h1': 'Terms of Service',
    'terms.intro.p':
      'These Terms govern your use of Refrain Sheet\'s introduction page (refrain-sheet.com) and hosted app (app.refrain-sheet.com, together "the Service"). By using the Service, you agree to these Terms.',
    'terms.license.h2': 'License',
    'terms.license.p':
      "Refrain Sheet's source code is published under the MIT License. That license governs the source code, including the downloadable build.",
    'terms.license.link': 'MIT License (LICENSE file)',
    'terms.asis.h2': 'Provided "as is"',
    'terms.asis.p':
      'The Service is provided "AS IS", without warranty of any kind, express or implied, including merchantability or fitness for a particular purpose. The developer is not liable for any damages arising from your use of the Service. Always back up important data, such as CSV files, before editing.',
    'terms.prohibited.h2': 'Prohibited use',
    'terms.prohibited.p':
      "Do not use the Service to violate any law, to place undue load on the Service or its infrastructure, to exploit a vulnerability, or to otherwise interfere with the Service's normal operation.",
    'terms.third.h2': 'Third-party services',
    'terms.third.p':
      "The Service may use third-party services, such as Google Analytics on the introduction page (only with consent) and the Google Drive integration in the hosted app. Use of those services is separately governed by each provider's own terms and privacy policy.",
    'terms.changes.h2': 'Changes to these Terms',
    'terms.changes.p':
      'These Terms may change without notice as features change or as required by law. Continuing to use the Service after a change means you accept the revised Terms.',
    'terms.governing.h2': 'Governing law and contact',
    'terms.governing.p':
      'These Terms do not name a specific governing law or jurisdiction, kept informal in the same spirit as the MIT License. For questions or feedback about the Service, please reach out via the GitHub Issues linked below. Developer: 0x0da160.',
    'terms.governing.link': 'GitHub Issues',
    'review.meta.title': 'For IT and security review | Refrain Sheet',
    'review.meta.desc':
      'For people who approve software at work: where Refrain Sheet connects, where data is kept, its license and SBOM, how to verify a download, how updates work, and how to check for yourself that it makes no network connections.',
    'review.h1': 'For IT and security review',
    'review.intro.p':
      'This page is for the people who decide whether Refrain Sheet may be used at work, such as IT or security staff. Everything on it can be checked against the published source code, the release files and your own browser.',
    'review.toc': 'On this page',
    'review.summary.h2': 'In short',
    'review.editions.h2': 'The offline version and the web app',
    'review.network.h2': 'Network destinations',
    'review.data.h2': 'Where data is kept',
    'review.license.h2': 'License and SBOM',
    'review.verify.h2': 'Verifying a download',
    'review.update.h2': 'How updates work',
    'review.check.h2': 'Check for yourself that it makes no connections',
    'review.contact.h2': 'Contact',
    'review.summary.li1':
      'A CSV and spreadsheet editor that runs entirely in the browser. There is no server-side processing and no account. Files you open are read, edited and saved inside the browser.',
    'review.summary.li2':
      'The offline version you download connects to nothing. The web app (app.refrain-sheet.com) connects only to the site that serves it, and otherwise only when a person uses Google Drive.',
    'review.summary.li3':
      'Free and open source under the MIT License. Each release of the offline version comes with a SHA-256 checksum, an SBOM (CycloneDX) and signed build provenance.',
    'review.summary.li4':
      'Made by 0x0da160 (GitHub). It is provided as is, with no warranty and no support contract (see the Terms of Service). Questions are welcome on GitHub Issues.',
    'review.editions.p':
      'Where connections outside your organization are not allowed, or where you want to review one fixed version, we recommend the offline version.',
    'review.editions.col0': 'Item',
    'review.editions.col1': 'Offline version',
    'review.editions.col2': 'Web app',
    'review.editions.r1': 'How to use',
    'review.editions.r1a':
      'Download the ZIP from the GitHub releases list, unzip it, and open the index.html inside in a browser.',
    'review.editions.r1b':
      'Open app.refrain-sheet.com in a browser. It can also be installed from the browser.',
    'review.editions.r2': 'Network',
    'review.editions.r2a': 'None. Its Content Security Policy forbids the page from making any connection.',
    'review.editions.r2b': 'Only the destinations in the table under "Network destinations".',
    'review.editions.r3': 'Google Drive',
    'review.editions.r3a': 'Not included: they are removed when it is built.',
    'review.editions.r3b': 'Included. They run only when a person chooses them.',
    'review.editions.r4': 'Updates',
    'review.editions.r4a': 'Never updates itself. You replace it with the ZIP of a newer version.',
    'review.editions.r4b': 'Tells you when it finds a newer version, and switches when the person chooses.',
    'review.editions.r5': 'Verifying the download',
    'review.editions.r5a': 'With the checksum and the signed build provenance.',
    'review.editions.r5b': 'No per-version signature.',
    'review.network.offline':
      "The offline version connects to nothing. The Content Security Policy written in its index.html (connect-src 'none') makes the browser stop every connection from the page, and default-src 'none' and the other directives keep it from loading outside scripts, images or fonts. The WebAssembly core is embedded in the files too, never fetched.",
    'review.network.hosted':
      "The web app connects only to the destinations below. Its Content Security Policy limits the page's connections to these hosts, and the browser stops any connection to another host.",
    'review.network.col0': 'Destination',
    'review.network.col1': 'When',
    'review.network.col2': 'What is exchanged',
    'review.network.app': 'The site that serves the app',
    'review.network.appWhen':
      'When the app is opened, and when you come back to it (to look for a newer version).',
    'review.network.appWhat': "The app's own files are received. Nothing from your sheets is sent.",
    'review.network.nel': "Cloudflare, the app's delivery network",
    'review.network.nelWhen': 'In Chrome, Edge and similar browsers, when loading the app fails.',
    'review.network.nelWhat':
      'A record of the failure (the address, the kind of error, how long it took and the like), sent by the browser itself, not by the page (Network Error Logging). It contains nothing from your sheets.',
    'review.network.googleWhen':
      'Only when Open from Drive or Save to Drive is chosen under File > Google Drive.',
    'review.network.googleWhat':
      'Signing in to a Google account, and the files being opened or saved. The app can reach only files opened or created through this feature (drive.file).',
    'review.network.firewall':
      'If you restrict traffic with a proxy or firewall, allowing app.refrain-sheet.com is enough to use the app. If the Google hosts are not allowed, only Google Drive stops working, and everything else works as before.',
    'review.network.links':
      'Links in the app, such as those to the web app and the releases list in Help > About Refrain Sheet, or links in a Markdown document or in the cells of a spreadsheet, open in the browser only when clicked.',
    'review.network.landing':
      'This introduction page (refrain-sheet.com) is a separate site from the app. It loads analytics (Google Analytics) only if you accept in the banner at the bottom of the page. The app has no analytics and no telemetry.',
    'review.network.browser':
      "Connections the browser makes on its own, such as checking for browser updates or for dangerous sites, follow the browser's settings, not the app.",
    'review.data.files':
      'Files you open stay on your device. The app reads and edits them inside the browser, and saves by writing back to the original file (in browsers that support it) or as a download. Refrain Sheet has no server that receives files. When Google Drive is used, files go directly between the browser and Google Drive.',
    'review.data.browser':
      'The browser keeps the following. All of it stays in that browser on that device and is never sent to the developer.',
    'review.data.li1': 'Settings, such as language, theme and view.',
    'review.data.li2':
      "The recently opened files list (in browsers that support it): each file's name, the time, and a reference for reopening it, up to 10 entries. The reference is managed by the browser and is not a path. File contents are not stored.",
    'review.data.li3': 'SQL query history and saved queries.',
    'review.data.li5':
      'Steps saved on this device with Save as Steps (up to 50): they hold the column headings and the text to find and replace exactly as typed.',
    'review.data.li4':
      "In the web app only: the app's own files, so it opens offline; and the names and file IDs of Google Drive files used recently.",
    'review.data.fileUrl':
      'When the offline version is opened from its index.html, the recently opened files list, the SQL query history and saved steps are not stored and are gone when the page closes, because some browsers give every local HTML file the same storage.',
    'review.data.token':
      'The Google Drive access token is kept in memory only (it lasts about an hour). It is gone when the page reloads and is never stored in localStorage, cookies or IndexedDB. No long-lived refresh token is requested.',
    'review.data.history':
      "An RSF file (the app's spreadsheet format) records the previous version inside the file each time it is changed and saved (version history, on by default). If you give an RSF file to someone, the earlier versions go with it. To remove them first, use File > This File > Clear Version History. Nothing of this kind is added to CSV files.",
    'review.data.encrypt':
      'RSF files can also be saved encrypted with a password (AES-256-GCM, with the key derived by Argon2id). If the password is forgotten, the file cannot be opened.',
    'review.data.clear':
      "The recently opened files list is cleared with Clear List. Deleting this site's data in the browser settings removes everything the web app kept.",
    'review.license.p1':
      'Refrain Sheet is open source under the MIT License. It is free, including for use at work. The source code is public on GitHub.',
    'review.license.p2':
      "The libraries it includes, and the crates its WebAssembly core (Rust) uses, are all under licenses that allow redistribution, such as MIT, ISC and Apache-2.0. The list and the full texts are in THIRD-PARTY-NOTICES.md, which is also inside the offline version's ZIP.",
    'review.license.p3':
      'An SBOM (CycloneDX) is attached to each release as refrain-sheet-v(version).sbom.cdx.json and is also inside the ZIP. It lists the production npm packages.',
    'review.license.link': 'THIRD-PARTY-NOTICES.md',
    'review.verify.p':
      "The offline version's ZIP is built from this repository's source code by GitHub Actions and published on the release. Two checks show that the ZIP you downloaded is exactly what that build produced.",
    'review.verify.sha.h3': '1. Compare the checksum',
    'review.verify.sha.p':
      'From the same release, download the ZIP and the file whose name ends in .zip.sha256, and run the command below in the folder that holds both. "OK" means they match.',
    'review.verify.sha.win':
      'On Windows, run these two in PowerShell and check that the Hash from the first is the same as the start of what the second shows (ignore upper and lower case).',
    'review.verify.sha.note':
      'A checksum shows that the file was not damaged on the way. Who built it is what the provenance below confirms.',
    'review.verify.prov.h3': '2. Check the signed build provenance',
    'review.verify.prov.p':
      'Each release ZIP has build provenance signed by GitHub Actions (an SLSA attestation). Install the GitHub CLI (gh), sign in with gh auth login, and run this in the folder that holds the ZIP.',
    'review.verify.prov.result':
      '"✓ Verification succeeded!" means this ZIP was built on GitHub Actions by this repository\'s release workflow (.github/workflows/release.yml) and has not changed since.',
    'review.verify.prov.win':
      "PowerShell on Windows does not expand *, so write out the ZIP's full file name.",
    'review.update.offline.h3': 'Offline version',
    'review.update.offline.p1':
      'The offline version never updates itself. Since it makes no connections, it does not even check whether a newer version exists. New versions are published with a version number on the GitHub releases list, and their changes are recorded in the CHANGELOG.',
    'review.update.offline.p2':
      "To update, download the newer ZIP, verify it as above, unzip it, and replace the previous version's folder. Help > About Refrain Sheet shows which version you are using.",
    'review.update.offline.p3':
      'To hear about new versions, choose Watch > Custom > Releases on the GitHub repository, or subscribe to the releases feed (releases.atom).',
    'review.update.offline.link': 'Releases list',
    'review.update.hosted.h3': 'Web app',
    'review.update.hosted.p1':
      'The web app changes when the site that serves it is updated. That can also happen between releases.',
    'review.update.hosted.p2':
      'It looks for a newer version when the app is opened and when you come back to it. When it finds one, it shows "A new version of Refrain Sheet is ready." and keeps running the current version until Reload to update is pressed. With unsaved changes, pressing it does not reload: it asks you to save first.',
    'review.update.hosted.p3':
      'If you want to fix the version in use, or review each version, use the offline version.',
    'review.check.lead': 'Three ways to check it on your own computer.',
    'review.check.devtools.h3': "1. Watch in the browser's developer tools",
    'review.check.devtools.s1': "Open the offline version's index.html in Chrome or Edge.",
    'review.check.devtools.s2':
      'Press F12 (⌥⌘I on a Mac) to open the developer tools, and choose the Network tab.',
    'review.check.devtools.s3': 'Check Preserve log, then reload the page (Ctrl+R, or ⌘R on a Mac).',
    'review.check.devtools.s4': 'Open a CSV file, edit a cell, and save.',
    'review.check.devtools.s5':
      "The list shows only the app's own files, loaded from file://, and a data: image embedded in the page. Type the following into the filter box to show only other traffic, and see that nothing is left.",
    'review.check.devtools.hosted':
      'To check the web app, open app.refrain-sheet.com and type the following into the filter box. Nothing shows until Google Drive is used.',
    'review.check.devtools.ext':
      'Connections made by browser extensions can also appear in the list. For a clean check, use a private window (Incognito in Chrome, InPrivate in Edge), where extensions normally do not run.',
    'review.check.offline.h3': '2. Use it with the network off',
    'review.check.offline.s1': 'Turn on airplane mode, or turn off Wi-Fi and unplug the network cable.',
    'review.check.offline.s2': "Open the offline version's index.html, open a CSV file, edit it, and save.",
    'review.check.offline.s3': 'Every step works to the end without a network.',
    'review.check.offline.hosted':
      'The web app also opens without a network once it has been opened before. Google Drive does not work then.',
    'review.check.csp.h3': '3. Read the policy in the file',
    'review.check.csp.p':
      "Open the offline version's index.html in a text editor and search for Content-Security-Policy. It reads as below. connect-src 'none' forbids every connection from the page (fetch, XMLHttpRequest, WebSocket and the like). require-trusted-types-for 'script' and trusted-types 'none' make a browser that supports them refuse any write of a string into the page as HTML or script.",
    'review.contact.p':
      'If you have questions, or your review needs information that is not here, let us know on GitHub Issues. This page is based on the threat model in the source code (knowledge/operations/security-threat-model.md).',
    'review.contact.link': 'GitHub Issues',
    'review.contact.model': 'Threat model',
    'notFound.meta.title': 'Page not found | Refrain Sheet',
    'notFound.meta.desc': 'There is no page at this address.',
    'notFound.h1': 'Page not found',
    'notFound.p':
      'There is no page at this address. Check that the address is right, or start from the home page.',
    'notFound.home': 'Go to the home page',
    'guides.meta.title': 'How-to guides for common CSV problems | Refrain Sheet',
    'guides.meta.desc':
      'Step-by-step fixes for garbled Japanese CSV files, numbers and dates that get converted, rows that break an import, and line endings that change, each with a sample file to try in a free browser-based spreadsheet.',
    'guides.name': 'How-to guides',
    'guides.h1': 'How-to guides for common CSV problems',
    'guides.lede':
      'The text came out garbled, the leading zeros disappeared, the import stopped with an error. Each guide below takes one of these problems and walks through it, with a sample file you can try it on.',
    'guides.trail.label': 'Breadcrumb',
    'guides.trail.home': 'Home',
    'guides.try.h': 'Try it with a sample',
    'guides.try.p':
      'You can follow this page with the sample file below. Download it, then open it in the web app; there is nothing to install and no sign-in.',
    'guides.try.download': 'Download the sample',
    'guides.try.app': 'Open the web app',
    'guides.more.h': 'More guides',
  },
};
