---
type: ui-concept
title: Tabs and worksheet strip
description: The interaction model of the two independent tab strips — drag reorder with a drop indicator, keyboard equivalents, roving tabindex, dirty indicators, and the close-tab flow.
sources:
  - resource: ../../src/ui/shell/tab-row-fit.ts
  - resource: ../../src/app/app-window.ts
  - resource: ../../src/ui/shell/window-title.ts
  - resource: ../../src/app/recent-files.ts
  - resource: ../../tests/ui/shell/tab-row-fit.test.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:14Z
---

# Tabs and worksheet strip

Refrain Sheet has **two independent tab strips**: the document tab strip
above the grid (open _files_) and the worksheet strip below the grid (the
_worksheets inside the active workbook_). This file covers how each strip
is operated; for which data each strip owns and which application-state
surface backs it, see
[../architecture/system-overview.md](../architecture/system-overview.md)'s
"Workbooks and worksheets" section and its `TabBar` vs `SheetBar` table —
that data-ownership distinction is not repeated here.

**Where the document tab strip sits.** On a desktop-width window it shares
the menu bar's row whenever at least 240px is left there (#596): the tabs
come first, right after the logotype, and the menu names and the action
search sit at the row's right end, where they also sit when the tabs have
a row of their own, so the menus never move when the tabs come or go.
Where less is left, the search field gives up its words first and is an icon
(`.search-as-icon` on `#app`, design system D-99): a press or Alt+/ opens it to
its full width over the menu names. The logotype and the menu names never get
smaller. Where that is not enough either — a narrow window, a tablet held upright, or a window narrowed by
a left/right-docked side panel — the tabs take their own row below the
menu bar. A tablet held sideways is wide enough to share the row.
`updateShellLayout` (`src/ui/shell/tab-row-fit.ts`) decides this from `#app`'s
content width and the natural widths of the menu bar's parts (the
logotype, or a wider column of sheet tabs on the left under it, before the
tabs; the menu names and the action search after them), and sets
`.tabs-in-menu-row` on `#app`; a `ResizeObserver` re-runs it on window
resizes, language switches and changes to that column of sheet tabs, and
docking a side panel re-runs it synchronously. Phones always give the tabs
their own row at the top. The worksheet tabs share a row with the status bar
(see [view-formatting-and-panels.md](view-formatting-and-panels.md)).

**More tabs than fit.** Both strips scroll sideways and show no scroll bar:
one would make the row taller and resize the sheet as soon as the tabs
overflowed. An ordinary mouse wheel over the strip moves it
(`src/ui/strip-wheel.ts`), as do a trackpad and a swipe, and a tab that
comes to the front is scrolled into view with a part of the next one. Each
end fades while there are more tabs beyond it (`src/styles/tab-overflow.css`,
a scroll-driven animation; a browser without them always fades the end).
Worksheet tabs in a column beside the grid keep the scroll bar of a list.

**In the installed app.** The window's own title bar shows the icon and the
name of the app, so the logotype is left out there (`display-mode:
standalone`) and the tabs start at the left edge; full screen has no title
bar and shows the logotype. After the name the title says which file is in
front, where Save writes it, and whether it is protected or has unsaved
changes, in the order a file tab's hint has them, with an em space between
the parts and no mark (`installWindowTitle`,
`src/ui/shell/window-title.ts`). With no file open it is the name alone. A
browser tab keeps the page's title, which the hosted build words for search
results.

- The title starts with the app's name because Chromium (159) shows only the
  name for a title that does not. The `application-title` meta tag, made for
  this, did not change the title as the app opened, so the title itself is set.
- The file is left out for the first ten seconds, on a phone, and in browsers
  other than Chrome and Edge, so that its name stays out of the browsing
  history: see
  [the security threat model](../operations/security-threat-model.md).

## Document tabs (above the grid)

- Multiple files open as tabs; a newly opened file always becomes active.
  They open one after the other, in the order they were asked for: a large file
  takes a while, and a small one chosen meanwhile comes after it
  (`FileOpening.openFiles`). What is being typed when a file opens is kept (see
  [editing-and-ime.md](editing-and-ime.md)).
