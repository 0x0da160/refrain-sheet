---
type: ui-concept
title: UI writing and wording rules
description: How Refrain Sheet's in-app text is written — action-first labels, calm polite Japanese, full impact statements for save/convert/discard/encoding changes, where each kind of text goes (always shown, folded, or Help), how explanatory text is formatted (emphasis, literals, key caps, menu locations, callouts), recommended terms, and the review checklist for any string change (Japanese UI first; canonical text in Japanese).
sources:
  - resource: ../../src/locales/ja.json
  - resource: ../../src/locales/en.json
  - resource: ../../site/i18n.js
  - resource: ../../src/ui/dialogs/shared.ts
  - resource: ../../src/ui/dialogs/help-panels.ts
  - resource: ../../src/ui/dialogs/index.ts
  - resource: ../../src/ui/formatted-text.ts
  - resource: ../../src/app/i18n.ts
  - resource: ../../src/ui/callout.ts
  - resource: ../../design-system/app/css/components/text.css
  - resource: ../../.claude/skills/yomiyasu/SKILL.md
  - resource: https://learn.microsoft.com/ja-jp/windows/apps/design/style/writing-style
  - resource: https://design.digital.go.jp/dads/components/input-text/usage/
  - resource: https://design.digital.go.jp/dads/components/input-text/accessibility/
  - resource: https://design-system.service.gov.uk/components/error-message/
  - resource: https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html
  - resource: https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html
status: stable
generated:
  by: claude-code
  at: 2026-12-21T16:00:00Z
---

# UI writing and wording rules

## English summary

Every string a user reads in the app — menus, buttons, dialogs,
notifications, errors, settings, empty states, help, and accessible names —
must let them tell **what they are operating on, what will happen to their
file, and what to do next**. For saving, converting, discarding, and
encoding changes, preventing a wrong decision beats brevity.

- **Action first.** Labels are "object + verb" ("Open CSV", "Save As")
  rather than "OK" / "Run"; a bare verb is fine only when the object is
  unambiguous on screen.
- **Calm, polite, blame-free.** Japanese explanations use です・ます; no
  exclamation-mark enthusiasm, no "Oops", no over-apologising.
- **Never omit impact on risky operations.** Say the target, what actually
  happens, and what happens to the original file. "Save" ≠ "download";
  "reopen with encoding" ≠ "convert".
- **User data is data.** Cell values, file names, encoding names, formulas,
  and problem locations are shown exactly, never paraphrased.
- **Errors state target, problem, next step**, never guess a cause, and never
  read as success. Confirmation buttons name the resulting action
  ("Discard changes" / "Keep editing"), not "Yes/No".
- **Notifications state only what was observed** (a started download is not
  a finished one; a download is not an in-place save).
- **Text carries state on its own** (never colour/icon only), and
  **Japanese and English match in meaning**, not word-for-word.
- **Point first, one layer at a time** (§3.1). What a user needs in order to
  act is always shown, starting with the result or the impact; background
  goes behind "More details"; concepts that many screens share (how a CSV
  file is saved, encodings, what a file keeps, where settings apply,
  protection, versions) live once in Help > Terms and How It Works, and
  formula reference in Formula and Function Help.
- **Notifications are short and last as long as they need to.** The first
  sentence says what happened. An error notification stays until it is
  closed; others stay 7 to 15 seconds by length. Do not say that Ctrl+Z
  undoes an ordinary edit; say when it cannot, and when one Ctrl+Z undoes
  a bulk change.
