---
type: operations-concept
title: Security threat model
description: The offline-by-design guarantee, the Google Drive sync exception's exact scope, the trust-boundary/control table, and how the formula engine treats every input as hostile.
sources:
  - resource: ../../src/app/recent-files.ts
  - resource: ../../src/app/launch-files.ts
  - resource: ../../src/app/offline-support.ts
  - resource: ../../src/app/commands/open-again.ts
  - resource: ../../src/ui/shell/window-title.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T12:00:58Z
---

# Security threat model

Refrain Sheet is a **local-first, fully offline** CSV/spreadsheet editor. It
runs from a single static HTML file (or GitHub Pages), executes entirely in
the browser, and makes **no network requests at runtime** — no analytics,
no remote APIs, no CDNs, no remote fonts, no telemetry.

## Scope of the no-network guarantee

This applies to the CSV/spreadsheet editor itself — the hosted build served
at app.refrain-sheet.com, and the offline build shipped in the release
ZIPs — which continues to make zero network connections of any kind at
runtime, enforced by `npm run check:dist` / `npm run check:dist:hosted` and
their `connect-src 'none'` CSP. It does not extend to the separate
marketing landing page (`site/`, built by `npm run build:landing`,
served at refrain-sheet.com), which is static informational content, not
the editor. The landing page may load Google Analytics (`gtag.js`), and
only after the visitor explicitly accepts a cookie-consent banner —
declining or ignoring the banner loads nothing (`site/consent.js`).

## Exception: opt-in Google Drive sync (hosted build only)

