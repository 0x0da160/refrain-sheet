# Security policy

## English

**Report a vulnerability privately**, never in a public issue, pull request or
discussion:
[report a vulnerability](https://github.com/0x0da160/refrain-sheet/security/advisories/new)
(GitHub sign-in needed; only the maintainer sees the report).

Please say which version it is (**Help > About**), the browser, and the steps
that show the problem. If a file is needed to reproduce it, make one without
personal data.

Fixes go into the next release. Older releases are not patched, so use the
latest one, or [app.refrain-sheet.com](https://app.refrain-sheet.com/), which
always runs it.

What the app defends against, and what it does not, is in the
[threat model](knowledge/operations/security-threat-model.md). Reports about
these are especially useful:

- a file, cell value or file name that runs code or changes the page,
- any network connection the offline version makes, or one the hosted version
  makes without being asked,
- a save that changes bytes the user did not edit.

## 日本語

**脆弱性は非公開で報告してください。** 公開の Issue、pull request、
Discussion には書かないでください。
[脆弱性を報告する](https://github.com/0x0da160/refrain-sheet/security/advisories/new)
（GitHub へのサインインが必要です。報告はメンテナーだけに見えます）。

バージョン（**ヘルプ > このアプリについて**）、ブラウザ、再現手順を書いてください。
再現にファイルが必要な場合は、個人情報を含まないものを作ってください。

修正は次のリリースに入ります。古いリリースには修正を入れないので、最新版か、常に
最新版が動く [app.refrain-sheet.com](https://app.refrain-sheet.com/) を使ってください。

アプリが何を防ぎ、何を防がないかは
[脅威モデル](knowledge/operations/security-threat-model.md)にあります。
次のような報告は特に役立ちます。

- コードを実行させる、またはページを書き換えるファイル、セルの値、ファイル名
- オフライン版が行う通信、または利用者が求めていないのにWebアプリが行う通信
- 利用者が編集していないバイトを変える保存