- **File > Open Recent…** (also **Show All…** on the home screen, which
  lists the five newest recent files itself) lists the
  last 10 files opened or saved through the File System Access API, newest
  first, and opens the one picked after the browser grants read permission
  again; a file that has been moved or deleted is dropped from the list.
  Browsers without that API (Safari, Firefox) cannot reopen a file by themselves:
  there the list keeps the name and the time, and picking a file opens the
  file chooser for it (`isPickedAgain`). Each row says when the file was last
  opened or saved, and its trash button takes the file out of the list after asking. In the hosted build with Google Drive, the
  dialog also lists the Drive files last opened or saved, under their own
  heading (**On This Device** / **Google Drive**; no headings when only one
  kind is listed), and opens one again with no Picker; the command is then
  enabled in every browser. A Drive file that is gone is dropped. See
  [../operations/security-threat-model.md](../operations/security-threat-model.md)
  for what the list stores.
- Unsaved tabs show a `●` dirty indicator. A file that was only downloaded
  shows a `○` instead, "Save not confirmed": a page cannot tell whether the
  browser saved the file (`Tab.isUnconfirmed`, set in
  `src/app/commands/save-result.ts`; design system D-103). An edit turns it
  into a `●`, and saving to a file takes it away. A tab that has a file, on
  this device or on Google Drive, keeps its `●` when it is downloaded, as that
  file does not have the changes.
- A [comparison of two files](comparing-two-files.md) has a tab after the files.
  It is reached and closed as they are, but cannot be moved, saved or renamed.
- Close a tab with its × button, **File > Close File** or a key: Ctrl+W in
  the installed app's own window, Alt+W there and in a browser tab. In a tab
  the browser closes the tab with Ctrl+W before the page sees the key, and no
  page can change that. With no file open, Ctrl+W closes the app's window; a
  key held down closes one file only, and nothing happens while a dialog is
  up (`closeFileFromKey`, `src/ui/shell/input.ts`). Ctrl+Tab is left to the
  browser (switching tabs is done by clicking them in the tab bar).
- **Reorder** by dragging a tab (an accent bar shows the drop position),
  or from a tab's right-click context menu (Move File Tab Left / Right / to
  Start / to End). No shortcut is assigned by design: the
  remaining Ctrl/Alt+arrow-style combinations conflict with browser/OS tab
  and history shortcuts, and the commands stay fully keyboard-reachable
  through that menu. Moving a tab changes only its position — document,
  dirty state, selection, undo history, and file association all travel
  with it, the active tab stays active, and moves are announced to
  assistive technologies. Tab order lasts only for the session; it is not
  persisted.
- Closing a modified tab asks **Save / Discard / Cancel**. Save writes to
  where the file came from, Google Drive included; if that fails, the tab
  stays open. When leaving the page with modified tabs, browsers do not allow
  custom dialogs, so the browser's own standard leave-page confirmation
  appears instead.
- Closing a tab with a `○` asks nothing, as every save in Safari, in Firefox
  and on an iPhone is a download, and a question at each would soon go unread.
  The file stays in memory instead, and a notice offers to **Reopen** it, in
  its old place and with its undo history (`src/app/commands/close-file.ts`,
  `src/app/state/closed-tab.ts`). **Reopen Closed File** in a file tab's
  right-click menu and in the action search does the same later. Only the last
  one is kept, until the page is closed or reloaded. A file over 32 MiB, a
  workbook of over 500,000 cells and a file with a password are not kept, so
  closing one of them asks first.
- Closing the **last** tab returns the app to its home screen: under the
  logotype, the version, which opens the release notes (design system D-95), a
  Getting Started button, which opens the guide (D-91; the minimal edition, which
  has no guide, names itself there instead), and **Settings**. Then the recent
  files, when there are any (D-67; the screen waits up to 300ms for them instead
  of moving down). Then two groups side by side (D-112): **Open**, with large
  buttons that say what they are for in a tooltip (Open File…, Check File…
  (`file.openAndCheck`, which opens a file with its
  [check](checking-before-sending.md)), Compare Two Files…, and Open from Google
  Drive… in the hosted build), and **New**, with every kind of File > New; both end
  at one height. What is read into something else is in File > Import. Under both, a sample of each of
  those kinds, and the drop hint (`src/ui/welcome-screen.ts`).
