# EOL plan

## English

**Reviewed 2026-12-11. Next review due by 2027-03-13** (`npm run check:eol`
fails after that date). Built from the full SBOM (`npm run sbom:full`: 373
components: 328 npm packages, 30 Rust crates, 6 toolchain entries — Node.js,
Debian, Rust, rustup, wasm-pack, wasm-bindgen-cli — and 9 GitHub Action
majors; the 44 direct and toolchain components each have a lifecycle entry).
The machine-readable source of truth is
[`eol-register.json`](eol-register.json); the policy is in
[`knowledge/operations/dependency-lifecycle.md`](../knowledge/operations/dependency-lifecycle.md).

### Done in this review

| Component                   | Before                          | After                           | Why                                                                                                               |
| --------------------------- | ------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Rust toolchain              | 1.98.1                          | 1.100.1                         | Current stable; 1.98 would have been four releases behind on 2027-02-04. The WASM payload rebuilds byte-for-byte  |
| wasm-pack / wasm-bindgen    | 0.15.0 / 0.2.129                | 0.15.1 / 0.2.130                | Current releases (CLI and crate moved together); SHA-256 recorded, wasm-bindgen's matches the published checksum  |
| rustup-init (Docker)        | 1.29.1                          | 1.29.3                          | Current release; SHA-256 matches the published checksum                                                           |
| Rust crates (lockfile)      | —                               | `cargo update`                  | Patch updates; two crates published under three days earlier held back. Frozen `.rsf` fixtures unchanged          |
| Node.js (release workflows) | 22                              | 24                              | Approved 2026-09-26; `generic:nodejs@22` removed from the register. Verify with the first tag release after merge |
| npm resolution              | —                               | `min-release-age=3` in `.npmrc` | A hand-run `npm install` / `npm update` now waits three days for a new release, as Dependabot's cooldown does     |
| sql.js                      | 1.15.2 recorded (1.17.0 in use) | 1.17.0 / SQLite 3.54.1 recorded | 3.54.1 has every fix sqlite.org lists for 2026; SQLite 3.55.0 (2026-12-07) is not in a sql.js release yet         |
| TypeScript 7                | blocked                         | still blocked                   | typescript-eslint 8.75.0 still requires `<6.1.0`; the code already type-checks under 7.0.2 with no errors         |

### Open plan

| Due        | Component                         | Action                                                                                                                      | Approval  |
| ---------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------- |
| 2027-03-13 | Rust 1.100                        | Bump to the current stable at the next review (policy: never more than four releases behind; 1.104 ships 2027-04-29)        | Normal PR |
| 2027-03-13 | sql.js 1.x (embeds SQLite 3.54.1) | Check whether sql.js ships a newer SQLite; if advisories apply and it lags, open an Issue on building SQLite WASM ourselves | Issue     |
| 2027-03-31 | TypeScript 6.0                    | Move to 7.x once typescript-eslint supports it                                                                              | Normal PR |
| 2027-03-31 | wasm-pack 0.15                    | Decide whether to drop wasm-pack for cargo + wasm-bindgen-cli (rustwasm org archived in 2025)                               | Issue     |

### Horizon (no action yet)

- **Node.js 24 → 26:** 24 is Maintenance LTS since 2026-10-20 (end of life
  2028-04-30); 26 is Active LTS since 2026-10-28. `engines` already accepts 26. Plan the move (Docker, CI, release workflows) at the 2027 Q2 review.
- **Debian 13 trixie:** regular security support until about 2028-08; LTS to
  2030-06-30.
- **Release workflows (zizmor findings):** `release.yml` expands
  `${{ inputs.tag || github.ref_name }}` straight into a `run:` script
  (template injection; pass it through `env:` instead) and restores the npm
  cache while building release assets (cache poisoning); the three release
  workflows keep the checkout token in `.git/config`. Fixing these edits the
  release workflows, so it needs human approval.

## 日本語

