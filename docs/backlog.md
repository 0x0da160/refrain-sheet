# Backlog / 未着手の案

Ideas that were written down but not built, as of 2026-12-24. Nothing here is
approved or scheduled: each needs an Issue or a design memo and the maintainer's
go-ahead first. **Review** marks an idea on the high-risk list in `CLAUDE.md` or
one that extends the [CSV preservation guarantee](../knowledge/domains/csv-preservation-guarantee.md).
Remove an idea here in the pull request that builds it.

2026-12-24 時点で、書き留めたもののまだ作っていない案です。承認も予定もしていません。着手の前に、Issue か設計メモとメンテナーの了承が必要です。**要レビュー**は、`CLAUDE.md` の高リスクの一覧にあたる案か、[CSV の保持の保証](../knowledge/domains/csv-preservation-guarantee.md)を広げる案です。作ったら、その PR でここから消します。

## CSV

| Idea                                                                                                    | 案                                                                           | Notes / 備考                                 |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------- |
| List values that other programs often turn into numbers or dates, stray spaces and invisible characters | ほかのソフトで数値や日付に変わりやすい値、余分な空白、見えない文字の一覧     | Reads only / 読むだけ                        |
| Write dates (Japanese eras included) and phone numbers one way                                          | 日付（和暦を含む）と電話番号の書き方をそろえる                               | Clean Up Values                              |
| Remove blank rows; duplicate matching that ignores spaces, width and case                               | 空行の削除、空白・全角半角・大文字小文字を無視した重複の検出                 | Clean Up Values                              |
| Split a file by row count or by a column's value; append files of the same shape                        | 行数や列の値でファイルを分ける、同じ形のファイルをつなぐ                     |                                              |
| Look up columns from another CSV by a key column                                                        | キー列を使って別の CSV から列を引く                                          |                                              |
| Insert, delete and split columns without converting to a spreadsheet                                    | スプレッドシートに変換せずに列を挿入・削除・分割する                         | Review / 要レビュー                          |
| Build steps from a few cells fixed by hand                                                              | 手で直した数セルから手順を作る                                               |                                              |
| Build a check sheet by pasting an import specification's field table                                    | 取り込み仕様の項目表を貼り付けて検品表を作る                                 |                                              |
| Recognise what a column holds and suggest fixes, by fixed rules                                         | 列の内容を決まった規則で見分け、直し方を提案する                             |                                              |
| A copy with personal data masked                                                                        | 個人情報を伏せた写しを作る                                                   | Review / 要レビュー                          |
| Check against another CSV as a master list; validation templates for public CSV specifications          | 別の CSV をマスターとして照合する、公開されている CSV 仕様の検証テンプレート | Check sheets / 検品表                        |
| Files of several gigabytes: read only what is on screen, save by streaming                              | 数 GB のファイル。画面の分だけ読み、保存は流しながら書く                     | Review; measure first / 要レビュー、先に計測 |
| Fixed-width files as tables                                                                             | 固定長ファイルを表として開く                                                 | Review / 要レビュー                          |
| Japanese company-name matching and address normalisation                                                | 会社名の表記ゆれの検出と住所の正規化                                         | No bundled dictionary / 辞書は同梱しない     |
| Apply an approved change record to the original file                                                    | 承認された変更票を元のファイルに適用する                                     | Review / 要レビュー                          |

## Spreadsheets and the app / 表計算とアプリ

| Idea                                                                                                                   | 案                                                                                                   | Notes / 備考                                                                         |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| A password per sheet, its contents unreadable until unlocked                                                           | シートごとのパスワード。解除するまで内容を読めない                                                   | Review; shares the file encryption's format / 要レビュー、ファイルの暗号化と同じ形式 |
| Open and save OneDrive files directly, in the hosted build only                                                        | OneDrive のファイルを直接開いて保存する。ホスト版だけ                                                | Review / 要レビュー                                                                  |
| Co-editing, in the hosted build only, with edit and view roles                                                         | 共同編集。ホスト版だけで、編集と閲覧の 2 つの権限                                                    | Review; conflicts with offline-first / 要レビュー、オフラインの方針とぶつかる        |
| Export a pivot table or a filtered result as one offline HTML report                                                   | ピボットテーブルや絞り込みの結果を 1 つの HTML に書き出す                                            |                                                                                      |
| An organisation build with fixed settings                                                                              | 設定を固定した組織向けの版                                                                           | Review / 要レビュー                                                                  |
| AI that only chooses operations, under the [freeze record's conditions](../knowledge/decisions/ai-assistant-frozen.md) | 操作を選ぶだけの AI。[凍結の記録の条件](../knowledge/decisions/ai-assistant-frozen.md)を満たしてから | Review / 要レビュー                                                                  |

## Web platform features / Web の新機能

Progressive enhancements only: every other browser and the `file://` build keep
today's path. / どれも対応ブラウザーだけの追加機能で、ほかのブラウザーと `file://` 版の動きは変えません。

- **Web Install** on the landing page: needs an explicit `id` in the hosted manifest and the
  maintainer's opt-in for single-engine guides. / LP のインストールボタン。マニフェストの `id` が必要です。
- **EyeDropper** in the color picker's "More colors". / 色の選択に「画面から拾う」を足します。
- **Window Controls Overlay** for the installed desktop app: needs a design and the
  [IP risk check](../knowledge/decisions/ip-risk-policy.md). / デスクトップアプリのタイトルバーの利用。デザインの検討が必要です。
- **Web Share Target** on Android: changes the service worker's policy. Review. / Android の共有から開く。サービスワーカーの方針が変わるので要レビューです。
- **App Badging** for unsaved changes: low value. / 未保存の印をアイコンに出します。効果は小さめです。