- **Settings > Files > List recent files** (on at first) turns the list off. While
  it is off, nothing is listed, File > Open Recent… is not available, and the files
  opened are not recorded; the list so far is kept. The list itself is under the
  setting, with the same trash button on each row and Clear List
  (`src/ui/dialogs/recent-list.ts`). Both ask first, because neither can be undone (`src/app/prefs/recent-files.ts`).
- **Closing a file closes its side panels** (D-118). A panel belongs to the file in
  front when it opens. One that shows whichever file is in front (Comments, Find,
  Check File, Column List) passes to the file in front when its own is closed
  behind it. Help and the panels that set up the bars belong to the app and stay
  (`src/ui/dialogs/panel-files.ts`).

## Worksheet strip (below the grid)

The worksheet strip is available from the **Sheet** menu, the strip's own
context menu (right-click a worksheet tab), and the keyboard:

| Action              | How                                                                                |
| ------------------- | ---------------------------------------------------------------------------------- |
| Switch worksheet    | Click a tab, `←` / `→`, `Home` / `End`, or `Ctrl+Alt+PageDown` / `Ctrl+Alt+PageUp` |
| Add worksheet       | The `+` button, or Sheet > New Sheet; from a file, File > Import (below)           |
| Rename worksheet    | Double-click a tab or `F2` (typed on the tab), or Sheet > Rename Sheet…            |
| Duplicate worksheet | Sheet > Duplicate Sheet…                                                           |
| Delete worksheet    | Sheet > Delete Sheet                                                               |
| Reorder worksheet   | Drag a tab, `Alt`+`←` / `→`, `Alt`+`Home` / `End`, or the menu                     |

Drag-and-drop reordering is a **convenience only** — every reorder has a
keyboard and menu equivalent (`Alt`+arrows / `Alt`+`Home`/`End`), and the
strip announces the result to assistive technologies. Worksheet tabs use a
**roving tabindex**, so the whole strip is a single tab stop: Tab moves
focus into and out of the strip once, and arrow keys move among the tabs
inside it (see [accessibility.md](accessibility.md) for the general roving-
tabindex/keyboard-operability expectation).

**Worksheet names** are trimmed, at most 100 characters, unique within the
workbook (case-insensitively), and may not contain `:` `\` `/` `?` `*` `[`
`]` or control characters — the characters that would clash with
formula-reference syntax (`Sheet1!A1`). The rename dialog validates as you
type, reports the problem inline in the active language, and is IME-safe
(pressing Enter to commit a Japanese candidate never submits the dialog —
see [editing-and-ime.md](editing-and-ime.md) for the general IME-safety
architecture this reuses).

**Renaming on the tab.** A double-click on a tab or a folder header, or
`F2` on it, puts a text field in place of its name (`SheetBar.editName`).
Enter keeps the name as one undoable step, Escape puts the old one back; a
name that cannot be used keeps the field open, marked invalid, with the
reason as its tooltip and announced, and leaving the field then gives up.
A click redraws the strip (it activates a worksheet or opens a folder), so
the browser's own `dblclick` never reaches the new tab: the strip treats a
second click on the same tab or folder within 500 ms as the double-click,
and a folder double-clicked is left open or closed as it was.

**Sheets from files, and back.** File > Import > Add Sheet from a File… (also in the
menu of the `+` button and the Add Sheet dialog) adds each chosen CSV, TSV, JSON
Lines, JSON, YAML, Markdown or text file as a new sheet after the active one, named
after the file, one undo step each. It is read with the same encoding detection as
opening it and never linked to the workbook. The sheet keeps how its file was written
(`Worksheet.file`: format, encoding, BOM, line ending, delimiter, extension), and
File > Export > Save This Sheet as a File… writes it that way again; a sheet of cells
that came from no file is written as CSV. An `.rsf` or `.xlsx` file is a workbook, so
it is refused with a notice. The sheets also come when the user goes to another
tab while a large file is read; only closing the workbook ends it.

**Tab colors.** Sheet > Sheet Tab Color… (also in the tab's context menu)
gives the active worksheet's tab a color, drawn as a bar along the tab's
edge so the name keeps the theme's own colors. The dialog is the shared
color picker (`src/ui/color-picker.ts`); **No Color** removes it. A tab color is document data like a
cell color: the same in every theme, saved in the RSF file as the
worksheet's `tabColor`, kept by Duplicate, and one undoable change. Like
renaming, it is allowed on a locked worksheet.

**Tabs on the left.** View > Bars & Panels > Sheet Tabs on the Left (a browser setting,
`getSheetTabsVertical` in `src/app/settings.ts`, not document data) sets
`.sheet-tabs-vertical` on `#app`, which stands the strip as a column
beside `#app-content` (`src/styles/sheet-bar.css`), 180px wide until the
edge on its right is dragged (or moved with the arrow keys; a double-click
goes back to 180px). The width is a browser setting too, kept between 120
and 480px (`getSheetTabsWidth`), applied as `--sheet-tabs-width`. The tabs are the row's
look turned a quarter: attached to the grid on their right edge, with the
tab color and the active marker on the far edge. Up/Down mirror Left/Right
(Alt reorders), drops use the pointer's height, and the strip reports
`aria-orientation`. The strip reads its orientation from the layout rather
than the setting, because a window at or below 43.75em (phones) keeps the
row. A top/bottom-docked side panel insets the column through
`--dock-inset-top`/`--dock-inset-bottom` on `#app`, and the column adds
nothing to a bottom dock's offset (`reserveAppEdge` in
`src/ui/dialogs/side-panel.ts` and `footRowHeight` in
`src/ui/dialogs/dock-chrome.ts`).

