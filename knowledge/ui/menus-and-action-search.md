---
type: ui-concept
title: Menus and the action search
description: How the eight menus are grouped and held to their limits, what each right-click menu puts first, and how the action search (Alt+/) finds a command by name in either language or by another word for it, shows its place and shortcut, explains a greyed one, and lists recent actions.
sources:
  - resource: ../../src/ui/menu-bar/menus.ts
  - resource: ../../src/ui/menu-bar/action-index.ts
  - resource: ../../src/ui/menu-bar/action-search.ts
  - resource: ../../src/ui/menu-bar/all-actions.ts
  - resource: ../../src/app/recent-actions.ts
  - resource: ../../src/ui/grid/context-menu-items.ts
  - resource: ../../src/ui/tab-bar.ts
  - resource: ../../src/ui/context-menu.ts
  - resource: ../../src/ui/menu-availability.ts
  - resource: ../../design-system/docs/decisions.md
status: stable
generated:
  by: claude-code/claude-opus-5-5
  at: 2026-12-21T15:00:00Z
---

# Menus and the action search

## The eight menus

The menu bar has eight menus, grouped by what a command acts on: File (the
whole file), Edit (the contents of the selection), View (only how things
look now), Insert (something new), Format, Data (sort, filter, rules,
pivot, SQL, compare), Sheet, and Help. Design system D-54 sets the limits
and `tests/ui/menu-bar/menus.test.ts` holds the menus to them: at most 12 items
in a menu (separators and headings not counted), and no submenu inside a
submenu. The same test holds them to the D-58 icon rule: a group between
separators has an icon on every item or on none, and none where an item has
a check mark. The menu model is in `src/ui/menu-bar/menus.ts`; placement on
screen is the shared popup helper (see
[system-overview.md](../architecture/system-overview.md)).

On a desktop the menu names and the action search sit at the right end of
the top row, after the logotype and the document tabs (see
[tabs-and-worksheet-strip.md](tabs-and-worksheet-strip.md)).

**A submenu with nothing usable in it.** When every command in a submenu
cannot run now (File > Export with no file open, for example), its parent
entry is greyed too, so the menu shows at a glance that nothing there can
be used. The parent is marked `aria-disabled` but never `disabled`: it
still takes the keyboard and opens, so the greyed entries inside, each
with its reason, can still be read. The menu bar, the phone's All Actions
list and the right-click menus all do this through `allUnavailable`
(`src/ui/menu-availability.ts`); `tests/ui/menu-availability.test.ts`
holds it.

A button that opens a popover, a menu or a panel closes it when it is pressed
again (`src/ui/press-again.ts`): the press that closes it by being outside must
not open it once more.

**What has nothing to act on is off.** A text sheet has no cells, so the
commands for rows, columns, gridlines, names, pivot tables, SQL and Recalculate
are off in a file that holds only text, and say why
(`src/app/commands/catalog/needs-cells.ts`, D-121). Sheet folders are off in an
XLSX file, which has no place for them.

## Right-click menus

Each right-click menu starts with what is done to the thing under the
pointer (`src/ui/grid/context-menu-items.ts`, `src/ui/tab-bar.ts`):

- **A cell** gets the clipboard first (Cut, Copy, Copy As, Paste, Paste
  Special, Select All), then inserting and moving cells, then Rows &
  Columns and Filter & Sort as submenus with the Sheet menu's labels.
- **A column header** gets whole-column work first, at the top level:
  Insert Columns Left and Right, Delete Columns, Auto-Fit Column Width,
  Hide and Show Columns, Groups as a submenu, then Sort, Filter and Filter & Sort from Headers, then Clean Up Values
  as a submenu with the value tools of Data > Clean Up Values (Trim
  Spaces to Split Column, not the file-wide ones), then Cut, Copy,
  Paste, Paste Special and Insert Copied Columns. Inserting and deleting
  columns and the value tools work on a CSV file as it is; Insert Copied
  Columns turns it into a spreadsheet first.
- **A row header** gets Insert Rows Above and Below, Delete Rows, Row
  Height, Hide and Show Rows and Groups, then Cut, Copy, Paste, Paste Special and Insert Copied Rows.
- **A file tab** gets Save and Save with Options (with their shortcuts)
  first, then moving the tab, then Close File. Right-clicking a tab makes
  it the active one, so Save saves the file the menu was opened on.
- **A text, JSON, YAML or Markdown sheet** gets the clipboard and Select All,
  then Find and Select All Matches, then what its kind offers (bold,
  italic, code and links in Markdown; Toggle Comment and Format Document
  elsewhere), then the line tools and Clean Up Values as submenus
  (`src/ui/shell/text-sheets.ts`, D-121). Only what can run now is listed
  after the clipboard. Shift+right-click, and a finger held down, leave the
  browser its own menu, which has its spelling suggestions.

