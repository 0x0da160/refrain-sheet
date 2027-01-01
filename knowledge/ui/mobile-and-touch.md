---
type: ui-concept
title: Mobile and touch
description: Touch drag gestures, on-screen-keyboard suppression rules, and phone-width layout adaptations.
sources:
  - resource: ../../tests/ui/grid/touch.test.ts
  - resource: ../../tests/ui/mobile-input-focus.test.ts
  - resource: ../../tests/ui/menu-bar/phone-actions.test.ts
  - resource: ../../src/app/i18n.ts
  - resource: ../../tests/ui/formula-bar.test.ts
  - resource: ../../src/ui/formula-bar.ts
  - resource: ../../tests/ui/status-bar/status-bar.test.ts
  - resource: ../../tests/ui/mobile-zoom.test.ts
  - resource: ../../tests/ui/dialogs/side-panel/mobile-dock.test.ts
  - resource: ../../tests/ui/dialogs/side-panel/dock-insets.test.ts
  - resource: ../../tests/ui/dialogs/side-panel/tablet-dock.test.ts
  - resource: ../../src/styles/mobile-layout.css
  - resource: ../../src/styles/action-bar.css
  - resource: ../../src/ui/menu-bar/action-bar.ts
  - resource: ../../src/ui/menu-bar/all-actions.ts
  - resource: ../../src/ui/dom.ts
  - resource: ../../src/ui/grid/index.ts
  - resource: ../../src/ui/grid/edit-session.ts
  - resource: ../../src/ui/grid/touch-gestures.ts
  - resource: ../../src/ui/grid/keyboard-viewport.ts
  - resource: ../../src/ui/popup.ts
  - resource: ../../tests/ui/popup.test.ts
  - resource: ../../tests/ui/grid/auto-scroll.test.ts
  - resource: ../../src/ui/viewport-debug.ts
  - resource: ../../tests/ui/focus-on-tap.test.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-12-21T15:30:00Z
---

# Mobile and touch

How the app behaves under a finger and on a phone's width: `src/ui/`,
`src/styles/mobile-layout.css`, and the mobile and touch test suites
(`tests/ui/grid/touch.test.ts`, `tests/ui/mobile-input-focus.test.ts`,
`tests/ui/menu-bar/phone-actions.test.ts`, `tests/ui/mobile-zoom.test.ts`,
`tests/ui/dialogs/side-panel/mobile-dock.test.ts`).

## Touch drag gestures on the grid

The grid listens to pointer events and distinguishes `pointerType`, so
mouse listeners and touch/pen listeners never both fire for the same
gesture (`tests/ui/grid/touch.test.ts`, "ignores pointer events whose
pointerType is 'mouse'"). Two different start rules apply, by design:

- **Handle-anchored drags start immediately on touch**, exactly like a
  mouse press — no hold required. This covers: the column-resize handle,
  the fill handle, the range-move handle and the selection grip. A
  touch-drag on any of the first three behaves like the mouse-drag
  documented elsewhere (see
  [column-resize-and-autofit.md](column-resize-and-autofit.md) and
  [copy-paste-fill-and-flash-fill.md](copy-paste-fill-and-flash-fill.md)).
- **The selection's corner is a grip on a touch screen** (a coarse
  primary pointer, `src/ui/grid/selection-grip.ts`; design system D-56). Where a
  mouse gets the square fill handle, a finger gets a round grip: dragging
  it moves that corner and keeps the opposite one, so a range grows or
  shrinks without the press-and-hold, and no cell changes. What is drawn stays
  in the room at the cell's edge, clear of a number's last digit; the area that
  answers a finger is larger. Picking a range
  is needed far more often than filling, so filling moved one long press
  away: the cell menu's Fill submenu ends with Fill by Dragging, which puts
  the fill handle on the corner for one fill (`GridCore.fillArmed`). The
  grip comes back once that fill ends or the selection changes. A handle's
  finger-sized edge reaches over the cells beside it, so a touch drag's
  hit test looks past the handles to the cell under the finger.
