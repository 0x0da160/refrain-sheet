---
type: ui-concept
title: Accessibility
description: Keyboard-only operability, ARIA labeling, focus management, never signaling state by color alone, and forced-colors/high-contrast support.
sources:
  - resource: ../../src/app/shortcuts.ts
  - resource: ../../src/ui/grid/index.ts
  - resource: ../../src/ui/dom.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:14Z
---

# Accessibility

Accessibility is not confined to a single "Accessibility" section — it runs
through nearly every feature documented elsewhere in this domain. This file
collects the cross-cutting rules; feature files cross-link here rather than
restating them.

## Keyboard-only operability

Core operations work with the keyboard alone: menus, grid navigation and
editing, find/replace, and dialogs. Concretely:

- Every command reachable from a menu is also reachable by keyboard
  shortcut, context menu, or direct grid interaction — shortcuts are
  optional accelerators, never the only path to a command
  (`src/app/shortcuts.ts`).
- The worksheet strip uses **roving tabindex**, so a whole strip is a single tab stop and arrow keys move
  within it (see [tabs-and-worksheet-strip.md](tabs-and-worksheet-strip.md)).
- The top-left corner "Select all cells" control is focusable and
  activates on **Enter/Space**, not just pointer click/tap (see
  [selection-and-navigation.md](selection-and-navigation.md)).
- **Ctrl+A / Cmd+A** is owned only while the grid itself has focus — the
  browser's own Select All is never intercepted anywhere else on the page.
  This is the general shape of the app's shortcut-ownership rule: commands
  are handled via `KeyboardEvent.key` and modifier state (never the
  deprecated `keyCode`), only when the application owns the context, never
  during IME composition or ordinary text entry, and `preventDefault()` is
  called only for a recognized application command on a cancelable event.
  Keys a page cannot or must not take (new window/tab, close tab, reload,
  history navigation with Alt+Arrow, address bar, print, **zoom**, dev
  tools, browser tab switching with Ctrl+Tab / Ctrl+PageUp/PageDown /
  Ctrl+1–9) are never intercepted; zoom in particular stays the browser's
  because low-vision users depend on it. The one exception is Ctrl+W in the
  installed app's own window, which has no browser tabs: it closes the file
  in front, and the window itself once no file is open
  ([tabs-and-worksheet-strip.md](tabs-and-worksheet-strip.md)).
- **Spreadsheet keys win over the browser's.** The conventional
  spreadsheet keys a page can take are always the app's, wherever focus is:
  **Ctrl+F** Find, **Ctrl+H** Replace (Cmd+Shift+H on macOS), **F3 /
  Shift+F3** Find Next / Previous, **Ctrl+G** Go to Cell (Go to Line on a
  worksheet of text), and **Ctrl+E** Flash Fill (Cmd on macOS). The virtualized grid does not render rows
  outside the viewport, so the browser's find could not search the sheet
  anyway. The browser's own page find stays reachable from the browser's
  menu, and every one of these commands is also on the app's menus.
- Tab / Shift+Tab move between cells inside the grid, but at the row's
  first or last field they fall through to the browser, so focus can
  always leave the grid by keyboard.