Right-clicking a header outside the selection selects that column or row
first, as a cell does; inside the selection the selection stays. The
quick-format bar above the entries is the same on cells and headers.
`tests/ui/grid/context-menu.test.ts` holds the order.

On a touch screen (`(pointer: coarse)`: a phone or tablet, where a long
press opens these menus) a submenu opens in place of its menu rather than
beside it, led by a Back row with the menu's name (`ContextMenu.inPlace`,
design system D-56), since a submenu beside a menu cannot be reached by a
finger on a phone. Only a tap opens it there, not the mouse events a tap
sends first, so the submenu is never under the finger for that tap's
click. `tests/ui/context-menu.test.ts` holds this.

## The action search

A field after the menu names, always shown on a desktop (as an icon where the
document tabs need its room, see
[tabs-and-worksheet-strip.md](tabs-and-worksheet-strip.md)), finds a command by
name, for a person who knows what they want but not where it lives. It is
`src/ui/menu-bar/action-search.ts` (`ActionSearch`), owned by `MenuBar` and
kept outside the `menubar` role: the field is a `combobox` whose results are
a `listbox` in `document.body`, so the arrow keys move a highlight
(`aria-activedescendant`) while the keyboard stays in the field.

- **Opening it.** Alt+/ (Option+/ on a Mac, `app.findAction` in
  `src/app/shortcuts.ts`) puts the keyboard in it from anywhere, and so does
  Help > Search Actions…. Ctrl+K and Ctrl+Shift+P stay the browser's. Escape
  closes the list and gives the keyboard back to where it was; Enter runs the
  highlighted command and does the same.
- **What it holds.** `actionEntries` in `src/ui/menu-bar/action-index.ts`
  walks the same menu model the menu bar draws, once per command, and adds
  the commands that are only on a right-click menu (arranging and deleting
  a shape, moving a file tab) when the edition has them. Each entry carries
  its place as menu labels ("Format > Numbers"), its shortcut, its icon,
  and its check state.
- **How it matches.** Text is folded before comparing (`foldForSearch`):
  NFKC width folding, lower case, katakana to hiragana, and punctuation and
  the ellipsis to spaces. Every word typed must match one of the entry's
  fields: the label in the current language, the label in the other
  language, the aliases in either language (`actionSearch.alias.<command>`
  in the locale files, comma-separated: other words a person would type,
  such as "dark mode" for Settings or "ソート" for Sort), and the place. A word
  that matches nowhere is tried again without the particles を, の, に and へ
  after a letter, so "シートの追加" and "シート追加" find シートを追加. Each word scores its best
  field: the label in the current language before the other language's,
  then an alias, then the place; and within a field, a match at its start
  before one at the start of a word, before one inside a word. A label that
  starts with the whole query comes first. Of equally good matches, those
  that can run now come before greyed ones: "行を削除" is Delete Rows on a
  sheet with cells and Delete Lines in a text. The rest keep menu order. At
  most 20 results are shown.
- **How they are listed.** `groupByMenu` gathers the results under the menu
  each is in, as `group`s with a heading: the menu of the best match comes
  first, and the order of the matches is kept within each, so the first
  result is always the best one.
- **What a result shows.** The name with the letters that matched in bold,
  its place below that heading, and its shortcut. A command
  that cannot run now is greyed (`aria-disabled`) with the reason from
  `Commands.disabledReason` written out in full under the name, since a phone
  shows no tooltip and the reason usually says where to go instead. Enter
  and a click do nothing on it.
- **Recent actions.** While the field is empty the list shows the five
  actions run most recently from the search or the menus, newest first
  (`src/app/recent-actions.ts`, kept in local storage on this device only,
  like the other preferences). Opening the search itself is not counted.
- **Placement.** The list opens below the field, or above it when there is
  more room there, and is capped to that room so it never covers the field.
- **On a phone.** There is no menu bar (design system D-56). The bottom
  action bar's All Actions button opens a whole-screen list
  (`src/ui/menu-bar/all-actions.ts`) with the same search at its top, then
  the recent actions, then every menu under its own name; a submenu is a
  page of its own with Back. The search there uses the same index, order
  and 20-result limit, and a greyed result shows its reason the same way.
  The list ends above the action bar, and the same button closes it again.
  Help > Search Actions… and Alt+/ open that list with the keyboard in the
  search. Format and Insert on the action bar open the list at that menu.
  See [mobile-and-touch.md](mobile-and-touch.md).

Adding a menu command needs nothing more for the search to find it; an alias
is worth adding only when people would look for it under a word its label
does not contain, such as the one it had before it was renamed. Both locale
files must keep the same keys.
