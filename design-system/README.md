# Refrain Sheet Design System

アプリと LP が読み込むトークン、部品、ロゴとアイコンの、唯一の置き場所です。今の版は
`manifest.json` の `version`、変更の記録は `CHANGELOG.md` にあります。以前のメジャー版は Git の履歴に
あります（`design-system/docs/decisions.md` の D-87）。

3 つの層でできています。ブランドガイドラインも同じ版番号を使います。

| 層 | 対象 | 説明書 | CSS |
| --- | --- | --- | --- |
| 共通基盤 `foundations/` | ブランドとアプリの両方 | `foundations/docs/foundations.html` | `foundations/css/foundations.css` |
| ブランド `brand/` | LP・ドキュメント・ストア掲載 | `brand/docs/brand-guidelines.html` | `brand/css/refrain-brand.css` |
| アプリ `app/` | アプリ UI | `app/docs/design-system.html` | `app/css/app-tokens.css`・`app-surfaces.css`・`app-colors.css`・`components.css` |

- 説明書はブラウザで直接開けます（ネットワーク不要）。
- 判断の根拠：`design-system/docs/decisions.md`、調査：`design-system/docs/research.md`、
  アプリと LP への適用の記録：`design-system/docs/migration.md`
- 値の変更：`tools/source/*.mjs` を編集して `node design-system/tools/build.mjs` を実行する。
  `--check` を付けると、生成物が最新であること・コントラスト監査・色リテラルの検出を検証する。

## アプリの見た目を変えるとき

アプリは、この層の CSS をそのまま読み込みます（`src/styles/index.css`）。写しはありません。

| 変えたいもの | 直す場所 |
| --- | --- |
| 色・文字・寸法・影・時間の値 | `tools/source/*.mjs`（生成し直す） |
| 部品の見た目と状態 | `app/css/components/<部品>.css` |
| 部品の要素、読み上げの名前、ツールチップ | `src/ui/components/` |
| 部品を置く場所と大きさ、グリッドと文書の見た目 | `src/styles/` |

`npm run check:design` が、次の書き方を止めます（D-84）。

- **トークンがある値を直に書く**：色、文字の大きさと太さ、角、影、時間、重なり順。
- **文字が 12px を下回りうる**：`em` や `%` の文字には `max(var(--text-min), …)` を付ける。
- **共通の状態を画面で書く**：`[hidden]`、使えないとき、焦点の線。`components/base.css` にある。
- **画面が部品を作り替える**：部品のクラスに色・縁・角・影・文字を付ける。部品を直せば、すべての画面に効く。
- **使われていない部品が残る**。

規則に合わないものは、`scripts/check/design-system.mjs` の `EXCEPTIONS` に理由と一緒に書きます。
ボタンを `el('button')` で直に作ることと、ブラウザの `title` は、ESLint が止めます。