**Sheet folders.** Worksheets can be grouped in folders, nested to any
depth; a worksheet is in at most one folder. Sheet > Sheet Folders > New Folder…
(or the icon-only folder button next to `+`) creates an empty folder at the
top level, and worksheets are dragged into it; Move to New Folder… puts the
active worksheet into a new folder where it is (so inside its current
folder), and Move to Folder… moves it to any folder or out
of all of them. A folder's header in the strip opens and closes it (a
closed folder hides all its worksheets, the active one too: its header is
then marked active, and the arrow keys on it move to the tabs beside it;
open/closed is not saved),
takes a dropped worksheet, and has its own context menu: Rename, Move
(never into itself), Remove Folder, Keep Sheets (its contents move up a
level), and Delete Folder and Its Sheets (confirmed; formulas pointing at
those sheets become #REF!, as for deleting a sheet; refused when it would
leave the file no sheet). A new worksheet joins the active worksheet's
folder, a duplicate stays in its source's, and dropping a tab next to
another puts it in that one's folder. Every change is one undoable step:
`SheetFoldersState` (`src/app/state/sheet-folders.ts`) records the whole
organization (folders, worksheet order, each worksheet's folder) before
and after, as the `organize` sheets operation. The tree is derived from
the worksheet order (`src/core/workbook/sheet/folders.ts`); the file keeps
the folders as `folders` and each worksheet's `folder`
([json-document.md](../formats/rsf/json-document.md)). Beside the grid the
folders are indented; in the row, each folder's group is outlined.

Plain CSV documents are single-sheet by definition: their worksheet strip
is hidden, so no empty band sits under the grid (#456), and worksheet commands are
disabled — converting to RSF is what unlocks multiple worksheets.

## Close-tab and delete-worksheet confirmation flows

- **Closing a document tab** with unsaved changes: **Save / Discard /
  Cancel**. One that was only downloaded closes without a question and can be
  opened again; it asks **Close / Cancel** when it cannot be kept (above).
- **Deleting a worksheet** that holds content, a filter, or non-default
  display settings asks for confirmation first, and the confirmation
  states how many formulas elsewhere in the workbook will become `#REF!`.
  Adding, renaming, duplicating, deleting, and reordering a worksheet are
  each one atomic operation that Undo reverses completely — including a
  deleted worksheet's data and the formula rewrites the change implied
  (see [../architecture/invariants.md](../architecture/invariants.md)'s
  "Atomic history" bullet).
- Duplicating a very large worksheet runs in cooperative time slices behind
  a percentage progress indicator; the copy is built to the side and
  inserted only once complete, so cancelling (or switching documents)
  leaves the workbook exactly as it was.