- **On a phone, name the button, not the key** (§3.3). A text that tells the
  reader to press Ctrl+Z or Ctrl+S has a `<key>.phone` variant that names
  the on-screen button instead (下のバーの「元に戻す」, Undo in the bar at
  the bottom; the toolbar's Save button). `t()` reads it at a phone's
  width, where the bottom action bar replaces the menus.
- **Format to be scanned, not to decorate** (§3.2). A catalog value may mark
  the one point not to miss with `**…**` and a literal or a lone key with
  `` `…` ``; key combinations (Ctrl+S) and menu locations
  (「ファイル > 保存」, File > Save) are drawn as key caps and a chip without
  any mark. Impact, warnings, background and undo tips that sit apart from
  the running text go in a callout with its icon. What is read never
  changes: `t()` drops the marks, and a `{param}` value is never formatted.

These rules apply to every new or changed string. The owner-requested
reviews of 2026-09-26, 2026-12-14, 2026-12-15 and 2026-12-21 brought the existing strings in line
(§7). Japanese wording can be checked with the `yomiyasu` skill (§6).
Explanations a user does not need in order to act go behind a folded
"More details" disclosure (§3), never impact on risky operations. Because the primary audience is Japanese office users, the
canonical text follows in Japanese. It also applies to the landing page's
product descriptions, whose copy lives in `site/i18n.js`, without mixing
marketing copy into operational wording.

This file complements, and does not override,
[accessibility.md](accessibility.md) (ARIA, focus, non-colour cues), the
[IP risk policy](../decisions/ip-risk-policy.md) (dialog wording is
something we deliberately write ourselves), and
[bilingual-communication.md](../operations/bilingual-communication.md)
(which governs agent-authored GitHub text, not in-app strings).

---

# Refrain Sheet UIライティング・ワーディングルール

- 制定日：2026年9月26日
- 対象：日本のオフィス業務で使う人に向けた日本語UI、および英語UIとの意味の整合
- 適用範囲：メニュー、ボタン、ダイアログ、通知、エラー、設定、空状態、ヘルプ、
  アクセシブルな名前。紹介ページ（LP）の説明文も原則を参照できるが、訴求文と
  操作文言を混同しない。
- 位置づけ：新しく追加・変更するすべての文言に適用する。既存の文言との差分は
  §7 に記録し、個別の変更で是正する。

## 1. 目的

利用者が「何を操作し、ファイルに何が起き、次に何をすればよいか」を迷わず判断
できる文言を書く。特に保存・変換・破棄・文字コードの変更では、短さよりも
誤操作の防止を優先する。

Refrain Sheet は、書式とバイト列を保持する CSV 編集、RSF への明示的な変換、
文字コードを指定した開き直し、診断結果を確認したうえでの「このまま開く」、
ブラウザによって異なる上書き保存／ダウンロード保存を特徴とする
（[csv-preservation-guarantee.md](../domains/csv-preservation-guarantee.md)、
[import-export-and-conversion.md](../domains/import-export-and-conversion.md)）。
文言はこれらの動作を正確に伝えなければならない。

## 2. 基本原則

1. **操作と結果を先に書く。** メニュー・ボタンは原則「対象＋動詞」にする。
   「OK」「実行」より「CSVを開く」「別名で保存」を優先する。ただし、対象が
   画面上で一意なら「保存」「閉じる」のような短い語を使える。
2. **業務向けの落ち着いた敬体にする。** 説明・通知は「です・ます」、ラベルは
   体言止めまたは動詞で統一する。「お手数ですが」「正常に処理されました」
   「Oops」や「！」の多用は避ける。利用者を責めない。
3. **危険な操作は影響を省略しない。** 保存・上書き・変換・破棄の確認では、
   対象、実際に起きること、元ファイルへの影響を示す。「保存」と
   「ダウンロード」、「開き直す」と「変換する」を同義語として扱わない。
4. **表示名とデータを区別する。** セル値、ファイル名、文字コード名、数式、
   問題の位置は、ユーザーのデータまたは技術情報である。表示上の都合で
   言い換えたり、値が変更されたかのように書いたりしない。
5. **専門語は必要な場所だけで使う。** 日常の操作では「文字コード」「改行コード」
   を使い、`CP932`、`BOM`、`CRLF`、`RSF` などは選択肢・詳細・ヘルプで正確に
   示す。技術語だけでは分からない場合は、意味を短く添える。
6. **エラーは「対象・問題・次の行動」で書く。** 原因を特定できない場合は推測
   しない。利用者が直せる入力エラーと、アプリ側・環境側の問題を区別する。
   失敗したのに成功したかのように書かない。
7. **確認の選択肢を具体化する。** 見出しに判断事項、本文に影響、ボタンに選択後
   の動作を書く。「はい／いいえ」ではなく「変更を破棄／編集を続ける」のように
   書く。
8. **通知は達成した事実だけを書く。** 「保存しました」は保存先と保存方法が
   明らかな場合に限る。ダウンロードした場合は、実際に観測できた結果に合わせて
   書く。
9. **文字だけで状態が伝わるようにする。** 色・アイコン・記号だけでエラーや変更
   を伝えない。入力欄のラベルとエラーを対応づけ、セル位置は「3行目、B列」の
   ように文章としても理解できる形にする。読み上げは通知の表示方法に応じて設計
   し、検証する（[accessibility.md](accessibility.md)）。
10. **日英UIは意味を揃え、逐語訳しない。** 両言語で操作、結果、危険性を一致
    させる。文言を追加・変更したら、もう一方の言語、表示幅、アクセシブルな
    名前も確認する。

## 3. 表記の既定値

- ラベルとボタンの末尾には句点を付けない。説明文には「。」を付ける。
- 英字の名前（CSV、RSF、JSON、Markdown、UTF-8、Refrain Sheet など）と和文の
  間には空白を入れない（「CSVファイル」「Markdownの文書」「Refrain Sheetは」）。
  キー名（Ctrl+Z、Enter など）、数値と単位、差し込み（`{name}` など）、数式・
  セル参照・コードの前後は、読みやすさのため半角スペースで区切ってよい。正式名称
  が空白を含むもの（「Google ドライブ」）と、ブラウザなど外部の表記を引くもの
  （「PDF に保存」）はそのまま書く。関数・数式・SQL の説明（`formula.fn.*`、
  `dialog.formulaHelp.*`、`dialog.sqlQuery.help.*`）とフォント名は対象外。
- 日本語のラベルと値の区切りは半角のコロンと空白（「数式: {formula}」）。
- 英語の引用符とアポストロフィはまっすぐな形（`"…"`、`'`）に揃える。
  以上の 3 点は `tests/app/i18n.test.ts` が検査する。
- 実装やファイル形式が定める英数字、拡張子、数式、文字コード名は正確に保つ。
- 日付、容量、桁数には単位や解釈条件を添える。容量の単位は実装の表示と
  一致させる。
- 文字数の一律上限は設けない。狭い画面、拡大表示、日英切り替えで実画面を
  確認する。
- 入力欄のプレースホルダーを、常に必要なラベルや説明の代わりにしない。
- 判断や操作に必要のない補足（保存場所の仕組み、書き出しで含まれないものの
  一覧、キーの扱いなど）は、ダイアログに常に表示せず「詳しい説明」の折りたたみ
  （`helpDetails`、`src/ui/dialogs/shared.ts`）に入れる。保存・変換・破棄・
  文字コード変更の影響（§2-3）は折りたたまない。
- その画面の操作に関係のない説明は書かない（例：ショートカット一覧にテーマや
  表示密度の説明を載せない）。
- 成功・警告・エラーの強さは実際の影響に合わせる。「必ず」「完全」などの断定
  は、対応範囲と検証結果が一致する場合だけ使う。

### 3.1 情報の置き場所と書き方の目安

説明は、要点を先に、詳細を後に置く。1つの文には1つのことを書く。情報は次の
3つの層に分け、上の層ほど短くする。

1. **常に表示する**：その場で判断し操作するのに必要なこと。結果や影響を最初の
   文に書く。保存・変換・破棄・文字コード変更の影響は必ずここに置く。
2. **詳しい説明（折りたたみ）**：その画面だけに関係する理由・仕組み・例外。
   `helpDetails` で畳む。
3. **ヘルプ・リファレンス**：複数の画面に共通する考え方と用語。「ヘルプ >
   用語と仕組み」（CSVの保存のしかたとRSF、文字コード・BOM・改行コード、
   ファイルに保存されるもの、設定する対象と優先順位、保護とロック、版）と
   「ヘルプ > 数式・関数ヘルプ」に1か所だけ書き、各画面では繰り返さない。
   ヘルプの本文は1段落に1つの要点を書き、段落は値の中の改行（`\n`）で分ける
   （`help-panels.ts` が段落ごとに `<p>` にする）。

種類ごとの目安は次のとおり。字数は目安であり、必要な情報を削る理由にしない。

| 種類             | 目安                                                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ラベル・ボタン   | 体言止めか動詞。補足のかっこは、選択肢を区別するか書式の例を示すときだけ使う。                                                                            |
| 常に表示する説明 | 1〜2文。3文以上になるなら、理由や例外を折りたたみかヘルプへ移せないか検討する。                                                                           |
| 通知             | 最初の文で結果を書く。60字程度まで。ふつうの編集を Ctrl+Z で戻せることは書かない。書くのは、戻せない操作と、まとめて変えたセルを Ctrl+Z 1回で戻せるとき。 |
| エラー・確認     | 対象・問題・元のファイルへの影響・次の行動の順。原因の説明は1文にする。                                                                                   |
| ヘルプ           | 見出しは名詞で、本文は1段落1要点。メニューの場所は「ファイル > このファイル > …」のように実際の表記で書く。                                               |

通知（`notify`）の表示時間は `toastDuration`（`src/ui/toasts.ts`）が
決める。エラーは閉じるまで残り、情報と警告は字数に応じて7〜15秒表示する。
長いエラー通知は閉じるまで読めるが、それでも最初の文で結果が分かるように書く。
まとめて変えた操作の通知には［元に戻す］が付き、10秒以上表示する
（`src/ui/shell/undo-action.ts`）。

### 3.2 書式と装飾

説明文の書式は、読み飛ばしてよい所と読み落としてはいけない所を見分けるために
使い、飾りのためには使わない。書式は意味を足さない。書式を外しても同じことが
伝わる文を書き、そのうえで次の印と部品を使う（デザインシステム D-61）。

**文言カタログに書く印**（`src/locales/*.json` の値）

| 印         | 表示                                                | 使う場面                                                                                                                        |
| ---------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `**…**`    | 太字（淡い色の注記の中では標準の文字色）            | 読み落とすと判断を誤る1か所：結果、元のファイルへの影響、戻せないこと。1段落に1か所までにする。文全体や見出しの代わりにしない。 |
| `` `…` ``  | 等幅の地に入れたコード表記。中身がキーならキーの形  | 入力どおりに書く文字列（数式、セル参照、値、拡張子、正規表現）と、単独のキー名（`` `Enter` ``、`` `Esc` ``、`` `Tab` ``）。     |
| （印なし） | キーの組み合わせはキーの形、メニューの場所は1つの枠 | `Ctrl+S`、`Cmd+Shift+Z`、`Alt+/` と、「ファイル > このファイル > ファイルを保護」（英語は `File > This File > Protect File`）。 |

- 印は1行の中で対にし、印を付けたキーは日英の両方の値に付ける（どちらも
  `tests/app/i18n.test.ts` が検査する）。
- メニューの場所は、日本語ではかぎかっこで囲み、英語では囲まずに書く。項目名は
  実際のメニューの表記（`menu.*`）と一致させる。一致しないと枠にならず、
  `tests/ui/formatted-text.test.ts` が見つける。
- `{name}` などの差し込みには印を付けない。差し込む値（ファイル名、セル値）は
  印として読まず、そのまま表示する。
- `t()` は印を外した文字列を返すので、読み上げ、検索、`aria-label`、`title` には
  印が出ない。印を表示に使うのは `tFormatted`・`tFormattedParagraph`・
  `tFormattedParagraphs`（`src/ui/formatted-text.ts`）で、HTML としては解釈
  しない。見本ファイル（`sample.*`）はファイルの中身なので、印をそのまま残す。

**注意書きの枠**（`callout`、`src/ui/callout.ts`）

本文から離して目に入れたい1〜2文は、色付きの地、先頭の線、アイコンを持つ枠に
入れる。アイコンと色は種類を早く見分けるためのもので、意味は文字だけで伝わる
ようにする（§2-9）。

| 種類      | アイコン       | 使う場面                                                                  |
| --------- | -------------- | ------------------------------------------------------------------------- |
| `impact`  | ファイルと印   | 操作がファイルに何をするか（「元のCSVは変更しません」）。実行の前に示す。 |
| `warning` | 三角の注意     | 戻せない、データが失われる、ほかのアプリで開けなくなるなどの影響。        |
| `info`    | i              | 折りたたまずに見せる背景（書き出しに含まれないもの、並べ替えの範囲）。    |
| `tip`     | 元に戻す・電球 | 戻し方や次に役立つこと（「Ctrl+Z 1回で…」）。                             |

1つの画面に枠は2つまでを目安にし、エラーは枠ではなく通知か入力欄の下の
エラー文で示す。

**そのほかの装飾**

- 通知は、種類のアイコンを付け、2文以上のときは最初の文（結果）を太字にする。
- 「詳しい説明」の折りたたみは、開閉が分かる矢印を付け、開いた本文を左の線で
  まとめる。
- ヘルプの「用語と仕組み」は見出しごとに話題のアイコンを付け、「はじめに」は
  目的ごとにアイコンと、その場で始めるボタンを付ける。「困ったとき」の見出しは、
  困った人が言いそうな言葉（「文字化けしている」）で書く。キーはキーの形で示す。
- 「オプションを指定して保存」の「保存したときの変化」は、変わらない項目と
  変わる項目をアイコンと色で分ける（文字でも「変わりません」と書く）。

### 3.3 スマホの幅での言い換え

スマホにはショートカットのキーがない。「Ctrl+Z でまとめて元に戻せます」の
ようにキーを押すよう書いた文は、スマホの幅では画面のボタンの名前で示す。

- キーの組み合わせ（Ctrl+Z、Ctrl+S）か、キーを差し込む `{undo}`・`{save}` を
  含む値には、キーの末尾に `.phone` を付けた言い換え（`cleanUp.undoNote.phone`
  など）を置く。元に戻す操作は「下のバーの「元に戻す」」（英語は Undo in the
  bar at the bottom）、保存は「ツールバーの保存ボタン」か「「すべての操作」の
  「保存」」と書く。「戻せません」のように打ち消す文でも同じ名前を使う。
- スマホの幅では語の途中で折り返してしまう短い名前にも、`.phone` で短い
  言い換えを置ける（「テキストシート」を「テキスト」とする `sheets.kind.text.phone`）。
- 言い換えは、スマホの幅（`isPhoneWidth`、下の操作バーがメニューの代わりに
  なる幅。デザインシステム D-56）で `t()` と `markedTemplate`
  （`src/app/i18n.ts`）が元の値の代わりに読む。表示と読み上げは同じ言い換えに
  なる。
- 言い換えにはキーの組み合わせを書かず、元の値にない差し込みを使わない。
  Ctrl+Z か Ctrl+S を示す値には、必ず言い換えを置く。どちらも
  `tests/app/i18n.test.ts` が検査する。

## 4. 推奨用語

| 概念                   | 推奨表記                               | 注意点                                                                           |
| ---------------------- | -------------------------------------- | -------------------------------------------------------------------------------- |
| ファイルを読み込む     | CSVを開く                              | 端末外へ送信しないなら「アップロード」は使わない                                 |
| 解釈だけを変更する     | 文字コードを指定して開き直す           | 出力ファイルを変える「変換」と区別する                                           |
| 保存形式を選ぶ         | オプションを指定して保存               | 選択で変わる文字コード・BOM・改行コードを明示する                                |
| 元の場所へ書き込む     | 元のファイルに上書き保存               | ダウンロード保存を一律に「上書き保存」と書かない                                 |
| 別形式にする           | RSFスプレッドシートに変換              | 元のCSVを変更しない場合は、その点を確認画面で示す                                |
| 診断付きで続行する     | このまま開く                           | 自動修復しないこと、問題の位置を併記する                                         |
| 保存できない文字を示す | この文字コードで表せない文字があります | 「不正な文字」「保存エラー」だけで終わらせない                                   |
| 一致しない行を隠す     | フィルター                             | 「絞り込み」と混ぜない（同じ機能）                                               |
| 記録したファイルの状態 | 版                                     | バージョン履歴に記録した内容。機能名は「バージョン履歴」                         |
| アプリの新しさ         | バージョン                             | アプリの更新や対応状況には「版」を使わない                                       |
| バージョンごとの変更   | リリースノート                         | 「変更履歴」「更新履歴」と書かない（「バージョン履歴」「変更票」と混ざる）       |
| Webブラウザ            | ブラウザ                               | 「ブラウザー」と混ぜない                                                         |
| 解釈できないバイト     | 読み取れない文字                       | 「読めない文字」「文字化け」と混ぜない（文字化けは利用者の見え方を言うときだけ） |

「アップロード」は、Google ドライブ同期のように実際に端末外へ送信する場合に
限って使う。

「CSV専用版」「通常版」はアプリの種類（エディション）の名前であり、上の「版」
の例外として使う。「文書」はMarkdown・JSON・YAML・テキストのシートを指すとき
だけ使い、CSVファイルやファイル全般には「ファイル」を使う。

公開済みのラベルと異なる表記を採用するときは、メニュー、ダイアログ、ヘルプ、
ショートカット一覧の表記を同じ変更で揃える。

## 5. 状況別の書き方と文例

以下は文例である。採用する前に、表示条件・取得できる情報・実際の動作を実装と
テストで確認する。

### 5.1 操作と確認

- メニュー：「CSVを開く」「文字コードを指定して開き直す」
  「オプションを指定して保存」
- 未保存で閉じる：見出し「変更を保存せずに閉じますか？」、本文「変更は保存
  されません。」、ボタン「変更を破棄」「編集を続ける」
- CSV から RSF へ：見出し「RSFスプレッドシートに変換しますか？」、本文
  「RSFスプレッドシートとして保存します。元のCSVは変更しません。」、ボタン
  「変換して保存」「キャンセル」

### 5.2 エラーと診断

- 保存できない文字：「B4の文字『①』は、選択した文字コードでは保存できません。
  文字を変更するか、別の文字コードを選んでください。」
- 列数が異なるCSV：「12行目は、ほかの行と列数が異なります。内容を確認するか、
  このまま開いてください。ファイルは自動修復しません。」
- 原因が特定できない失敗：「ファイルを保存できませんでした。保存先と空き容量を
  確認して、もう一度お試しください。」――確認事項は、実際に起こり得る原因に
  限る。

### 5.3 保存結果とブラウザ差

- 上書きできずダウンロードする場合：「このブラウザでは元のファイルに直接上書き
  できません。変更後のファイルをダウンロードします。」
- ダウンロード完了を確認できる場合：「変更後のファイルをダウンロードしました。」
  ――完了を確認できない場合は「ダウンロードを開始しました」など、観測できた
  状態に合わせる。
- 上書き保存を確認できる場合：「元のファイルに保存しました。」――ダウンロード
  保存では使わない。

### 5.4 注意書き

CSV インジェクションなどの注意書きは、該当する条件、想定される影響、利用者が
取れる対処を具体的に書く。注意文を理由にセル値を自動で書き換えるかのような
表現は避ける（Refrain Sheet はセル値を自動で書き換えない）。

## 6. 文言変更時のレビュー

文言を追加・変更する PR では、次の観点を確認する。

- **事実**：表示条件、保存先、元ファイルへの影響が実装・テストと一致するか。
- **判断**：実行前に必要な情報があり、選択肢から結果を予測できるか。
- **復旧**：エラーの対象・位置・次の行動が分かり、入力内容が不用意に失われ
  ないか。
- **一貫性**：同じ概念に同じ語を使い、日本語と英語で意味が一致するか。
- **表示と操作**：狭い画面、拡大表示、キーボード、日本語 IME、スクリーン
  リーダーで意味が伝わるか。

日本語の文言は、リポジトリに入れた `yomiyasu` スキル
（`.claude/skills/yomiyasu/`、`skills-lock.json` で固定）の検査を参考にできる。

```bash
python3 -I .claude/skills/yomiyasu/scripts/yomiyasu_lint.py --doc-type manual --reader general - < 文言.txt
```

結果は直す候補であり、自動では直さない。意味、主張の強さ、文の役割を変えない
範囲で直す。§4 で決めた用語（「版」など）への指摘は、その用語の定義どおりに
使っていれば残してよい。

影響の大きい文言（保存・変換・破棄・文字コード）の提案では、可能な範囲で
「表示条件／日本語／英語／押した後の動作／元ファイルへの影響」を PR 本文に
記録する。

文言の編集元は次のとおり。

- アプリ：`src/locales/ja.json` と `src/locales/en.json`。両者のキー集合は
  一致させる（`tests/app/i18n.test.ts` が検査する）。
- 紹介ページ：`site/i18n.js`。`npm run build:landing` が生成する
  `landing/index.html` と `landing/en/index.html` は直接編集しない。
- 使い方ガイド：本文は言語ごとのテンプレート（`site/guides/` の
  `<slug>.ja.html` と `<slug>.en.html`）、サンプルファイルは
  `site/guides/catalog.js`。本文に出るアプリのメニュー名やボタン名は直接
  書かず、`data-app-i18n` でアプリの文言から取る。手順とサンプルが実際の
  動作に合っていることは `tests/site/guide-pages.test.ts` が検査する。

## 7. 見直しの記録

本ルール制定時に `src/locales/ja.json` と照合して見つかった次の差分は、同日、
オーナーの依頼による全文言の見直しで是正した。

| キー                                               | 見直し前                        | 見直し後                                                       |
| -------------------------------------------------- | ------------------------------- | -------------------------------------------------------------- |
| `dialog.unsaved.title`                             | 未保存の変更                    | 閉じる前に変更を保存しますか？                                 |
| `dialog.unsaved.discard` / `dialog.unsaved.cancel` | 破棄 / キャンセル               | 保存せずに閉じる / 編集を続ける（保存は「保存して閉じる」）    |
| `dialog.unrepresentable.message`                   | …表現できない文字が…            | 保存していないことと、次に取れる3つの行動を示す                |
| `notify.saveFailed`                                | 保存に失敗しました: {error}     | ファイル名、元のファイルは変更されていないこと、次の行動を示す |
| `notify.savedDownload`                             | ダウンロードとして…保存しました | 観測できる「ダウンロードを開始しました」に合わせた             |
| `dialog.sheetName.ok` / `dialog.ok`                | OK                              | 追加／名前を変更／複製、閉じる                                 |
| `diag.text-after-quote` / `find.invalidRegex` など | 「不正な」「不正です」          | 「余分な文字」「書き方に誤りがあります」                       |

同じ見直しで、「ドキュメント」「文書」をファイルに、「クリア」を削除・解除・
消去に、「スナップショット」を版に、「アクティブ」を選択中・表示中に揃え、
「ファイル > ドキュメント」サブメニューを「ファイル > このファイル」とした。
メニューの場所が変わっていた案内文（「ファイル > 書き出し > CSVとして書き出す…」
など）も実際のメニューに合わせた。

2026年12月8日の見直し（UI 全面改善の段階 5-5）では、保護とロックの使い分け
（ファイルは「保護」、シートとオブジェクトは「ロック」）、説明文が引くボタン名・
メニューの場所、日英の差し込みと省略記号がすべて実際の表記と合っていることを
確かめ、§3 の英字と和文の間の空白、コロン、英語の引用符を揃えた。JSON・YAML
の構造の表示では「文章」を「テキスト」に、「ドキュメント」を「文書」にした。
同じ日の段階 5-7 で、紹介ページの説明文（`site/i18n.js`）の日本語も §3 の空白と
コロンに揃えた。プライバシーポリシーと利用規約（`privacy.*` と `terms.*`）は
法的な文書なので、この見直しの対象外とした。「Google アカウント」は「Google
ドライブ」と同じく、正式な名前の空白を残す。

2026年12月14日、オーナーの依頼で全文言を「簡潔・端的・明瞭・平易か」の観点で
見直し、§3.1（情報の置き場所と種類ごとの目安）と §4 の用語（版とバージョン、
ブラウザ、読み取れない文字）を加えた。主な変更は次のとおり。

- 常に表示する3文以上の説明を42件から23件に減らした。残りは、結果・元の
  ファイルへの影響・次の行動を順に書くエラーと確認の文である。
- 60字を超える通知を21件から8件に減らし、最長を116字から98字にした。残りの
  多くはエラーで、閉じるまで表示される。ふつうの編集の通知から「Ctrl+Z で元に戻せます」を外した。残したのは、戻せない操作（並べ替え、条件付き書式）と、多くのセルをまとめて変える操作（値を整える、重複する行の削除、フラッシュフィル）を Ctrl+Z 1回で戻せると伝える通知である。
- エラー通知は閉じるまで残し、情報と警告は字数に応じて7〜15秒表示するように
  した（それまでは種類にかかわらず7秒）。
- 設定画面の「現在の値」の行は、より狭い対象の設定が優先されるときだけ表示
  する。
- 数式・関数ヘルプの長い説明を、1段落1要点に分けた。複数の画面にまたがる
  考え方は、新しい「ヘルプ > 用語と仕組み」にまとめた。
- ラベルの補足のかっこ（100件から93件）は、選択肢を区別するもの、書式の例、状態の
  表示がほとんどで、外すと情報が減るため、和文の中の半角かっこを全角に揃える
  にとどめた。
- AI アシスタント（`aiAssistant.*`）は機能を外す作業が別に進んでいたため、
  プライバシーポリシーと利用規約、見本ファイル（`sample.*`）、紹介ページと
  あわせて対象外とした。紹介ページのうち IT 審査向けページ
  （`site/it-review.html`）は、アプリの文言を引用している1か所だけ合わせた。

2026年12月15日、オーナーの依頼で、説明文を「書式・装飾・色・強調・アイコン」
で読みやすくする見直しをし、§3.2 を加えた。文言は変えず、次のように表示を
変えた。

- 49件の説明文に、読み落としてはいけない所の太字と、入力どおりの文字列・
  単独のキーのコード表記を付けた。キーの組み合わせとメニューの場所は、印を
  付けずに表示で見分けるようにした。
- ダイアログの注意書き（それまでの `.dialog-warning` と、常に表示する注記）
  を、影響・注意・背景・戻し方の4種類の枠にした（23か所）。
- 通知にアイコンと最初の文の太字を、ヘルプの話題にアイコンを、「はじめに」に
  番号付きの手順を、「保存したときの変化」に状態のアイコンを付けた。
- 印を外した読み上げと検索の文字列は、すべてのキーで見直し前の `t()` と
  一致することを確かめた（`tests/ui/formatted-text.test.ts`）。

2026年12月21日、初めて使う人の体験の点検で、スマホの幅でも「Ctrl+Z で
まとめて元に戻せます」などのキーの案内が出ていたため、オーナーの選択で §3.3 を
加えた。値を整える、チェック、保存した手順、並べ替え、行・列・シート・フォルダ
の削除、フラッシュフィル、版に戻す、ヘルプ（「はじめに」の5つの手順と「用語と
仕組み」）など29件の文に言い換えを置いた。

同じ日、オーナーの依頼で、アプリの日本語の文言（見本ファイル `sample.*` を
除く）、紹介ページ（`site/i18n.js`。プライバシーポリシーと利用規約を除く）、
使い方ガイドを `yomiyasu` スキル（v3.6.0）で推敲した。言っていることと強さは
変えず、英語の文言も変えていない。主な変更は次のとおり。

- 短い主題・主語・目的語のすぐあとで間を作るだけの読点を外した（アプリ78件、
  紹介ページ11件、ガイド1件）。条件（「〜ときは、」）、目的（「〜するには、」）、
  差し込み（`{name}` など）や長い主語のあと、別の主語や場面の枠が続く所の読点は
  残した。
- 進行状況の表示のダッシュ（—）を、ラベルと値のコロンにした（8件）。検索の
  位置の表示（「— 2 / 5」）は、件数と位置の区切りなので残した。
- 誰が何をするかが読み取りにくい文（取り込み前の検品の案内、ツールバーの紹介、
  FAQ の「仕様を…ご確認ください」と上書き保存の説明など）と、「書式保持」の
  ような詰まった漢語を直した。
- 紹介ページの導入審査の資料で、アプリの新しさを指す「版」を §4 のとおり
  「バージョン」にした。バージョン履歴に記録した状態を指す「版」は残した。

## 8. 参考資料

- [Microsoft Learn「記述スタイル」](https://learn.microsoft.com/ja-jp/windows/apps/design/style/writing-style)：
  分かりやすい表現と、利用者を責めないエラーの考え方。
- [デジタル庁デザインシステム「インプットテキスト（使い方）」](https://design.digital.go.jp/dads/components/input-text/usage/)・
  [同「アクセシビリティ」](https://design.digital.go.jp/dads/components/input-text/accessibility/)：
  入力ラベル、補助説明、エラー表示、プレースホルダーの扱い。
- [GOV.UK Design System「Error message」](https://design-system.service.gov.uk/components/error-message/)：
  問題と修正方法を伝えるエラー文。
- [W3C WCAG 2.2「Error Identification」](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html)・
  [「Status Messages」](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)：
  エラーの識別と状態通知のアクセシビリティ。

これらはルールを検討するための参考資料であり、各組織の表記や実装パターンを
そのまま製品に適用するものではない。文言そのものは Refrain Sheet 独自に書く
（[IP リスク方針](../decisions/ip-risk-policy.md) §3.2）。
