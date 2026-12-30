---
type: decision-concept
title: Why the text worksheets' editor is CodeMirror 6
description: Why Markdown, JSON, YAML and text worksheets are edited in CodeMirror 6 instead of a textarea the app draws under, what was measured before the change, what it costs, and the rules that keep it inside the offline and dependency policies.
sources:
  - resource: ../../src/ui/source/code-editor.ts
  - resource: ../../src/ui/source/line-reader.ts
  - resource: ../../src/ui/source/data-marks.ts
  - resource: ../../src/ui/source/surface.ts
  - resource: ../../src/styles/code-editor.css
  - resource: ../../scripts/ui-check/code-editor.mjs
  - resource: ../../knowledge/operations/security-supply-chain.md
  - resource: ../../package.json
status: stable
generated:
  by: claude-code/claude-opus-5-6
  at: 2026-12-30T04:15:00Z
---

# Why the text worksheets' editor is CodeMirror 6

## The decision

On 2026-12-30 the maintainer chose to edit JSON, YAML and text worksheets
(code, settings and log files among them) with
[CodeMirror 6](https://codemirror.net/) on every device, after trying a
prototype. Before, the editor was a transparent textarea over a layer that drew
the same text with colours and line numbers. The text of a Markdown worksheet,
a plain textarea until then, followed, so that what is added to the editor
works in every kind of text. The page talks to it through `SourceSurface`
(`src/ui/source/surface.ts`).

日本語の要約：2026-12-30 に、JSON・YAML・テキストのシートの編集欄を、すべての端末で CodeMirror 6 に替えることを決めました。textarea のままでは、長いファイルで入力が追いつかず、複数カーソルや折りたたみも作れません。試作で、日本語入力、保存した内容、速さ、画面の動き、オフラインでの動作を確かめてから替えました。続けて、Markdownのテキストの編集欄も同じエディタにしました。

## Why not the textarea

- **Length.** A textarea lays out its whole text at each typed character.
  Drawing less under it does not help, because the slow part is the browser's.
- **What it can never do.** Several cursors, column selection, folding and
  marks between the characters need an editor that owns its caret and its
  lines. They are planned (the first text features after this one).

On one log file, in headless Chromium, before and after (typing is the median
of the time until the browser has drawn the character):

| Text (characters) | Typing a character |  Opening the file |
| ----------------- | -----------------: | ----------------: |
| 200 K             |      33 ms → 19 ms |   576 ms → 125 ms |
| 1 M               |      88 ms → 17 ms | 2,187 ms → 103 ms |
| 20 M              |   2,936 ms → 21 ms | 8,396 ms → 511 ms |

On a JSON file, with its preview open and the caret in the middle:

| Text (characters) | Typing a character |  Opening the file |
| ----------------- | -----------------: | ----------------: |
| 1 M               |     303 ms → 18 ms | 6,296 ms → 205 ms |
| 4 M               |   4,841 ms → 23 ms | 2,810 ms → 472 ms |

(The old editor drew no colours for the longer one, so it opened sooner.)

## Why CodeMirror 6

It is made of small packages, works on phones, draws only the lines near the
view, and leaves the browser's own editing (IME composition, the on-screen
keyboard) in place. The prototype had to pass five things first:
Japanese input (26 conversions of 26 right on Windows with Chrome, typed by a
person), the same saved bytes as before for nine kinds of file, the speed
above, the same behavior as the old editor in the app, and its own look under
the offline Content-Security-Policy.

## What it costs, and the rules that follow

- **Twelve packages**, the first with dependencies of their own: see
  [security-supply-chain.md](../operations/security-supply-chain.md). All are
  MIT, by one author. The app names three of them (`state`, `view`,
  `commands`); anything more needs the same review as a new dependency.
- **About 290 KB of script**, and the budget in `scripts/check/dist.mjs`
  raised to 4.2 MB for it.
- **It lives in a shadow root.** CodeMirror writes its own styles, and the
  offline policy allows a style the page did not come with only as a
  constructed style sheet, which CodeMirror uses in a shadow root. So the page's
  stylesheet does not reach the text: its look is in
  `src/styles/code-editor.css`, and code that looks for the focused text field
  asks `codeEditorAt`. When coloured text is typed over, Chrome itself puts the
  old colour on the new character, and logs that the policy refused that style.
  It changes nothing: the editor draws the line again without it.
- **The app's own parts stay.** Colours and brackets come from
  `src/core/source/data-syntax.ts` and `src/core/source/code-syntax.ts`,
  indentation from `src/core/text-editing.ts`, and Find from the app's find bar,
  so every kind of text sheet behaves the same. CodeMirror's language, search
  and autocompletion packages are not used.
- **Its keys are chosen, not taken whole**: only those for moving, selecting
  and deleting. A key the app uses stays the app's.

## What would change this

A device where text cannot be entered reliably, or the project ending. The
app's side is one class behind `SourceSurface`, so a worksheet can go back
to a textarea, or on to another editor, without a change to its views.