- **Shift+F11** inserts a worksheet, **Ctrl+/** opens the shortcut list
  (in a text whose kind has comments, it is Edit > Lines > Toggle Comment),
  and **Ctrl+\\** clears formatting (Ctrl+¥ on Japanese keyboards).
- Menus show each shortcut the way the current platform types it (Cmd on
  macOS, Ctrl elsewhere; `displayShortcut` in `src/app/shortcuts.ts`).
- Grid-editing accelerators (Undo/Redo/Fill Down) are suppressed while a
  text field or the cell editor has focus, so ordinary text editing keeps
  its own behavior; Save and Open still work from anywhere.
- **A selected shape, picture or chart** has keys of its own while the
  keyboard is on it (`src/ui/grid/objects/layer.ts`): Tab / Shift+Tab pick
  the next or previous object, the arrow keys move it (Shift for farther),
  F2 types its text, Enter opens its settings with the keyboard in their
  first field, Delete removes it, and Esc goes back to the cells. Escape in
  the settings hands the keyboard back to the object. Keyboard Shortcuts
  lists these under "Shapes, images and charts".
- **A text worksheet that has just appeared** (a new Markdown, JSON, YAML
  or text document, or one switched to) takes the keyboard when nothing
  else holds it, as a new grid's selected cell does, so a command run from
  Search Actions is followed by typing straight into the text
  (`claimKeyboardForNewSource` in `src/ui/shell/surfaces.ts`). On a touch
  screen the Markdown editor is left alone, so the on-screen keyboard does
  not appear by itself.
- **Sort** starts its first key on the active cell's column, so sorting a
  column is: a cell in it, Sort…, Descending, Apply. **Filter**'s value
  list is disabled while "Show all values" is ticked; unticking it puts the
  value checkboxes and Select All / Deselect All in the Tab order.
- The first twelve tasks of [task-measurements.md](task-measurements.md) were
  all done with the keyboard alone on 2026-12-08 (Search Actions for
  commands, Tab within panels), with the tasks' own checks.
- Formula and Function Help and Keyboard Shortcuts are searchable,
  keyboard-accessible panels; each search field takes the keyboard when the
  panel opens.
  Insert Copied … commands are fully keyboard-accessible through the menu
  and context menu even though they have no dedicated shortcut.

## Target size (WCAG 2.5.8)

Every pointer target is at least **24 × 24 CSS pixels**, or has the spacing
the criterion allows instead (a 24 px circle centred on it overlaps no other
target), on desktop and on a phone. Small icon buttons get their size from
a `min-width` / `min-height` of `24px` with the icon centred, not from a
larger icon: the file tab's ×, a message's ×, the status bar's zoom − / +
and full screen buttons, and Customize Status Bar… in its details. Where the
extra height would make a bar taller, a negative block margin lets it reach
into the bar's padding (the status bar stays 25 px). A text field inside a
styled frame (Search Actions, All Actions on a phone) stretches to the
frame's height, so the whole frame is its target; the search fields of
Keyboard Shortcuts and Formula Help are a control's height
(`--control-h`). Inline links in running text are exempt, as the criterion
says.

The check is a scripted sweep of every scene in the screen catalog at both
sizes, measuring each visible interactive element's box, merging a
checkbox's or radio button's box with its `<label>`'s, and applying the
spacing exception; a
target covered by an open panel or popover is a false positive of the
sweep, not a finding.

### Touch target size (design system D-37)

On a coarse pointer (a phone or a tablet) the size tokens rise to touch
sizes: `--control-h` is 36 px and `--field-h` 40 px. Every tap target is at least
the 28 px floor. The design system's parts are sized with those tokens, so
they grow by themselves: an icon button takes `--control-h` each way, or
`--control-h-sm` (32 px) inside a row, a tab, a title or a message; a
button, a field and a search box in a dialog or a panel take `--field-h`; an
item of a menu or a list and a checkbox or radio row take `--control-h` or
more. A screen's own file adds what is not a part: the JSON and YAML tree's
rows (`data-tree.css`), and the color palette's swatches, a dense grid, at
`--control-h` less 4 px, never under 28 px. The dense rows of the
phone layout (file and sheet tabs, status chips) take the same "less 4 px,
at least 28 px" in `mobile-layout.css`. The toolbar's icons reach past
their edges through a `::before` in the bar's padding.
A fine pointer keeps every desktop size.

The check is the same sweep at phone size with touch emulated, flagging any
box under 28 px (and reading the toolbar's `::before` as its hit area).

## ARIA labeling

- Dialogs use the native `<dialog>` element with **focus trapping**, and
  ARIA labels are provided throughout.
- The **busy/loading indicator** uses `role="status"`, `aria-live="polite"`,
  and `aria-busy`, with a localized operation label (opening/parsing a
  file, converting CSV to RSF, saving/compressing `.rsf`, exporting to CSV,
  Replace All). Work that can be stopped has a Cancel button on it, and Escape
  does the same unless a dialog, a menu or the cell being typed in takes the
  key. The button stays the same one while the percentage changes, so the
  keyboard can stay on it. Selection statistics for a huge selection show the
  same `role="status"` "Calculating…" pattern while a background scan runs (see
  [../architecture/system-overview.md](../architecture/system-overview.md)'s
  "Long-running operations" section for the mechanism behind this).
- The **formula autocomplete listbox** carries ARIA labels, and the
  argument hint shown while typing a function's arguments is a polite
  `role="status"` region that speaks the signature and description when
  the argument changes
  ([editing-and-ime.md](editing-and-ime.md)); the ranges a
  formula references are exposed to assistive technologies as an
  accessible description of the formula field, not only as a visual
  highlight (see
  [copy-paste-fill-and-flash-fill.md](copy-paste-fill-and-flash-fill.md)).
- The top-left corner "Select all cells" control has a **localized
  accessible name** (English and Japanese) and exposes its pressed state
  via `aria-pressed`.
- The application icon is purely decorative: empty `alt` and
  `aria-hidden`, so it never double-announces the brand name alongside the
  visible/hidden app-name text (see
  [theming-and-visual-system.md](theming-and-visual-system.md)).
- Structural operations — tab reorder, worksheet reorder/add/rename/
  duplicate/delete, zoom changes ("Spreadsheet zoom: 125%") — are announced
  to assistive technologies as they happen, not only reflected visually.
- Flash Fill's preview is explicitly documented as **accessible**: plain-
  words description of the operation, affected range, cell count, and a
  bounded before/after sample.

## Focus management

- Dialogs return focus and trap it while open (native `<dialog>` focus
  trapping, above).
- On a touch device, opening a dialog, popover or docked panel puts the
  focus on the surface that opened, or its title, **not in a field**
  (`focusOnOpen`), so the on-screen keyboard does not cover it. A screen
  reader starts at the title, and Tab from an attached keyboard goes to the
  first control. See
  [mobile-and-touch.md](mobile-and-touch.md) for the mechanism.
- A side panel that closes while the keyboard is in it hands the keyboard
  back to where the work is (the shared side panel to what had it before;
  the object settings to the selected object), never to the page.
- The grid's hidden "sink" textarea keeps keyboard focus during
  navigation so that starting to type — including starting an IME
  composition — never requires a focus transition mid-keystroke; see
  [editing-and-ime.md](editing-and-ime.md).

## Never signaling state by color alone

Selection, formula errors, dirty state, and warnings are never signaled by
color alone — each pairs a non-color cue:

- **Selection roles** (active cell / anchor / range / header highlight)
  are distinguished by outline style (solid vs. dashed) and fill, not
  color alone (see
  [selection-and-navigation.md](selection-and-navigation.md)).
- **Formula-reference highlights** cycle through four **color + pattern**
  pairs (solid, dashed, dotted, double borders with different background
  patterns), so distinct references are distinguishable without relying on
  color alone.
- **Formula cells** are shown upright, never italic (italic hurts CJK
  legibility), with a small non-italic corner marker; **error cells** show
  the literal error code (e.g. `#DIV/0!`) in bold — state is clear without
  relying on color or italic.
- **Dirty/edited cells** are tinted yellow but also expose the original
  value via a plain-text hover tooltip, and a document's dirty tab carries
  a `●` indicator, not only a color change. One that was only downloaded
  carries a `○`, and both marks say what they mean to a screen reader.
- **An invalid drop target** while moving a selected range is marked by an
  outline and cursor change, not color alone (see
  [copy-paste-fill-and-flash-fill.md](copy-paste-fill-and-flash-fill.md)).
- **Conditional Formatting**'s color-based rules are themselves an
  intentional exception (their entire purpose is coloring cells by value),
  but they never replace an error/state signal elsewhere in the UI — they
  only affect the target cell's own background/text color.

## Forced-colors / high-contrast support

Because state is never signaled by color alone (above), the UI stays
legible in forced-colors / high-contrast modes: the non-color cues
(outline pattern, corner marker, bold error text, wavy underline) continue
to distinguish state even when the OS overrides the app's own color
tokens. See [theming-and-visual-system.md](theming-and-visual-system.md)
for how the semantic CSS custom-property token system this sits on top of
is structured.