The maintainer approved a narrow exception to the guarantee above (issues
#413 and #416): the hosted build at app.refrain-sheet.com offers **opt-in**
Google Drive sync.

- **Opt-in, off by default.** No cloud-sync network request may occur
  unless a user has explicitly enabled the feature.
- **Hosted build only.** The offline `file://` build and the downloadable
  release ZIP are **not** covered and must keep making zero network
  connections of any kind — `npm run check:dist`'s `connect-src 'none'`
  assertion continues to apply, unchanged. The Drive client is not merely
  disabled there but **compiled out**: `src/app/commands/index.ts` gates it on the
  `__OFFLINE_BUILD__` define (`vite.config.ts`), and `check:dist` fails if
  the offline bundle contains any Google endpoint.
- **Nothing loads until the user asks.** Google's scripts are fetched
  lazily, on the first Drive command.

### How Drive sync is scoped

- **`drive.file` only.** The app may touch files it created itself, or
  files the user handed it through the Google Picker — never the rest of
  the user's Drive. It cannot list, share, or delete anything. This is a
  _non-sensitive_ scope, so publishing the app needs only basic OAuth
  verification.
- **A save looks before it overwrites.** The tab keeps Drive's id of the
  version it opened or last saved (`headRevisionId`). Right before an
  upload the app asks Drive for the current one, and asks the user when it
  is another (`askIfChangedOnDrive` in `src/app/commands/drive-io.ts`). A
  change that arrives between that look and the upload is overwritten all
  the same: [v3 of the API has no
  `etag`](https://developers.google.com/drive/api/guides/v2-to-v3-reference),
  so an upload cannot be made to depend on the version. It sends the
  content alone, since the name it knows would undo a rename.
- **Only the tab that shows the file overwrites it.** The file's id reaches
  the tab with the file itself (`OpenedFile.drive`, `fromFile` in
  `src/app/commands/shared.ts`), not through the tab in front when the file
  is open: the user may have gone to another one by then. A document made
  from the file, such as an `.rsf` file, gets no id. A file on this device
  with the same name and content is another file.
- **No stored credential.** Sign-in uses the Google Identity Services
  _token_ model: an access token only, roughly one hour, with **no refresh
  token and no offline access requested**. The token lives in a
  module-local variable and is gone on reload — never `localStorage`, a
  cookie, or IndexedDB.
- **The client id is a public identifier, not a secret.** Delivered as the
  `GOOGLE_OAUTH_CLIENT_ID` repository _variable_ (never `secrets.*`),
  injected at build time, and reaches the hosted build only.
  `npm run check:dist` fails if the offline bundle ever contains one.
- **Origins and keyword grants are separated.** The hosted policy names the
  specific Google origins the Picker and Drive API need, in
  `HOSTED_ALLOWLIST`. Keyword grants live in a second list,
  `HOSTED_KEYWORD_GRANTS`, because they are categorically more dangerous —
  an origin permits one host, a keyword applies to every source in its
  directive. `scripts/check/dist.mjs` rejects any `'unsafe-*'` the built
  policy uses that is not declared there.
- **`style-src 'unsafe-inline'` is granted, to the hosted build only.**
  Google's `api.js` styles the picker dialog with inline style attributes
  and injected `<style>` elements in the parent page; there is no nonce or
  hash alternative since Google's script generates the markup at runtime.
  It grants no script capability — cell values are still rendered as text,
  never HTML, and there is no `eval`/`new Function` anywhere.
  `'unsafe-eval'` is never granted, and the offline build never sees any of
  this.
- **Same encoders as a local save.** An upload reuses the ordinary save
  path, so CSV fidelity is not weakened by the network path.

## Removed: the in-browser AI assistant

Up to v0.10.10 the hosted build also offered an opt-in AI assistant that
downloaded a small language model from Hugging Face and ran it in the
browser. It was removed on 2026-12-14
([ai-assistant-frozen.md](../decisions/ai-assistant-frozen.md)), and with
it every grant it needed: the hosted CSP no longer names Hugging Face
(`huggingface.co`, `*.hf.co`), `connect-src 'self'`, or `worker-src blob:`,
and no build ships `ai-runtime/` files (`npm run check:dist` and
`check:dist:hosted` fail if one does). The hosted app deletes a model an
earlier version stored in the browser when it starts
(`src/app/ai-model-cleanup.ts`); that contacts nothing.

### The hosted / offline build split

The two artifacts are built separately so a hosted-only CSP relaxation can
never reach the offline build or the release ZIP:

| Build                   | Output          | Ships as                                  |
| ----------------------- | --------------- | ----------------------------------------- |
| `npm run build`         | `dist/`         | the `file://` build and the release ZIP   |
| `npm run build:hosted`  | `dist-hosted/`  | the GitHub Pages deploy (the hosted site) |
| `npm run build:minimal` | `dist-minimal/` | not shipped yet: the CSV-only edition     |

`scripts/lib/csp.mjs` is the single source of truth for the policy — one CSP
per build mode, substituted into `index.html`'s `__CSP__` placeholder by
`vite.config.ts`. `npm run check:dist` validates `dist/` in offline mode
(requires `connect-src 'none'`, no `http:`/`https:` source anywhere);
`npm run check:dist:hosted` validates `dist-hosted/` in hosted mode
(rejects any origin absent from `HOSTED_ALLOWLIST`). The CSV-only minimal
edition (`src/app/edition.ts`) uses the offline policy, and
`npm run check:dist:minimal` validates `dist-minimal/` exactly as `dist/`.
All assert the built
CSP matches `scripts/lib/csp.mjs` byte-for-byte. `.github/workflows/ci.yml` and
`.github/workflows/release.yml` build and validate both artifacts on every
change.

The offline policy (and so the minimal edition's) also enforces Trusted
Types: `require-trusted-types-for 'script'` makes a supporting browser refuse
a plain string at every DOM injection sink (`innerHTML`,
`insertAdjacentHTML`, `document.write`, a script element's `src`,
`new Worker(url)`, …), and `trusted-types 'none'` forbids creating a policy
that could mint a trusted value. The application writes to none of those
sinks, so this is defence in depth behind "values render as text": a future
HTML sink fails loudly instead of opening an XSS hole. The hosted policy
omits both until Google's Picker and Identity Services, which load through a
script element's `src`, are verified under Trusted Types.

## Exception: offline support for the hosted build (service worker)

The hosted build also works offline after its first visit. A service worker
(`sw.js`) and a web app manifest make that possible. Both are generated at build
time by `scripts/lib/pwa.mjs` and written only into `dist-hosted/`. The offline
`file://` build and the release ZIP carry neither, and they never register a
worker: a service worker cannot be registered from `file://` at all.

- **CSP, hosted only.** `worker-src` gains `'self'` so the worker script can come
  from the app's own origin, and `manifest-src 'self'` is added for the manifest.
  `connect-src` is unchanged, so the worker opens no connection of its own.
- **Same-origin requests only.** The worker answers this app's own `GET`
  requests from its precache. Everything else, including Google Drive and the
  Picker, passes straight to the network.
- **What is precached.** The app shell, its assets, the icons, and the manifest.
  The worker never caches itself.
- **Versions.** Each build has a content version, so the worker file changes
  whenever a precached file changes. A newer version waits until the person
  chooses to update. The worker deletes only caches under this app's prefix.
- **Open files across an update.** The page that updates hands its open files
  to the version about to take over, and the reloaded page takes them back
  (`KEEP_FILES` and `TAKE_FILES` in `scripts/lib/pwa.mjs`,
  `src/app/commands/open-again.ts`). They stay in the worker's memory: neither
  the page nor the worker writes them to a cache, IndexedDB or
  `sessionStorage`, which holds only a random key and their number. The worker
  lets go of them when they are taken, once, or after 60 seconds. Only a page
  of this origin can send the worker a message. An encrypted file
  crosses as the encrypted bytes and its password is asked for again. A file
  with unsaved changes is not handed over: it holds the update back.
- **Opening files from the operating system.** The manifest's `file_handlers`
  (`scripts/lib/pwa.mjs`) list the app, once installed, as an opener for
  `.csv`, `.tsv`, `.rsf`, Markdown, JSON and YAML files: Open With, or a
  double-click once the person makes it the default. Nothing broader is
  claimed (no wildcard or `application/octet-stream` type, no `.txt` or
  `.xlsx`), and every launch opens the app itself (`./`). The browser asks the
  person before the app first reads a launched file and hands it over as a
  file handle on `window.launchQueue` (`src/app/launch-files.ts`). The file
  then opens through the same path as File > Open, as untrusted input, and
  Save writes through that handle as it does for a dropped file: the browser
  decides whether to ask for write permission, and a refusal falls back to a
  download. A launch while the app is already open goes to the open window
  (`launch_handler` `focus-existing`), whose launch queue takes the files as
  more tabs; the window is never reloaded, so unsaved edits stay.
- **Checked by** `npm run check:dist` (the offline artifact has no worker,
  manifest, or icons, registers no worker, and never reads
  `window.launchQueue`) and `npm run check:dist:hosted` (every precached file
  exists, the worker never precaches itself, the manifest's file handlers
  open the app itself, and a launch goes to the open window).

## Threat model

| Trust boundary                             | Threat                                                                                                                                          | Control                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Opened CSV / `.rsf` files                  | Malicious content (formula injection, XSS, decompression bombs, malformed frames)                                                               | Cell values always render as text (never HTML); formulas run in a sandboxed evaluator (no `eval`/`new Function`); the container and its JSON are strictly validated (identifier, version, CRC-32, types, bounds) with a 512 MiB decompression ceiling.                                                                                                                                                             |
| Opened `.xlsx` files                       | Malicious ZIP/OOXML content (decompression bombs, malformed archives/XML, oversized grids)                                                      | Macros and external links are never read or run; formulas run in the same sandboxed evaluator; text, names and links render as text; XML has no DTD or external entities; a 512 MiB per-entry decompression ceiling and bounds on cells, repeated elements, pictures and the cells its rules look at; any structural failure aborts the whole import.                                                              |
| Password-protected `.xlsx` files           | A container made to hang or exhaust the reader, a cost that freezes the window, changed content, or a password that leaks                       | The compound file is read with every chain bounded by its size and its streams together no longer than it (`src/core/interchange/xlsx/encrypted/compound-file.ts`); at most 1,000,000 hash rounds, in slices; the signature is checked before the workbook is decrypted, and a file of the older kind has none; the password is not kept, and its keys stay in memory; what is inside is read as any `.xlsx` file. |
| Exported and saved `.xlsx` files           | A formula that is harmless here acts when a spreadsheet application opens the file                                                              | Formulas naming a function that connects to a server or starts a program are written as their calculated values (`src/core/interchange/xlsx/write/formula.ts`), and the app says so. `HYPERLINK` becomes a fixed link in a new file and stays a formula only in an opened one. A save into an opened file keeps the macros, links and formulas it came with, and a signed file is not saved into.                  |
| Links of cells in `.xlsx` and `.rsf` files | A target that runs a script or starts a program, a text that hides where a link leads, or an address a `HYPERLINK` formula makes of other cells | Only `http:`, `https:`, `mailto:` and places in the file are followed, judged after removing what a browser ignores (`src/core/link-target.ts`), and only on a press or a command; the page opens without a reference to the app; the target itself, for a formula the one it has now, is always shown beside the cell; any other target is text to read.                                                          |
| Opened Markdown, JSON and YAML files       | Script links, input built to freeze the window                                                                                                  | Links and pictures only with allowed schemes, judged after removing what a browser ignores; reading time grows with the length, not faster; bounds on nesting.                                                                                                                                                                                                                                                     |
| npm dependencies (direct + transitive)     | Malicious package or a compromised release ("Shai-Hulud"-style postinstall worms)                                                               | Minimal dependency count; committed lockfile; `npm ci` (never `npm install`); all install lifecycle scripts disabled; `npm audit` gate; PR dependency review.                                                                                                                                                                                                                                                      |
| Rust / WASM dependencies                   | Malicious or vulnerable crate                                                                                                                   | Few, exactly-pinned (`=x.y.z`) pure-Rust crates; committed `Cargo.lock`; no build downloads; reproducible pinned toolchain.                                                                                                                                                                                                                                                                                        |
| GitHub Actions                             | A compromised action stealing secrets, writing to the repo, or publishing a malicious release                                                   | Read-only default permissions; write scopes granted only to the one job that needs them; `pull_request` (never `pull_request_target`); official GitHub-maintained actions only.                                                                                                                                                                                                                                    |
| Release artifacts                          | Tampering / supply-chain substitution                                                                                                           | SHA-256 checksum, CycloneDX SBOM, signed SLSA-style build-provenance attestation, all published with the release.                                                                                                                                                                                                                                                                                                  |
| Developer machine / secrets                | Leaked credentials                                                                                                                              | No credentials ever committed; `.gitignore` blocks env files and key material; the committed `.npmrc` holds config only.                                                                                                                                                                                                                                                                                           |

### The formula engine treats every input as hostile

Formula text, function arguments, criteria strings, ranges, worksheet
names, and everything decoded from a `.rsf` file are untrusted.

**No code execution, ever.** The engine is a hand-written tokenizer,
parser, and tree-walking evaluator — no `eval`, no `new Function`, no
dynamic JavaScript or Rust generation, no macros, no external or remote
references, no runtime network access.

**No unbounded pattern matching.** The regular expressions of `REGEXTEST` and
the functions beside it run through `SafePattern` (below), with one limit for
all of a formula. Criteria wildcards (`*`, `?`) are matched by a hand-written two-pointer scan that remembers only the
most recent `*` as a backtrack point, so a pattern shaped like
`"*a*a*a*a*a*b"` — the shape that makes a backtracking regex engine take
exponential time — costs milliseconds instead.

**Everything is bounded.** Formula length (8,192), call arguments (255),
parser nesting depth (400 units), cells per range argument (2,000,000),
dynamic-array rows/columns/cells (100,000 / 16,384 / 1,000,000), spill
anchors per worksheet (512), spilled cells per worksheet (1,000,000), text
result length (32,767), criteria length (512), criteria pairs (32), sort
keys (8), and `TEXTSPLIT` delimiters (32) — [formats/rsf/dynamic-arrays.md](../formats/rsf/dynamic-arrays.md)
carries the same table with each bound's rationale. Exceeding one produces
an ordinary formula error in that one cell (`#NUM!`, `#VALUE!`, `#SPILL!`),
never a crash or hang.

Two further correctness controls that happen to matter for safety:
evaluation is deterministic and host-independent (UTC-only dates,
locale-independent case folding, code-point text units), and dynamic-array
results are never persisted, so a file can never carry a pre-computed value
that disagrees with the formula that claims to produce it.

### Patterns a user or a file supplies

Find & Replace, Replace in Column, the check sheets and step files of a CSV,
and the formula functions `REGEXTEST`, `REGEXEXTRACT` and `REGEXREPLACE` take
regular expressions, and a check sheet, a step file or a workbook can come from
someone else. The browser's own engine can take exponential time on a short
pattern and cannot be stopped, so `src/core/pattern/` works out an upper
bound of a pattern's work for each text first (`cost.ts`). Under the bound
the browser's engine runs. Over it, a matcher that never tries the same
step at the same place twice runs instead (`run.ts`); it gives the same
matches and stops at a fixed amount of work. A pattern that reaches that
limit is reported, and nothing is changed: Replace All and the steps are
applied only after every cell has been matched. In a formula it is `#NUM!`.

### Reading time grows with the file, not faster

A file may be small and still ask for a great deal of work. The readers of
Markdown, YAML, JSON and `.xlsx` files therefore take time in proportion to
the input, and stop at a limit where a few bytes can name a large result:

- YAML nested more than 500 levels is not checked, and block quotes in
  Markdown stop at a fixed depth.
- The code editor of JSON and YAML draws a line of more than 20,000 tokens
  without colors.
- A JSON or `.xlsx` file makes at most 20,000,000 cells, and the rules and
  filters of one `.xlsx` file look at no more than that in total.

`tests/core/hostile-cost.test.ts` holds an input for each, and the `slow`
files of `npm run security:dynamic` open in the built application.

### Response headers of the hosted sites

Some protections exist only as response headers, which a `<meta>` policy
cannot express. `scripts/lib/site-headers.mjs` is their single source. The
hosted build and the landing build each write a `_headers` file, which the
hosting (Cloudflare Pages) applies: no other site may show the pages in a
frame, browsers use HTTPS only, and device features the sites do not use
are off. The landing site also gets a full policy that allows its own
inline scripts by hash and Google Analytics, which still loads only after
consent. `npm run check:dist:hosted` checks the file and
`npm run security:live` what the hosting serves. The offline build has no
server and no such file.

### Runtime is offline by construction

The built `dist/` embeds the WebAssembly binaries and the texts in its script
(compressed, never fetched; only data is, never code, so the CSP needs no
`unsafe-eval` for it) and ships a CSP with `connect-src 'none'`. `npm run check:dist` fails the
build if a `.wasm` asset, a network fetch to a real `http:`/`https:`
origin, or a module `<script>` (which would break `file://`) sneaks in.
This is a security property, not just a convenience: there is no runtime
channel to exfiltrate a user's file contents.

### What the app keeps in the browser

Besides preferences in `localStorage` (theme, font, language, size limit,
and similar), the one thing the app stores is the **recently opened files
list** behind File > Open Recent… (`src/app/recent-files.ts`, #598). It
lives in this origin's IndexedDB and holds, per file, only its name, when
it was last opened or saved, and the File System Access API handle — an
opaque, browser-managed reference, not a path. File contents are never
stored, nothing in it is ever sent anywhere, and the list is capped at 10
entries. A stored handle grants nothing by itself: reopening asks the
browser for read permission again in each session. A browser without that API
records the name and the time only, and its user picks the file again. The
dialog and Settings > Files take out one file or the whole list, each after
asking. In the hosted build with Google Drive, the same dialog also
lists the last 10 Drive files opened or saved (`src/app/recent-drive-files.ts`):
per file only its name, its Drive file id, and when it was opened, in
`localStorage`. The id grants nothing by itself: reopening needs the user's
Google sign-in and the app's per-file `drive.file` access. Clear List
empties this list too. The offline build has no Drive, so it never
writes it.

**File names stay out of the browsing history.** The title bar of the
installed app names the file in front, and a page's title can end up in the
browser's history, which an account may sync to other devices. Chromium
copies the title while the page loads, for five seconds after that, and at a
reload (`HistoryTabHelper` in its source, read 2026-12-28), so
`src/ui/shell/window-title.ts` names the file only ten seconds after the load
and takes the name out as the page leaves. Other browsers were not checked,
so there the title never names a file. A browser tab never does either.

**Opened from `file://`, storage is shared with other local files.**
Chromium-based browsers give every local HTML file one storage origin
(verified 2026-09-26: a page in another folder read both `localStorage`
and this IndexedDB database). So when the app runs from `file://`
(`storageSharedWithOtherLocalFiles()` in `src/app/storage.ts`), the
recently opened files list and the SQL query history / saved queries are
kept in memory only, and copies an earlier release stored are deleted at
startup. Plain preferences (theme, zoom, size limit…) stay in
`localStorage` there: they reveal nothing about the user's data and every
read is validated and clamped. The hosted build has its own origin and is
unaffected.