- **Plain cell/header drags need a brief press-and-hold first** (400ms in
  the test suite) before they arm a range-selection drag. A quick tap
  before the hold completes never arms a drag — it is left entirely to the
  browser's own synthetic click/tap-to-select, so a plain tap keeps
  ordinary scrolling and tap-to-select working unchanged. Real movement
  during the hold window (past a small jitter tolerance) is read as the
  start of a scroll and cancels the pending drag rather than starting a
  selection.

Once a drag holds the finger (a completed hold, or a handle), two things
keep it going. The grid's `touchmove` listener (non-passive) cancels the
browser's scroll for that touch (`hasActiveDrag`), since the browser would
otherwise start panning at the first move and cancel the pointer
(`pointercancel`), ending the drag; a touch still waiting on its hold is
left alone, so it can scroll. And because the drag captures the pointer to
the grid, a move's target is the grid itself wherever the finger is, so
the cell, row or column under it is found by hit-testing the point
(`hitTarget`, `src/ui/grid/pointer-input.ts`). Without either, a touch drag
never left the cell it started on; Chromium's touch emulation showed it,
and real iPhone and iPad Safari have not been checked yet.

**Long-press also opens the context menu**, as the touch equivalent of a
right-click: a completed press-and-hold that lifts with no further movement
opens the context menu (on both cells and row/column headers); a quick tap,
a hold that turns into a drag, or a `pointercancel` all suppress it. The
completed hold tolerates small coordinate jitter from a genuinely held
finger without treating it as the start of a drag and cancelling the
pending menu. On a touch screen the menu's submenus open in place, with a
Back row (see [menus-and-action-search.md](menus-and-action-search.md)).
After a tap the browser may send mouse events (`mousedown`, `click`), and
a menu closes on an outside `mousedown`, so the grid cancels the `touchend`
of a held touch that opened the menu (`takeMenuTouchEnd`,
`src/ui/grid/pointer-input.ts`); Chromium's touch emulation sent them and
closed the menu at once without it.

**Objects (shapes, pictures, charts) take the same press held still.** A
touch or pen press on an object starts no drag until it travels
`LONG_PRESS_MOVE_TOLERANCE_PX`, so a trembling finger does not nudge it;
held `LONG_PRESS_MS` and lifted without moving, it opens the object's
menu, which a mouse opens with a right-click (Safari on iOS sends no
`contextmenu` event, so the menu would otherwise be out of reach there).
The rules are in `src/ui/grid/objects/press.ts`. The press itself is
canceled (`preventDefault` on `pointerdown`), so no mouse events follow
the lift to close that menu. The menu lists the object's settings first
("Chart Settings…"), and on a phone held upright, where they do not open
by themselves, the bar under the picked object has Settings too (see
[view-formatting-and-panels.md](view-formatting-and-panels.md)).

**Double-tap opens the inline cell editor**, mirroring `dblclick` on
desktop: a second quick tap landing on the _same_ cell within a 300ms
window (in the test suite) opens the editor; a tap on a different cell, a
tap arriving after the window, or a tap that follows a completed
press-and-hold (rather than two plain taps) does not.

## On-screen-keyboard suppression

A single tap-to-select must not pop the on-screen keyboard; only an action
that actually opens an editable field (double-tap, or explicitly focusing a
text field) should:

- **What opens takes the focus, not its field** (design system D-74). With a
  coarse pointer, `focusOnOpen` (`src/ui/dom.ts`) focuses the panel, dialog
  or popover itself (a dialog's title) instead of its first field or list, so
  neither the keyboard nor a list of choices opens until the person taps a
  field; with a mouse the field is focused as usual. `claimModalFocus` does
  the same for `showModal()`, which focuses the first control by itself.
  Enter on a dialog's title presses the primary button. What opens in order
  to type (a cell editor, the find strip opened from the keyboard) still
  focuses its field. Until 0.11.0 the field was focused with `readOnly` set
  for a moment; current WebKit reads the field's state too late for that
  (below), and a focused `<select>` was never covered by it.
- **On the grid**, a `readOnly` mark is applied to the grid's hidden
  keyboard-target "sink" textarea (see
  [editing-and-ime.md](editing-and-ime.md) for what the sink is normally
  for): a touch tap-to-select focuses the sink read-only, so no keyboard
  appears, and a subsequent double-tap that actually opens the cell editor
  focuses it normally (not read-only), so the keyboard appears exactly when
  editing starts. The read-only mark alone is not enough on the grid: current
  WebKit (`main` and `safari-7625-branch`) sends the focused field's state to
  Safari only at the next rendering update (`PendingFocusedElementUpdate` in
  `WebPage::elementDidFocus`; `safari-7620-branch` still sent it from inside
  the focus call), by which time the mark is gone, so a tap opened the
  keyboard; and Chrome on Android shows
  the keyboard after any tap while an editable field has focus. So a silent
  focus also marks the sink `inputmode="none"`, which asks for no on-screen
  keyboard while leaving the field editable (a physical keyboard and its IME
  still type), and the mark stays until `openEditor` lifts it for an explicit
  edit (double-tap, F2, the action bar's Type); type-to-edit keeps it. It is
  set only for touch use (a finger or pen press on the grid, or a coarse main
  pointer), and not while the keyboard is already up for the sink, so typing
  down a column with Enter, or tapping another cell mid-entry, keeps the
  keyboard up as before. The input bar's Apply and Discard
  (`Grid.dismissKeyboard`) mark the sink before taking focus from it, since
  WebKit takes a blur and refocus of the same field in one go as no change.
  That focus must go to a _different_ element: iOS Safari
  shows no keyboard for blurring and refocusing the same, already
  silently focused textarea (the on-device keyboard probe, #588), so the
  double-tap swaps in a fresh sink (`Grid.replaceSink`) and focuses it
  (#590). Two taps pair into a double-tap when both hit the same cell
  within `DOUBLE_TAP_MS` and `DOUBLE_TAP_SLOP_PX` (`src/ui/grid/touch-gestures.ts`; 30px; a finger's second
  tap often lands 10-15px away). A brand-new document's first render also claims keyboard
  focus before any touch event has reached that `Grid` instance; the
  pointer-type tracking defaults safely so that first claim is still
  treated as keyboard-safe rather than assumed to be a mouse user.
- **Text sheets** open without the focus on a touch screen, and a tap on a
  row of the JSON or YAML tree marks the place in the text
  (`CodeEditor.pointTo`) without focusing the editor: selecting text in a
  field can focus it in Safari.
- **The catalog checks it.** `npm run ui:catalog` reports `keyboard-up` for a
  touch capture whose focus is in a text field or a list, except in the
  states marked `typing`.
- **On-device keyboard diagnostics.** Emulation does not reproduce how
  iOS Safari moves the viewport when the keyboard opens, so
  `installViewportDebug` (`src/ui/viewport-debug.ts`) adds an opt-in panel
  when the URL hash is `#debug-viewport` (#582). It logs the visual
  viewport, page scroll, `#app`, grid, and editor geometry on each
  viewport/scroll/focus/keyboard event and every frame shortly after, and
  copies the log. Without the hash it installs nothing. It also logs how
  each tap ends (`pointerup` / `pointercancel` / `click`) and has a
  keyboard probe (#588): buttons that focus a test field from `pointerup`,
  `touchend`, `click`, or the grid's own silent-focus-then-refocus
  sequence, to learn which ones iOS answers with a keyboard.
- **No reveal scroll for the formula bar.** A text field focused natively
  by a tap, where the keyboard will cover it, makes iOS Safari scroll the
  whole page up (animated) before the app re-fits above the keyboard.
  A field focused from script with `preventScroll` gets the keyboard
  without that scroll (the grid's editor, per the on-device log).
  `focusOnTapWithoutRevealScroll` (`src/ui/dom.ts`) therefore takes over a
  quick tap on the unfocused formula bar on `touchend` (#592). Taps on the
  focused bar, scrolls, and long-presses stay native.
- **iOS Safari auto-zoom prevention.** Mobile Safari zooms the page in on
  a focused text control whose computed font size is under ~16px.
  `src/styles/mobile-layout.css` floors every dialog text
  input/select/textarea (including the SQL query editor and the
  data-validation list-values field), the Find and Replace panel's inputs, the formula
  bar, and the grid's cell editor/resting cells to 16px at the mobile
  breakpoint — the grid and formula bar use `max(16px, …)` against their
  own zoom-scaled font size so the floor only engages below roughly 130%
  spreadsheet zoom (see
  [theming-and-visual-system.md](theming-and-visual-system.md) for the
  zoom sizing model this floor sits on top of).
- **The app fits the visible area while the keyboard is open.** iOS
  Safari pushes the page up when the keyboard opens, which used to hide
  the menu bar and top rows, including a cell being edited near the top.
  `installKeyboardViewportFix` (`src/ui/popup.ts`) detects an open keyboard
  (`isKeyboardLikelyOpen`), sets `data-keyboard-open` on the root, and pins
  `#app` to the visual viewport's top and height. While the keyboard is
  open it no longer resets the page scroll, which fought WebKit on every
  keystroke (#574); it resets it once the keyboard closes (#402). Each
  open/close transition is announced through `onKeyboardOpenChange`, and a
  height change while open through `onKeyboardResize`. When a touch
  edit-entry gesture opens the editor, the grid remembers its scroll
  position (forgotten if the editor closes with no keyboard open). The
  editor must stay in place and visible while it takes focus: parking it
  transparent at the top of the screen to avoid Safari's reveal scroll
  (v0.8.11) stopped iOS from showing the keyboard at all, as the on-device
  `#debug-viewport` log showed, and was removed (#586). On open,
  `Grid.keyboardOpenChanged` scrolls the edited (or selected) cell to the vertical middle of the
  grid's shortened scroll area (`centeredScrollOffset`,
  `src/ui/grid/center-scroll.ts`); for a second after, each further shrink
  (the keyboard still sliding in) re-centers it (`keyboardResized`). On
  close the remembered position is restored. The same happens when the
  keyboard opens for the formula bar, which sits below the grid on phones
  and edits the selected cell: `src/ui/shell/` registers it with
  `Grid.addKeyboardEditField` (#584 — the on-device `#debug-viewport` log
  showed this path had been skipped). The inline
  editor stays open across a grid scroll as long as its cell is still
  rendered (it commits only once the cell leaves the window).

## Phone-width layout adaptations

`src/styles/mobile-layout.css` gates a `@media (max-width: 43.75em)` block (700px at the default font
size; the design system's `--bp-md`)
that changes layout without touching desktop-width behavior:

- **The formula bar moves below the grid**, directly above the worksheet
  strip, instead of above the grid — thumb reach while typing matters more
  on a narrow viewport than the desktop convention of a formula bar above
  the grid. The toolbar keeps the row above the grid, with Start Editing at its
  end while the file is protected.
- **The input bar above the keyboard** (design system D-56). While the
  grid's editor (or its focused sink, between cells) or the formula bar
  has the on-screen keyboard, the formula bar is the input bar right above
  the keyboard: the file tabs, toolbar, worksheet strip, status bar and
  action bar are hidden until the keyboard closes, so the grid gets their
  room; the protection banner and the find bar stay. The bar shows the
  cell's reference and the text being typed (mirrored from the cell's own
  editor), two lines high, and **Discard** (×, 「破棄」) and **Apply** (✓,
  「確定」) at its end, shown only in this state because a phone keyboard has
  no Esc. Each is an icon over its name, as on the action bar: a touch
  screen shows no tooltip, and a bare × was read as close, clear the field,
  or undo. The title says what a press does. Apply keeps the text and stays
  on the cell; Discard drops only what was typed since the edit began and
  puts the cell's value back, so an edit applied earlier on the same cell
  stays (it reads the document's value, as Esc in the bar does); neither is
  Undo, which is the action bar's. Both close the keyboard and leave the
  grid focused without one (`Grid.finishEditing`, `Grid.dismissKeyboard`).
  On a protected file, Apply asks in the protection banner as Enter does
  and leaves the text and the keyboard up for the answer. A press on either keeps focus where it is
  (`mousedown` is prevented). The safe-area padding under `#app` is dropped
  in this state, since the keyboard covers the home indicator. Neither the
  layout nor the buttons have been checked on a real iPhone yet; the
  catalog's `phone-input-bar` state emulates the keyboard by fitting the app
  to the top of the window (`keyboardUp` in `scripts/ui-check/app-driver.mjs`).
- **No menu bar; an action bar at the bottom** (design system D-56). The
  desktop menu bar (logo, File/Edit/… and the action search) is hidden.
  Below the status bar sits the **action bar**
  (`src/ui/menu-bar/action-bar.ts`, `.action-bar`), five equal buttons with
  an icon over a short name, in thumb reach: **Check** (File > Check Before
  Sending…, design system D-111; Undo has its button in the toolbar at the top,
  and keeps this place in the minimal edition), **Type** (opens the
  editor on the selected cell, or focuses a text sheet's editor), **Format**
  and **Insert** (open All Actions at that menu), and **All Actions**. Check
  and Type are disabled when they cannot run, and Format and Insert when no
  file is open (the home screen), so there only All Actions can be pressed.
  A press does not take focus
  from the grid (`mousedown` is prevented), so the selection stays put.
- **All Actions** (`src/ui/menu-bar/all-actions.ts`) is a whole-screen
  native `<dialog>`: a header with Back (hidden on the first page), the page
  title and ×; the action search on the first page; then Recent and every
  menu as a section under its own name, in menu-bar order. A command row
  carries its icon or check mark, its name, and — when disabled — the
  whole reason why on a line of its own, rather than a tooltip a phone
  cannot show. A submenu row opens the submenu as a page that slides in
  from the right; Back (or the Escape / back gesture, through the dialog's
  `cancel` event) slides the page before in from the left. Typing in the
  search replaces the list with up to 20 matching actions, each with its
  place in the menus; Enter runs the first enabled match. Running a command
  closes the list first. The menu bar's action search shortcut opens this
  list with the search focused on a phone. This replaced the earlier
  hamburger toggle that wrapped the menu names onto a second row (#594):
  a list one tap away, in which every command and submenu is a full
  row, works the same in every menu and needs no horizontal scroll, which
  iOS Safari had turned into taps on the wrong menu.
- **Texts name the bar's buttons, not keys.** A phone has no Ctrl+Z or
  Ctrl+S, so a notification, dialog note or Help step that would tell the
  reader to press one names the button instead: the toolbar's Undo and Save
  buttons, All Actions. These are the catalog's
  `<key>.phone` variants, which `t()` reads at this width
  (`src/app/i18n.ts`; the rule is in `ui-writing-and-wording.md` §3.3).
- **Bottom rows.** The app shell becomes a one-column grid at this width:
  the sheet area, then the status bar, then the action bar. The worksheet
  strip keeps a row of its own above the status bar, which on a desktop shares
  one with it: a finger needs the width for the tabs. The status bar
  no longer shares its row with an app icon or a menu toggle. A
  bottom-docked side panel stops above the worksheet strip, the status bar,
  the action bar and the safe-area padding (`bottomChromeInset`,
  `src/ui/dialogs/side-panel.ts`).
- **A one-line status bar** (#594, design system D-55). The bar never
  wraps on any screen: what does not fit makes way to the **Details**
  icon's popover (see
  [view-formatting-and-panels.md](view-formatting-and-panels.md)). On a
  phone that is usually the file's format, a text sheet's counts
  and the note after a save; the selection's figure, protection and Details
  stay, and their chips are tall enough to tap. Zoom and Full Screen stay
  in the View menu (a phone zooms with two fingers).
- **A compact document tab row.** The close button's tap target
  (`--control-h` − 4px: 32px) sets a tab's
  height; the tab adds only a thin frame around it.
- **Dockable side panels** (Filter/Sort/Format/SQL Query/Comments/Find and Replace/preview —
  see [view-formatting-and-panels.md](view-formatting-and-panels.md))
  default to docking at the **bottom** instead of the desktop default of
  the right edge on a phone held upright
  (`(max-width: 43.75em) and (orientation: portrait)`) and on a tablet
  held upright (`isTouchPortrait`: `(max-width: 64em) and (orientation:
portrait) and (any-pointer: coarse)`, design system D-56) — there is
  little usable width for a left/right split there. A tablet turned
  sideways docks them at the right, as a desktop does, and a desktop window
  keeps the right dock however tall it is. Turning a phone or tablet with
  panels open moves them to the side the default now gives
  (`redockForOrientation` on the window's `resize`), but not while the
  on-screen keyboard is open, since a keyboard can make the visible area
  wider than tall without a turn. This is only the _default_: once a user
  explicitly picks a dock side from the panel's Panel position menu (hidden
  in portrait phone layout, where the sheet fills the screen), that
  explicit choice is remembered for the rest of the session regardless of
  viewport or turn, exactly as on desktop.
- **Panels step aside.** When a panel leads to a place in the sheet, it folds to
  its title bar at the bottom (design system D-115), so the place is in view. A
  press on the bar brings the panel back where it was.
- Tap targets at this width: tabs, worksheet-strip tabs, menu items,
  dialog buttons, and the action bar all carry explicit minimum
  height/width floors, so padding never decides a target's size. The
  action bar's buttons and All Actions' rows use the fixed touch size
  (`--target-touch`, 44px; the action bar adds 8px for its two-line
  buttons). The rest take theirs from the size tokens: menu items
  `--control-h` + 4px, dialog buttons and welcome actions `--field-h`, and
  items in a strip of many — document-tab close buttons, worksheet-strip
  tabs and the status bar's Details button — `--control-h` − 4px (never
  under 28px). On a coarse pointer that is 40px for bars and 36px for
  controls, below the 44px touch size on purpose so more rows fit.
- Toasts sit just above the bars at the bottom, so they cover none of the
  buttons there, and at the top while the on-screen keyboard is open
  (`Toasts.place` in `src/ui/toasts.ts` measures where the sheet ends).
- **Buttons at the end of a dialog, a panel or a small window** fill its
  width (design system D-89, `components/button.css`): two share a line in
  equal halves, or take a line each when a name does not fit in half; three or
  more are stacked, the one that commits at the top. A new footer uses
  `.dialog-buttons` or `.button-footer` and gets this by itself.
- **After a touch, no focus ring on a button** (design system D-93).
  `installTouchFocus` (`src/ui/touch-focus.ts`) marks the page with
  `data-touched` until the mouse or a key that moves the focus is used; text
  fields keep their ring.
- **A download is named by its bytes, not its type.** Safari on an iPhone or
  iPad adds the media type's own extension to a file name that ends in another
  one, so `.txt` sent as `text/csv` was saved as `.txt.csv`. `downloadType` in
  `src/app/file-access.ts` gives only `.csv`, `.tsv` and `.xlsx` their own type
  and everything else `application/octet-stream`.
- **Hover looks are for devices that hover.** A `:hover` rule stands in
  `@media (hover: hover)`, or its colour stays on what was tapped last.
- Narrow dialog rows (label + select, the Filter condition row, the Sort
  key row) wrap onto their own lines instead of forcing horizontal dialog
  scroll, and the standalone Markdown editor's fixed side-by-side
  source/preview split stacks vertically instead.

This is a shorter file than the others in this domain because it is scoped
to what code and tests actually assert; broader touch/mobile UX claims
(e.g. specific gesture affordances beyond the ones above) are not made here
without that grounding.
