# Web API candidates, December 2026 / Web API 採用候補の検討（2026 年 12 月）

**Status: review only (2026-12-15). Nothing here is approved or implemented. Each "Adopt" item still needs its
own pull request, and each "Consider" item a design memo or Issue and the maintainer's go-ahead, before work
starts.**

**状態：検討結果のみ（2026-12-15）。承認も実装もしていません。「採用」の項目もそれぞれ別のプルリクエストで実装し、「検討」の項目は設計メモか Issue を用意して、メンテナーの了承を得てから着手してください。**

## English

### What was reviewed, and how

The maintainer supplied a catalog of 42 advanced web APIs and related specifications, dated 2026-12-15, built
from public material and not tried on devices, together with the Web Install API it starts from: 43 entries in
all. Each one was checked three ways.

- **Modern Web Guidance**, the agent skill pinned in `skills-lock.json` (skill version 2026_12_03-43a3eefc):
  a search for a guide per API, and the guide read where one exists. Guides that cover a feature shipped in
  only one engine, or an origin trial, stay locked until the project opts in; they were not unlocked (see
  [Locked guides](#locked-guides)).
- **Browser support** from [webstatus.dev](https://webstatus.dev/) (web-features data) on 2026-12-15, and the
  vendors' own posts wherever the catalog makes a claim of its own.
- **Fit**, against the code on `main` (v0.10.13) and this project's rules: the app makes no network request at
  runtime, the offline `file://` build has no service worker, manifest or launch queue, file contents are never
  kept in browser storage, and there are no accounts or servers.

Verdicts:

- **In use**: already shipped.
- **Adopt**: a small progressive enhancement that fits today; recommended next.
- **Consider**: fits, but needs a design or a decision first.
- **Watch**: may fit later; not ready yet (one engine only, an origin trial, or held by a project decision).
- **No**: does not fit what Refrain Sheet does, or conflicts with its offline, no-account design.

### Summary

- **In use (5):** File Handling, File System Access, Async Clipboard, Local Font Access, and the Origin Private
  File System (only to delete the removed AI assistant's model files).
- **Adopt (2):** Web Locks for File > Open Recent, and Launch Handler.
- **Consider (5):** Web Install on the landing page, EyeDropper, Window Controls Overlay, Web Share Target,
  App Badging.
- **Watch (7):** View Transitions, Document Picture-in-Picture, EditContext, Translator, Language Detector,
  Prompt API, WebMCP.
- **No (24):** everything else. Device APIs, media capture, network transports and sign-in or payment APIs
  serve tasks this editor does not have.

### Corrections and additions to the catalog

1. **HTML-in-Canvas.** The catalog says the origin trial runs through Chrome 160 and the API has not shipped.
   Chrome's own sources disagree with each other: [HTML-in-Canvas in Chrome 157](https://developer.chrome.com/blog/html-in-canvas)
   (2026-10-26) calls Chrome 157 "the official stable release", and webstatus.dev lists Chrome and Edge 157,
   while [HTML-in-Canvas updates](https://developer.chrome.com/blog/html-in-canvas-ot-changes) still says the
   trial runs through Chrome 160. Modern Web Guidance treats it as shipped in one engine. Either way it does not
   matter here, because the grid is made of DOM elements, not a canvas.
2. **Web Serial in Firefox 151.** True, on desktop, since 2026-05-19, but Mozilla ships it
   [add-on-gated](https://groups.google.com/a/mozilla.org/g/dev-platform/c/rwTxmEBoAvM). The catalog's link
   points to an unrelated MDN post about an MCP server; Mozilla's announcement is
   [Mozilla and Adafruit bring Web Serial workflows to Firefox](https://blog.mozilla.org/en/firefox/firefox-web-serial-adafruit/).
3. **Web Install.** Confirmed: on by default in desktop Chrome and Edge 158
   ([Microsoft Edge blog, 2026-12-10](https://blogs.windows.com/msedgedev/2026/12/10/making-the-web-a-better-place-to-discover-and-install-apps/)).
   Chrome 158 reached stable on 2026-11-17 ([release notes](https://chromestatus.com/release-notes/158));
   Chrome has shipped every two weeks since Chrome 153. Two additions: `navigator.install()` asks for the user's
   permission while the `<install>` element does not, and webstatus.dev lists `<install>` in Chrome and Edge 158
   (Chrome for Android included) but no shipping browser yet for `navigator.install()`.
4. **WebMCP.** The catalog could not confirm its status. The Blink
   [intent to experiment](https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8) approved an origin
   trial in Chrome 149 to 156; web-features lists the API as `document.modelContext` with no shipping browser,
   and Modern Web Guidance treats it as an active origin trial. Older articles call it `navigator.modelContext`.
5. **Document Picture-in-Picture.** Not Chromium-only any more: webstatus.dev lists Firefox 151 next to Chrome
   and Edge.

### Verdicts

Support is webstatus.dev on 2026-12-15: a Baseline status, or the browsers that ship the feature. "MWG" names
the Modern Web Guidance guide, when there is one.

#### PWA and the operating system

| API                     | Verdict  | For Refrain Sheet                                                                                                                                     | Support                                        |
| ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Web Install             | Consider | An install button on refrain-sheet.com for the hosted app. See [Consider](#consider-what-each-needs-first). MWG: `install-web-app`, locked.           | `<install>`: Chrome, Edge 158                  |
| File Handling           | In use   | The hosted manifest's `file_handlers` (`scripts/lib/pwa.mjs`) and `window.launchQueue` (`src/app/launch-files.ts`).                                   | Chrome, Edge 102 (desktop)                     |
| Web Share Target        | Consider | "Share to Refrain Sheet" for a CSV on Android. Needs a change to the service worker's stated policy. See [Consider](#consider-what-each-needs-first). | Chrome 89, Chrome for Android 76, Edge 89      |
| Launch Handler          | Adopt    | Files opened from the desktop join the open window as tabs. See [Adopt](#adopt-what-the-two-pull-requests-would-do).                                  | Chrome, Edge 110 (desktop)                     |
| Window Controls Overlay | Consider | The installed desktop app could put the menu bar in the title bar. Needs a design.                                                                    | Chrome, Edge 105 (desktop)                     |
| Window Management       | No       | The app is one window; there is nothing to place across screens.                                                                                      | Chrome, Edge 111                               |
| App Badging             | Consider | A dot on the app icon while a tab has unsaved changes. Low value.                                                                                     | Chrome, Edge 81; Safari 17; Safari on iOS 16.4 |

#### Files and devices

| API                        | Verdict | For Refrain Sheet                                                                                                                                                                                                                       | Support                                        |
| -------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| File System Access         | In use  | Open, Save writing back to the file, and the handles behind File > Open Recent (`src/app/file-access.ts`, `src/app/recent-files.ts`). Other browsers read through a file input and save by download.                                    | Chrome, Edge 86; Chrome for Android 132        |
| Origin Private File System | In use  | Only to delete the removed AI assistant's model files (`src/app/ai-model-cleanup.ts`). Not for autosave: the threat model keeps file contents out of browser storage, and from `file://` Chromium shares storage with every local file. | Baseline Widely available                      |
| Async Clipboard            | In use  | Cells are copied and pasted as text, and a range is copied as a picture with `ClipboardItem` (`src/app/clipboard-controller.ts`). MWG: `copy-button`.                                                                                   | Baseline Newly available (2024-06-11)          |
| Local Font Access          | In use  | Format > Font… also lists the fonts installed on the device, where the browser offers it and the user allows it (`src/ui/font-choices.ts`).                                                                                             | Chrome, Edge 103                               |
| Web Serial                 | No      | No serial devices in a CSV editor.                                                                                                                                                                                                      | Chrome 89, Edge 89, Firefox 151 (add-on-gated) |
| WebHID                     | No      | No HID devices to talk to.                                                                                                                                                                                                              | Limited                                        |
| Web NFC                    | No      | No NFC use.                                                                                                                                                                                                                             | Chrome for Android 100                         |
| WebUSB                     | No      | No USB devices to talk to.                                                                                                                                                                                                              | Limited                                        |
| Web Bluetooth              | No      | No Bluetooth devices to talk to.                                                                                                                                                                                                        | Limited                                        |
| Barcode Detection          | No      | Handheld barcode scanners type like a keyboard, so they already fill cells. Reading codes from the camera is not an editor's task.                                                                                                      | Chrome for Android 83                          |
| Web MIDI                   | No      | No MIDI use.                                                                                                                                                                                                                            | Limited                                        |

#### Rendering, media, transport and input

| API                         | Verdict  | For Refrain Sheet                                                                                                                                   | Support                               |
| --------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| WebGPU                      | No       | The WebAssembly core does the heavy work, and the AI assistant that used WebGPU is frozen. MWG: `data-parallel-computation`.                        | Limited                               |
| WebCodecs                   | No       | No audio or video.                                                                                                                                  | Limited                               |
| WebTransport                | No       | The app makes no network request at runtime (`connect-src 'none'`).                                                                                 | Baseline Newly available (2026-03-24) |
| View Transitions            | Watch    | No transition is wanted today. See [Watch](#watch-what-would-change-the-verdict). MWG: `same-document-transitions`, `scoped-component-transitions`. | Baseline Newly available (2025-10-14) |
| Navigation API              | No       | The app is one screen with no routes or history entries of its own.                                                                                 | Baseline Newly available (2026-01-13) |
| HTML-in-Canvas              | No       | The grid is DOM, virtualized; nothing is drawn into a canvas that needs HTML. MWG: `expose-canvas-content-to-browser-features`, locked.             | Chrome, Edge 157                      |
| Document Picture-in-Picture | Watch    | No feature needs an always-on-top window yet.                                                                                                       | Chrome, Edge 130; Firefox 151         |
| Region Capture              | No       | The app does not share or capture screens.                                                                                                          | Chrome, Edge 104                      |
| Element Capture             | No       | Same as Region Capture.                                                                                                                             | Chrome, Edge 132                      |
| Capture Handle              | No       | Same as Region Capture.                                                                                                                             | Chrome, Edge 102                      |
| EyeDropper                  | Consider | "Pick from screen" in the color picker. See [Consider](#consider-what-each-needs-first).                                                            | Chrome, Edge 96 (desktop)             |
| EditContext                 | Watch    | Chromium only; the cell editor's IME handling works today with native text controls in every browser.                                               | Chrome, Edge 121                      |

#### Built-in AI and agents

| API               | Verdict | For Refrain Sheet                                                                                                                    | Support                                      |
| ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| Translator        | Watch   | A "translate a column" tool could start here, after the AI freeze's conditions are met. MWG: `translator`, locked.                   | Chrome 138, Edge 148                         |
| Language Detector | Watch   | Only useful together with Translator. MWG: `language-detection`, locked.                                                             | Chrome 138, Chrome for Android 157, Edge 148 |
| Summarizer        | No      | Nothing in a CSV editor needs a summary of long text, and the AI freeze applies. MWG: `summarizer`, locked.                          | Chrome, Edge 138                             |
| Prompt API        | Watch   | Idea A8 in [`feature-ideas-2026-12.md`](feature-ideas-2026-12.md) names it. MWG: `language-model`, locked.                           | Chrome 148                                   |
| WebMCP            | Watch   | The typed command layer would map well to agent tools, but see [Watch](#watch-what-would-change-the-verdict). MWG: `webmcp`, locked. | No shipping browser (origin trial)           |

#### Sign-in, payments and sessions

| API                              | Verdict | For Refrain Sheet                                                                               | Support                    |
| -------------------------------- | ------- | ----------------------------------------------------------------------------------------------- | -------------------------- |
| WebAuthn                         | No      | No accounts. (MWG has passkey guides; none applies.)                                            | Baseline Widely available  |
| FedCM                            | No      | No identity provider of our own; Google Drive sign-in in the hosted build is Google's own flow. | Chrome, Edge 136           |
| Digital Credentials              | No      | No credentials to verify.                                                                       | Limited                    |
| Secure Payment Confirmation      | No      | No payments.                                                                                    | Limited                    |
| Device Bound Session Credentials | No      | No server sessions.                                                                             | No shipping browser listed |

#### The app's own plumbing

| API              | Verdict | For Refrain Sheet                                                                                                                          | Support                                |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Web Locks        | Adopt   | Keep two windows from losing each other's File > Open Recent entry. See [Adopt](#adopt-what-the-two-pull-requests-would-do).               | Baseline Widely available (2024-09-14) |
| Compute Pressure | No      | Long scans already yield with `scheduler.yield()` (`src/core/scheduler.ts`), with the timer fallback MWG's `break-up-long-tasks` asks for. | Chrome, Edge 125                       |
| Background Fetch | No      | Nothing is downloaded.                                                                                                                     | Limited                                |

### Adopt: what the two pull requests would do

**Web Locks for File > Open Recent.** `recordRecentFile()` in `src/app/recent-files.ts` reads the list in one
IndexedDB transaction, awaits `isSameEntry()` for each entry, then writes the whole list in a second
transaction. Two windows that record a file at the same moment can each write a list without the other's
entry, and today each file opened from the desktop on its own opens another window. Holding one lock
(`navigator.locks.request('refrain-sheet-recent-files', …)`) around the read and the write in
`recordRecentFile()`, `removeRecentFile()` and `clearRecentFiles()` puts them in order across windows. Web Locks
is Baseline Widely available, so no fallback is needed beyond running without the lock where `navigator.locks`
is missing (tests, and the in-memory list used from `file://`). Size S; one unit test with a fake lock manager.
No user-visible change except that the entry is no longer lost, so it needs a short CHANGELOG line.

**Launch Handler.** Add `launch_handler: { client_mode: 'focus-existing' }` to the hosted manifest
(`buildWebManifest()` in `scripts/lib/pwa.mjs`). A file opened from the desktop while the app is open then
becomes a tab of that window, and the browser brings the window forward. `installLaunchFiles()` already takes
every launch in order, so the app code does not change. Never use `navigate-existing`: it reloads the window,
which would throw away unsaved edits. The trade-off the maintainer has to accept: opening the app from its icon
also brings the open window forward instead of opening a second, empty one. Other browsers ignore the member.
`npm run check:dist:hosted` should assert the mode. Size S, with a CHANGELOG line.

### Consider: what each needs first

- **Web Install on refrain-sheet.com.** An `<install>` element pointing to the hosted app's manifest, next to
  the existing links to app.refrain-sheet.com, would install the app from the landing page. It needs three
  things. First, the Modern Web Guidance opt-in for volatile features, because the `install-web-app` guide is
  locked. Second, an explicit `id` in the hosted manifest, set to the identity browsers already derive from
  `start_url` (`/`), so the app installed today and the one installed from the button are the same app. Third,
  the plain link stays for every other browser.
- **EyeDropper.** A "Pick from screen" button in the color picker's "More colors" section
  (`src/ui/color-picker.ts`), shown only where `window.EyeDropper` exists. The picked color goes through the same
  `#rrggbb` path as a typed code. Small, but it adds a label in both locales and changes a section every color
  choice in the app shares.
- **Window Controls Overlay.** `display_override: ['window-controls-overlay']` and the `env(titlebar-area-*)`
  variables would let the installed desktop app use the title bar for the menu bar. It changes the top of every
  screen, so it needs a design, including the IP policy check
  ([`knowledge/decisions/ip-risk-policy.md`](../../knowledge/decisions/ip-risk-policy.md)) so it does not copy
  another product's title bar.
- **Web Share Target.** On Android, a CSV from mail or a file manager could be shared straight to the app. The
  share arrives as a `POST` to the service worker, which today answers only the app's own `GET` requests, and the
  file must be held until the page reads it. That changes the service worker's policy in
  [`knowledge/operations/security-threat-model.md`](../../knowledge/operations/security-threat-model.md), so it
  needs a threat-model update and a review. Not available on iPhone.
- **App Badging.** A dot on the installed app's icon while any tab has unsaved changes. On iPhone the badge also
  needs notification permission, which the app never asks for. Decide first whether such a reminder is wanted at
  all.

### Watch: what would change the verdict

- **View Transitions.** If a panel or menu animation is wanted later, MWG's `scoped-component-transitions` says to
  call `element.startViewTransition()` on the component rather than on `document`, so fixed and popover UI stay
  on top and the rest of the page stays usable, and to honour reduced motion. Never on the virtualized grid.
- **Document Picture-in-Picture.** Revisit if a feature needs a small always-on-top window (for example a
  pinned view of a few cells while working in another app).
- **EditContext.** Moving the cell editor to it would mean running the whole IME test matrix
  ([`knowledge/ui/editing-and-ime.md`](../../knowledge/ui/editing-and-ime.md)) again, for Chromium only.
  Revisit when Firefox and Safari ship it.
- **Translator, Language Detector, Prompt API.** The AI assistant is frozen
  ([`knowledge/decisions/ai-assistant-frozen.md`](../../knowledge/decisions/ai-assistant-frozen.md)), and MWG locks
  all three guides as single-engine features. Any use would be hosted build only, after the record's conditions
  are met.
- **WebMCP.** Exposing the command layer (`src/app/commands/`) as tools would let a browser's agent edit sheets.
  It is an origin trial, its guide is locked, and handing sheet contents to an agent needs a threat-model
  decision first: today nothing a person opens ever leaves the page.

### Locked guides

Modern Web Guidance keeps these guides locked until the project opts in, and its instructions forbid an agent
from opting in for the project:

- one engine only ("volatile"): `install-web-app` (`<install>`, `navigator.install()`), `translator`,
  `language-detection`, `summarizer`, `language-model`, `expose-canvas-content-to-browser-features` and
  `export-html-media-from-canvas` (HTML-in-Canvas);
- origin trials: `webmcp`, `agentic-forms`, `agentic-javascript-tools`.

The maintainer opts in from a terminal, with `npx modern-web-guidance@latest set-allow-volatile-features` or
`npx modern-web-guidance@latest set-allow-origin-trials`. Only Web Install (Consider) needs one now.

### Before adopting any of these

Adapted from the catalog's own checklist, with this project's rules added:

1. Tell a published specification, a trial, on by default, and working on the target OS apart. A standards
   position is not an implementation.
2. A feature does not pass because it exists. Try a refused permission, a cancel, an unsupported format and,
   for files, a file moved or deleted since.
3. The main task must still work without the feature. Every candidate above is a progressive enhancement:
   Firefox, Safari and the offline `file://` build keep today's path.
4. Nothing may add a network request at runtime (`npm run check:dist`), and the `file://` build gets no service
   worker, manifest or launch queue.

### Recommended order

1. Web Locks: it fixes a real, if rare, lost entry, uses a Baseline feature and needs no decision.
2. Launch Handler, once the maintainer accepts the window behavior.
3. Web Install on the landing page, after the opt-in and the manifest `id`.
4. EyeDropper.

## 日本語

### 何を、どう確かめたか

メンテナーから受け取ったカタログ（2026-12-15 版、公開資料をもとにした採用候補 42 件。実機での検証はしていません）と、その基準になっている Web Install API の計 43 件を、次の 3 つの観点で確かめました。

- **Modern Web Guidance**：`skills-lock.json` で固定しているエージェント用スキル（スキルのバージョン 2026_12_03-43a3eefc）。API ごとにガイドを検索し、ガイドがあるものは読みました。1 つのブラウザエンジンにしかない機能と、オリジントライアル中の機能のガイドは、プロジェクトが明示的に許可するまで読めません。今回は許可していません（[読めなかったガイド](#読めなかったガイド) を参照）。
- **ブラウザの対応状況**：2026-12-15 時点の [webstatus.dev](https://webstatus.dev/)（web-features のデータ）。カタログが独自に書いている点は、各ブラウザの公式の発表で確かめました。
- **Refrain Sheet に合うか**：`main`（v0.10.13）のコードと、このプロジェクトの決まりに照らしました。実行中にネットワークへ接続しない、オフラインの `file://` 版には Service Worker もマニフェストも launch queue もない、ファイルの中身をブラウザのストレージに残さない、アカウントもサーバーもない、という決まりです。

判定の区分：

- **使用中**：すでに出荷済み。
- **採用**：今の作りに合う小さな段階的拡張。次に取り組む候補です。
- **検討**：合うが、先に設計か判断が必要。
- **様子見**：将来は合うかもしれないが、まだ早い（1 つのエンジンだけ、オリジントライアル中、またはプロジェクトの決定で止めている）。
- **不採用**：Refrain Sheet の用途に合わない、またはオフラインでアカウントのない設計と相いれない。

### まとめ

- **使用中（5 件）**：File Handling、File System Access、Async Clipboard、Local Font Access、Origin Private File System（削除した AI アシスタントのモデルを消すためだけに使用）。
- **採用（2 件）**：「最近使ったファイル」のための Web Locks、Launch Handler。
- **検討（5 件）**：ランディングページでの Web Install、EyeDropper、Window Controls Overlay、Web Share Target、App Badging。
- **様子見（7 件）**：View Transitions、Document Picture-in-Picture、EditContext、Translator、Language Detector、Prompt API、WebMCP。
- **不採用（24 件）**：残りすべて。機器との連携、画面の取り込み、通信、ログインや決済の API は、このエディタにない作業のためのものです。

### カタログの訂正と補足

1. **HTML-in-Canvas**：カタログは「Chrome 160 までの試験延長で、正式出荷ではない」としています。Chrome 自身の資料が食い違っています。[HTML-in-Canvas in Chrome 157](https://developer.chrome.com/blog/html-in-canvas)（2026-10-26）は Chrome 157 を「正式な安定版リリース」と書き、webstatus.dev も Chrome と Edge の 157 を挙げています。一方、[HTML-in-Canvas のアップデート](https://developer.chrome.com/blog/html-in-canvas-ot-changes?hl=ja) は今も「Chrome 160 まで試験提供」と書いています。Modern Web Guidance は「1 つのエンジンで出荷済み」と扱っています。どちらにしても、グリッドは canvas ではなく DOM で描いているので、この判定には影響しません。
2. **Firefox 151 の Web Serial**：正しい内容です。2026-05-19 からデスクトップ版で使えます。ただし Mozilla は [アドオンを介する形](https://groups.google.com/a/mozilla.org/g/dev-platform/c/rwTxmEBoAvM) で出荷しています。カタログのリンク先は MCP サーバーについての無関係な MDN の記事です。Mozilla の発表は [Mozilla and Adafruit bring Web Serial workflows to Firefox](https://blog.mozilla.org/en/firefox/firefox-web-serial-adafruit/) です。
3. **Web Install**：デスクトップ版の Chrome と Edge 158 で既定有効になったことを確かめました（[Microsoft Edge のブログ、2026-12-10](https://blogs.windows.com/msedgedev/2026/12/10/making-the-web-a-better-place-to-discover-and-install-apps/)）。Chrome 158 の安定版は 2026-11-17 です（[リリースノート](https://chromestatus.com/release-notes/158)）。Chrome は 153 から 2 週間ごとのリリースです。補足が 2 つあります。`navigator.install()` は利用者の許可を求めますが、`<install>` 要素は求めません。webstatus.dev は `<install>` を Chrome と Edge の 158（Android 版 Chrome を含む）に挙げていますが、`navigator.install()` にはまだ出荷済みのブラウザがありません。
4. **WebMCP**：カタログでは状況を確認できていませんでした。Blink の [Intent to Experiment](https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8) は Chrome 149 から 156 のオリジントライアルを承認しています。web-features は `document.modelContext` という名前で、出荷済みのブラウザなしとしています。Modern Web Guidance もオリジントライアル中として扱います。古い記事は `navigator.modelContext` と書いています。
5. **Document Picture-in-Picture**：もう Chromium だけではありません。webstatus.dev は Chrome と Edge に加えて Firefox 151 を挙げています。

### 判定

各表の判定と理由は、上の英語の表と同じです。対応状況は英語の表を見てください。

#### PWA・OS 連携

| API                     | 判定   | Refrain Sheet にとって                                                                                                |
| ----------------------- | ------ | --------------------------------------------------------------------------------------------------------------------- |
| Web Install             | 検討   | refrain-sheet.com にホスト版をインストールするボタンを置く。下の「検討」を参照。ガイドはロック中。                    |
| File Handling           | 使用中 | ホスト版マニフェストの `file_handlers`（`scripts/lib/pwa.mjs`）と `window.launchQueue`（`src/app/launch-files.ts`）。 |
| Web Share Target        | 検討   | Android で CSV を共有メニューから直接開く。Service Worker の方針を変える必要がある。                                  |
| Launch Handler          | 採用   | デスクトップから開いたファイルを、開いているウィンドウのタブとして開く。下の「採用」を参照。                          |
| Window Controls Overlay | 検討   | インストールしたデスクトップ版で、タイトルバーにメニューバーを置く。設計が必要。                                      |
| Window Management       | 不採用 | 1 つのウィンドウで使うアプリで、複数の画面に置くものがない。                                                          |
| App Badging             | 検討   | 未保存のタブがある間、アプリのアイコンに点を付ける。効果は小さい。                                                    |

#### ファイル・機器

| API                        | 判定   | Refrain Sheet にとって                                                                                                                                                                                                                          |
| -------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File System Access         | 使用中 | 開く、元のファイルへの上書き保存、「最近使ったファイル」のハンドル（`src/app/file-access.ts`、`src/app/recent-files.ts`）。ほかのブラウザでは、ファイル入力で読み、ダウンロードで保存する。                                                     |
| Origin Private File System | 使用中 | 削除した AI アシスタントのモデルを消すためだけ（`src/app/ai-model-cleanup.ts`）。自動保存には使わない。脅威モデルでファイルの中身をブラウザに残さないと決めており、`file://` では Chromium がローカルファイルすべてでストレージを共有するため。 |
| Async Clipboard            | 使用中 | セルはテキストとしてコピー・貼り付けし、範囲を画像としてコピーするときに `ClipboardItem` を使う（`src/app/clipboard-controller.ts`）。                                                                                                          |
| Local Font Access          | 使用中 | 書式 > フォント… で、ブラウザが対応し利用者が許可したとき、端末にインストール済みのフォントも一覧に出す（`src/ui/font-choices.ts`）。                                                                                                           |
| Web Serial                 | 不採用 | CSV エディタにシリアル機器との通信はない。                                                                                                                                                                                                      |
| WebHID                     | 不採用 | 通信する HID 機器がない。                                                                                                                                                                                                                       |
| Web NFC                    | 不採用 | NFC を使う場面がない。                                                                                                                                                                                                                          |
| WebUSB                     | 不採用 | 通信する USB 機器がない。                                                                                                                                                                                                                       |
| Web Bluetooth              | 不採用 | 通信する Bluetooth 機器がない。                                                                                                                                                                                                                 |
| Barcode Detection          | 不採用 | 手持ちのバーコードリーダーはキーボードとして文字を打つので、今でもセルに入力できる。カメラからの読み取りはエディタの仕事ではない。                                                                                                              |
| Web MIDI                   | 不採用 | MIDI を使う場面がない。                                                                                                                                                                                                                         |

#### 描画・映像・通信・入力

| API                         | 判定   | Refrain Sheet にとって                                                                             |
| --------------------------- | ------ | -------------------------------------------------------------------------------------------------- |
| WebGPU                      | 不採用 | 重い処理は WebAssembly のコアが受け持つ。WebGPU を使っていた AI アシスタントは凍結した。           |
| WebCodecs                   | 不採用 | 音声も映像も扱わない。                                                                             |
| WebTransport                | 不採用 | 実行中にネットワークへ接続しない（`connect-src 'none'`）。                                         |
| View Transitions            | 様子見 | 今はほしい遷移がない。下の「様子見」を参照。                                                       |
| Navigation API              | 不採用 | 画面は 1 つで、独自のルートも履歴もない。                                                          |
| HTML-in-Canvas              | 不採用 | グリッドは仮想化した DOM で、HTML を canvas に描く場面がない。ガイドはロック中。                   |
| Document Picture-in-Picture | 様子見 | 最前面の小窓が必要な機能が、まだない。                                                             |
| Region Capture              | 不採用 | 画面の共有も取り込みもしない。                                                                     |
| Element Capture             | 不採用 | Region Capture と同じ。                                                                            |
| Capture Handle              | 不採用 | Region Capture と同じ。                                                                            |
| EyeDropper                  | 検討   | 色の選択に「画面から取る」を足す。下の「検討」を参照。                                             |
| EditContext                 | 様子見 | Chromium だけ。セル編集の IME 対応は、今もすべてのブラウザで標準のテキスト入力を使って動いている。 |

#### ブラウザ内 AI・エージェント連携

| API               | 判定   | Refrain Sheet にとって                                                                           |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------ |
| Translator        | 様子見 | 「列を翻訳する」道具の入り口になりうる。AI の凍結を解く条件を満たしてから。ガイドはロック中。    |
| Language Detector | 様子見 | Translator と組み合わせて初めて役に立つ。ガイドはロック中。                                      |
| Summarizer        | 不採用 | CSV エディタに長文の要約が要る場面がなく、AI の凍結も当てはまる。ガイドはロック中。              |
| Prompt API        | 様子見 | [`feature-ideas-2026-12.md`](feature-ideas-2026-12.md) の案 A8 が挙げている。ガイドはロック中。  |
| WebMCP            | 様子見 | 型付きのコマンド層はエージェント用のツールにしやすいが、下の「様子見」を参照。ガイドはロック中。 |

#### 認証・決済・セッション

| API                              | 判定   | Refrain Sheet にとって                                                                     |
| -------------------------------- | ------ | ------------------------------------------------------------------------------------------ |
| WebAuthn                         | 不採用 | アカウントがない（パスキーのガイドはあるが、当てはまらない）。                             |
| FedCM                            | 不採用 | 独自の ID プロバイダーがない。ホスト版の Google ドライブのログインは Google 自身の仕組み。 |
| Digital Credentials              | 不採用 | 確かめる資格情報がない。                                                                   |
| Secure Payment Confirmation      | 不採用 | 決済がない。                                                                               |
| Device Bound Session Credentials | 不採用 | サーバーのセッションがない。                                                               |

#### アプリの内部基盤

| API              | 判定   | Refrain Sheet にとって                                                                                                                                            |
| ---------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web Locks        | 採用   | 2 つのウィンドウが「最近使ったファイル」の項目を互いに消してしまうのを防ぐ。下の「採用」を参照。                                                                  |
| Compute Pressure | 不採用 | 長い走査はすでに `scheduler.yield()` で区切っている（`src/core/scheduler.ts`）。Modern Web Guidance の `break-up-long-tasks` が求めるタイマーの代替も備えている。 |
| Background Fetch | 不採用 | ダウンロードするものがない。                                                                                                                                      |

### 採用：2 つのプルリクエストですること

**「最近使ったファイル」に Web Locks。** `src/app/recent-files.ts` の `recordRecentFile()` は、一覧を IndexedDB の 1 つ目のトランザクションで読み、項目ごとに `isSameEntry()` を待ってから、2 つ目のトランザクションで一覧全体を書きます。2 つのウィンドウが同時に記録すると、互いの項目を含まない一覧で上書きしてしまうことがあります。今は、デスクトップからファイルを 1 つずつ開くと、そのたびに新しいウィンドウが開きます。`recordRecentFile()`、`removeRecentFile()`、`clearRecentFiles()` の読み書きを 1 つのロック（`navigator.locks.request('refrain-sheet-recent-files', …)`）で囲めば、ウィンドウをまたいで順番に処理されます。Web Locks は Baseline の Widely available なので、`navigator.locks` がない場合（テストと、`file://` で使うメモリ上の一覧）にロックなしで動かすだけで足ります。規模は S。偽のロックを使った単体テストを 1 つ足します。利用者に見える変化は「項目が消えなくなる」ことだけなので、CHANGELOG に短く書きます。

**Launch Handler。** ホスト版のマニフェスト（`scripts/lib/pwa.mjs` の `buildWebManifest()`）に `launch_handler: { client_mode: 'focus-existing' }` を足します。アプリを開いている間にデスクトップからファイルを開くと、そのウィンドウのタブになり、ブラウザがウィンドウを前面に出します。`installLaunchFiles()` はすでに起動ごとのファイルを順番に受け取るので、アプリのコードは変わりません。`navigate-existing` は使わないでください。ウィンドウを読み込み直すので、未保存の編集が消えます。メンテナーに了承してもらう必要がある代わりの点：アイコンからアプリを開いたときも、2 つ目の空のウィンドウではなく、開いているウィンドウが前面に出ます。ほかのブラウザはこの項目を無視します。`npm run check:dist:hosted` でこの設定を確かめるようにします。規模は S で、CHANGELOG に書きます。

### 検討：それぞれ先に必要なこと

- **refrain-sheet.com での Web Install。** ホスト版のマニフェストを指す `<install>` 要素を、app.refrain-sheet.com への今のリンクの隣に置けば、ランディングページからアプリをインストールできます。必要なことは 3 つです。1 つ目は、`install-web-app` のガイドがロック中なので、Modern Web Guidance で「1 つのエンジンだけの機能」を許可すること。2 つ目は、ホスト版のマニフェストに `id` を明示すること。値は、ブラウザが今 `start_url` から求めている識別子（`/`）にします。こうすると、今インストールされているアプリと、ボタンからインストールしたアプリが同じアプリになります。3 つ目は、ほかのブラウザのために今のリンクを残すことです。
- **EyeDropper。** 色の選択の「その他の色」の欄（`src/ui/color-picker.ts`）に「画面から取る」ボタンを足し、`window.EyeDropper` があるときだけ表示します。取った色は、コードを入力したときと同じ `#rrggbb` の経路を通します。小さな変更ですが、両方の言語に文言が増え、アプリ中の色の選択すべてが共有する部分を変えます。
- **Window Controls Overlay。** `display_override: ['window-controls-overlay']` と `env(titlebar-area-*)` を使うと、インストールしたデスクトップ版でタイトルバーにメニューバーを置けます。すべての画面の上端が変わるので設計が必要です。ほかの製品のタイトルバーをまねないよう、IP の方針（[`knowledge/decisions/ip-risk-policy.md`](../../knowledge/decisions/ip-risk-policy.md)）にも照らします。
- **Web Share Target。** Android で、メールやファイル管理アプリの CSV を直接このアプリへ共有できます。共有は Service Worker への `POST` として届きますが、今の Service Worker はアプリ自身の `GET` にしか応えません。さらに、ページが読むまでファイルを預かる必要があります。[`knowledge/operations/security-threat-model.md`](../../knowledge/operations/security-threat-model.md) の Service Worker の方針が変わるので、脅威モデルの更新とレビューが必要です。iPhone では使えません。
- **App Badging。** 未保存のタブがある間、インストールしたアプリのアイコンに点を付けます。iPhone では通知の許可も必要ですが、このアプリは通知の許可を求めません。まず、そうした知らせがほしいかどうかを決めてください。

### 様子見：判定が変わる条件

- **View Transitions。** 今後パネルやメニューに動きがほしくなったら、Modern Web Guidance の `scoped-component-transitions` に従い、`document` ではなく部品の要素で `element.startViewTransition()` を呼びます。固定配置の UI やポップオーバーが上に残り、ページのほかの部分も操作できます。動きを減らす設定にも従います。仮想化したグリッドには使いません。
- **Document Picture-in-Picture。** 最前面の小窓が必要な機能（たとえば、別のアプリで作業しながら数セルを見ておく表示）ができたら見直します。
- **EditContext。** セル編集をこれに移すと、IME のテスト一式（[`knowledge/ui/editing-and-ime.md`](../../knowledge/ui/editing-and-ime.md)）を Chromium のためだけにやり直すことになります。Firefox と Safari が出荷したら見直します。
- **Translator、Language Detector、Prompt API。** AI アシスタントは凍結しています（[`knowledge/decisions/ai-assistant-frozen.md`](../../knowledge/decisions/ai-assistant-frozen.md)）。Modern Web Guidance も、3 つとも 1 つのエンジンだけの機能としてガイドをロックしています。使うとしてもホスト版だけで、凍結の記録にある条件を満たしてからです。
- **WebMCP。** コマンド層（`src/app/commands/`）をツールとして公開すると、ブラウザのエージェントがシートを編集できるようになります。ただしオリジントライアル中で、ガイドもロック中です。さらに、シートの中身をエージェントに渡すには、先に脅威モデルでの判断が必要です。今は、開いたファイルの中身がページの外へ出ることはありません。

### 読めなかったガイド

Modern Web Guidance は、プロジェクトが許可するまで次のガイドを読ませません。エージェントがプロジェクトに代わって許可することも禁じています。

- 1 つのエンジンだけの機能（volatile）：`install-web-app`（`<install>`、`navigator.install()`）、`translator`、`language-detection`、`summarizer`、`language-model`、`expose-canvas-content-to-browser-features` と `export-html-media-from-canvas`（HTML-in-Canvas）。
- オリジントライアル：`webmcp`、`agentic-forms`、`agentic-javascript-tools`。

許可はメンテナーが端末で `npx modern-web-guidance@latest set-allow-volatile-features` または `npx modern-web-guidance@latest set-allow-origin-trials` を実行して行います。今必要なのは、「検討」の Web Install のための前者だけです。

### 採用する前の確認

カタログの確認手順に、このプロジェクトの決まりを足したものです。

1. 仕様の公開、試験提供、既定有効、対象 OS での実際の動作を区別する。標準化に対する立場は実装状況ではない。
2. API があるだけで合格にしない。権限の拒否、キャンセル、対応していない形式、ファイルなら移動や削除のあとも試す。
3. その機能がなくても主な作業ができること。上の候補はすべて段階的拡張で、Firefox、Safari、オフラインの `file://` 版は今の経路のまま動く。
4. 実行中のネットワーク接続を増やさない（`npm run check:dist`）。`file://` 版には Service Worker もマニフェストも launch queue も入れない。

### おすすめの順番

1. Web Locks。まれでも実際に起きる項目の消失を防ぎ、Baseline の機能で、判断も要りません。
2. Launch Handler。ウィンドウの振る舞いをメンテナーが了承してから。
3. ランディングページでの Web Install。ガイドの許可とマニフェストの `id` のあとで。
4. EyeDropper。