**2026-12-11 にレビュー実施。次回レビュー期限は 2027-03-13**（期限を過ぎると
`npm run check:eol` が失敗します）。フル SBOM（`npm run sbom:full`：373
コンポーネント：npm パッケージ 328、Rust クレート 30、ツールチェーン 6 件
（Node.js・Debian・Rust・rustup・wasm-pack・wasm-bindgen-cli）、GitHub Actions
のメジャー 9 件。直接依存とツールチェーンの 44 件すべてにライフサイクル
エントリあり）を基に作成しました。機械可読な正本は
[`eol-register.json`](eol-register.json)、方針は
[`knowledge/operations/dependency-lifecycle.md`](../knowledge/operations/dependency-lifecycle.md)
にあります。

### 今回のレビューで実施済み

| コンポーネント                    | 変更前                         | 変更後                          | 理由                                                                                                         |
| --------------------------------- | ------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Rust ツールチェーン               | 1.98.1                         | 1.100.1                         | 最新安定版。1.98 のままだと 2027-02-04 に 4 リリース遅れになる。WASM ペイロードはバイト単位で再現            |
| wasm-pack / wasm-bindgen          | 0.15.0 / 0.2.129               | 0.15.1 / 0.2.130                | 最新版（CLI とクレートを同時に更新）。SHA-256 を記録し、wasm-bindgen は公開チェックサムと一致                |
| rustup-init（Docker）             | 1.29.1                         | 1.29.3                          | 最新版。SHA-256 は公開チェックサムと一致                                                                     |
| Rust クレート（ロックファイル）   | —                              | `cargo update`                  | パッチ更新。公開から 3 日未満の 2 クレートは見送り。固定 `.rsf` フィクスチャは不変                           |
| Node.js（リリース系ワークフロー） | 22                             | 24                              | 2026-09-26 承認済み。台帳から `generic:nodejs@22` を削除。マージ後最初のタグリリースで確認                   |
| npm の解決                        | —                              | `.npmrc` に `min-release-age=3` | 手動の `npm install` / `npm update` も、Dependabot の cooldown と同様に公開から 3 日待つ                     |
| sql.js                            | 1.15.2 と記録（実際は 1.17.0） | 1.17.0 / SQLite 3.54.1 と記録   | 3.54.1 は sqlite.org が 2026 年に挙げた修正をすべて含む。SQLite 3.55.0（2026-12-07）を含む sql.js はまだない |
| TypeScript 7                      | 対応待ち                       | 引き続き対応待ち                | typescript-eslint 8.75.0 は依然 `<6.1.0` を要求。コードは 7.0.2 で型エラー 0 件を確認済み                    |

### 未完了の計画

| 期限       | 対象                               | 対応                                                                                                | 承認    |
| ---------- | ---------------------------------- | --------------------------------------------------------------------------------------------------- | ------- |
| 2027-03-13 | Rust 1.100                         | 次回レビューで最新安定版へ（方針：4 リリース以上遅れない。1.104 は 2027-04-29 公開予定）            | 通常 PR |
| 2027-03-13 | sql.js 1.x（SQLite 3.54.1 を内包） | 新しい SQLite を含む版の有無を確認。遅れていて該当アドバイザリがあれば自前ビルドを Issue 化         | Issue   |
| 2027-03-31 | TypeScript 6.0                     | typescript-eslint の対応後に 7.x へ                                                                 | 通常 PR |
| 2027-03-31 | wasm-pack 0.15                     | wasm-pack を廃し cargo + wasm-bindgen-cli に置き換えるか判断（rustwasm org は 2025 年にアーカイブ） | Issue   |

### 先の見通し（現時点で対応不要）

- **Node.js 24 → 26:** 24 は 2026-10-20 から Maintenance LTS（EOL は
  2028-04-30）、26 は 2026-10-28 から Active LTS。`engines` は 26 を受け入れ
  済み。2027 年 Q2 のレビューで移行（Docker・CI・リリース系ワークフロー）を
  計画します。
- **Debian 13 trixie:** 通常のセキュリティサポートは 2028-08 頃まで、LTS は
  2030-06-30 まで。
- **リリース系ワークフロー（zizmor の指摘）:** `release.yml` は
  `${{ inputs.tag || github.ref_name }}` を `run:` スクリプトへ直接展開して
  います（テンプレートインジェクション。`env:` 経由で渡すべき）。また、
  リリース成果物のビルドで npm キャッシュを復元しています（キャッシュ
  ポイズニング）。リリース系 3 本は checkout のトークンを `.git/config` に
  残します。修正はリリース系ワークフローの編集になるため人間の承認が必要です。
