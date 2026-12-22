---
type: ui-concept
title: Theming and the visual system
description: System/Light/Dark/Hybrid themes, live prefers-color-scheme tracking, the Markdown display themes and their editor, spreadsheet font choice, vertical text centering, the automatic alignment of numbers and dates, and conditional row-height wrapping.
sources:
  - resource: ../../README.md
  - resource: ../../src/app/theme.ts
  - resource: ../../CHANGELOG.md
  - resource: ../../src/styles/tailwind-token-bridge.css
  - resource: ../../design-system/v2/docs/migration.md
  - resource: ../../src/styles/grid.css
  - resource: ../../src/ui/command-icons.ts
  - resource: ../../src/core/auto-align.ts
  - resource: ../../src/core/markdown-theme.ts
  - resource: ../../src/app/markdown-theme.ts
  - resource: ../../src/styles/markdown-themes.css
  - resource: ../../src/ui/dialogs/markdown-theme-editor.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:14Z
---

# Theming and the visual system

## Theme choices: System, Light, Dark, and Hybrid

**Theme** in File > Settings… offers four choices — **System default**, **Light**,
**Dark**, and **Hybrid**:

- **System default** follows the OS/browser `prefers-color-scheme` setting
  and updates **live** when the system theme changes (a `matchMedia`
  listener re-applies it).
- **Light** and **Dark** are explicit, fixed choices.
- **Hybrid** also follows `prefers-color-scheme` for the surrounding UI
  chrome, exactly like System default, but forces the **spreadsheet/grid
  area to stay light** even when the rest of the UI resolves to dark
  (`src/app/theme.ts` sets the design system's `data-theme="hybrid"`: a
  dark shell around a light canvas). **Hybrid is the default for new users**
  (`DEFAULT_THEME` in `src/app/theme.ts`).

> `README.md`'s "Theme (light / dark)" section describes only System
> default / Light / Dark, says new users start on System default, and does
> not mention Hybrid at all. This contradicts `src/app/theme.ts` (a fourth
> `'hybrid'` choice, `DEFAULT_THEME = 'hybrid'`) and multiple CHANGELOG
> entries (`#363` introducing Hybrid, `#393` making it the new-user
> default). Hybrid is documented here from the code and CHANGELOG directly,
> per this domain's grounding rule; the README gap is flagged rather than
> silently resolved, for a maintainer to reconcile.

The choice is persisted in `localStorage` and never transmitted anywhere.
The selected spreadsheet font (below) applies unchanged in every theme, and
switching theme is pure display state — it never alters CSV bytes, RSF
data, formulas, calculations, or document semantics.

The resolved theme is applied by setting one `data-theme` attribute
(`"light"`, `"dark"`, or `"hybrid"` when a Hybrid choice resolves dark) plus
the matching `color-scheme` on the document root, before first paint, so
there is no flash of the wrong theme (`src/app/theme.ts` resolves the choice
and applies it; System and Hybrid both resolve via `prefers-color-scheme`,
and a Hybrid choice on a light system is simply light). The root also
carries `data-theme-choice` with the raw choice.

The **application icon** is theme-aware: the header logo and welcome-screen
icon use a light asset in the light theme and `icon-dark.svg` in the dark
one, switching live with a System-default (or Hybrid) theme when
`prefers-color-scheme` changes. Both variants are bundled locally, the icon
stays decorative (empty `alt`, `aria-hidden` — see
[accessibility.md](accessibility.md)), and switching only re-points the
same element, so its fixed dimensions never shift layout. The favicon
follows the OS/browser dark-mode preference too, via an embedded
`prefers-color-scheme` style, so no script has to run before the tab
paints it.

## The semantic token system

The theme is a **semantic CSS custom-property system** taken from the
Refrain Sheet Design System v2 (`design-system/v2/`, currently 3.0.0), whose generated
token CSS `src/styles/index.css` loads first: `foundations.css` holds the shell
colours (`--bg-*`, `--fg-*`, `--border-*`, `--accent-*`, status colours,
`--inverse-*`, `--overlay`, `--shadow-*`) for light and dark, and
`app-tokens.css` adds the **canvas** colours (`--canvas-*`, `--state-*`,
`--ref-*`) and the hybrid theme. The app defines no colour values of its own.
The grid is canvas and uses only canvas tokens; the shell (bars, menus,
dialogs, panels) and the Markdown/JSON/YAML/text source editors use only
shell tokens, so in Hybrid the editors go dark with the OS and only the grid
stays light — mixing the two sets is what would make text unreadable in
Hybrid. `npm run check:contrast` checks
the text/background pairs the app composes, in all three themes and in
both looks (below). Every
surface (app background, menus, dialogs, buttons, grid background,
alternating rows, grid lines, headers, cell/muted text, active cell and
selected range, formula-reference highlights, dirty/edited indicators,
errors/warnings/success, loading/progress UI, tooltips, context menus, and
scrollbars via `color-scheme`) reads its colors from those tokens — no
scattered hard-coded colors remain. Selection, formula errors, dirty state,
and warnings are never signaled by color alone (see
[accessibility.md](accessibility.md) for the specific non-color cues each
one pairs with).

For how `src/styles/` is physically split by section, loaded via
`src/styles/index.css`'s ordered `@import` list, and bridged to Tailwind utility
classes for non-grid surfaces, see
[../architecture/module-boundaries.md](../architecture/module-boundaries.md)'s
styling-architecture paragraph — that mechanical detail is not repeated
here.

## The look, "paper", and its palettes

The app opens in the "paper" look: `src/app/appearance.ts` sets
`data-look="paper"` on the document root, beside the theme (design system
D-63, D-69). **File > Settings… > General > Use the previous look** takes it
off again (`refrain-csv-html.previousLook`), until a later version removes
the previous look. The 0.11.0 key `paperLook` is not read: it said "off" for
everyone who had saved Settings once, whether they had tried the look or not.
All of this is display state in `localStorage`: it never touches a document.

- **Colours and shadows are tokens.** Components name what a surface is for
  (`--bg-shell`, `--bg-shell-hover`, `--bg-item-hover`, `--bg-fill`,
  `--border-bar`, `--border-shell`, `--border-float`, `--edge`,
  `--shadow-raise`, `--shadow-float`, `--shadow-modal`,
  `--shadow-frozen-below`, `--shadow-frozen-after`). `paperLook` in
  `design-system/v2/tools/source/app.mjs` lists what the look changes from
  the previous one's values. A new component uses these names, so it fits
  every look, palette and theme.
- **Shapes that differ** are in `src/styles/paper-look.css` (the window, the
  home screen, the sheet) and `paper-look-panels.css` (menus, dialogs,
  panels, help), loaded after every component's file and nested under
  `[data-look='paper']`. When this look is the only one, their rules move
  into the components' files.
- **What it does.** The bars are one paper-coloured surface with two rules
  across the window (above and below the sheet); menus and dialogs are set
  off by a three-layer shadow instead of an outline; the frozen rows and
  columns cast a shadow; a selected range has an outline
  (`src/ui/grid/range-outline.ts`); the accent colour is left to the
  selection, the primary button and the brand.
- **Three ways to show a state**, in every component. What is in front (a
  tab, a closed folder that holds the sheet in front, a level in Settings) is
  a white card: `--bg-raised` with `--shadow-raise`. What is chosen or would
  be taken (a category, a line of a list, a chip) is a neutral fill:
  `--bg-fill` or `--bg-item-hover`. A button that is pressed in is a tint
  without a line: `--accent-subtle`. No thick line at the start of a row.
- **Parts that fold** share one chevron: right when closed, down when open.
  Side panels that share a side have it too; the closed ones take the bars'
  surface and muted text.
- **Palettes** (D-71). General > Colors offers Calm (no attribute) and Leaf,
  Sky, Violet and Azalea (`data-palette`, `refrain-csv-html.palette`), with
  the current look only. A palette changes the bars, the floating surfaces,
  the headers, the selection and the primary button; colours that carry a
  meaning (an edited cell, an error, a diff, syntax) and the cells' own
  background stay. Each vivid palette is one hue put into the same lightness
  steps (`palettes` and `vivid` in `app.mjs`), so all keep the same contrast;
  `npm run check:contrast` checks each of them in each theme.
- **Checking it.** `npm run ui:catalog -- --look light,sky,previous` captures
  looks side by side; `--help` lists the names.

## Motion

Motion only shows where something came from (design system D-64), in both
looks. Colours change over `--duration-fast` (120ms). A menu or a small
window opened with the pointer grows from where it was pressed, and a dialog
fades in, over `--duration-open` (140ms); `playOpening` in
`src/ui/opening-motion.ts` sets `data-opening` and `src/styles/motion.css`
holds the keyframes. Nothing moves when the keyboard opened it, in a
submenu, or on the way from one open menu to the next, and closing is
immediate. A surface can be pressed while it appears
(`scripts/ui-check/opening.mjs` checks that). With `prefers-reduced-motion`
it fades and does not change size. In the grid nothing moves but the colour of
the cells a CSV save rewrote, which fades over 600ms.

## Spacing, radius, and size tokens

Layout sizes follow the same rule as colors: the design system's custom
properties, used everywhere outside the grid instead of scattered literals
(#594).

- **Spacing** — the design system's 4px scale with half-steps:
  `--space-0-5` (2px), `--space-1` (4), `--space-1-5` (6), `--space-2` (8),
  `--space-3` (12), `--space-4` (16), `--space-6` (24), in rem so they
  follow the browser's font size. Every non-grid `padding`, `margin`, and
  `gap` uses this scale; 1px hairline offsets are the only literals left.
  Tailwind classes read it too, e.g. `gap-(--space-2)`.
- **Corner radius** goes by what the part is (design system D-62), not by its
  size: `--radius-sm` (4px) an item in a menu or a list, `--radius-md` (6px)
  a button or a field, `--radius-lg` (8px) a menu, a list or a card,
  `--radius-xl` (12px) a dialog, a toast or a small window that holds fields.
- **Bars and controls** have one set of sizes with a mouse and one for touch
  (`pointer: coarse`), design system D-37 and D-70; there is no density to
  choose. The menu bar, document tab row, formula bar, and worksheet strip
  share one outer height, `--bar-h` (32px, touch 40px, border included — the
  app is `box-sizing: border-box` throughout); the status bar uses
  `--statusbar-h` (24px, touch 36px); inline controls `--control-h` (28px,
  touch 36px), with menu items and document tabs derived from it (control +
  4px and control − 2px); fields and buttons in dialogs and panels
  `--field-h` (32px, touch 40px); the top and bottom padding of dialogs
  `--inset` (12px).
  The formula bar's field (`.formula-field`) draws the frame around a text
  area exactly one line tall (two on the phone's input bar), never vertical
  padding inside the text area: that padding lies inside its scrolling box,
  where it showed the top of a wrapped value's next line.
  On a wide window the document tabs
  share the menu bar's row (see
  [tabs-and-worksheet-strip.md](tabs-and-worksheet-strip.md)). Their left content edges line up at
  `--space-2` (8px).

The grid's own cell geometry (`src/styles/grid.css`) is
deliberately outside this scale: `src/ui/grid/index.ts` measures cell padding and keeps
row height in sync with `--grid-row-height`. Tap-target floors in the
mobile layout use the size tokens (`--bar-h`, `--control-h`,
`--field-h`) rather than the spacing scale, since they are target sizes
rather than spacing; a coarse pointer already raises those tokens to touch
sizes.

## Stacking order

Inside the grid canvas, rows and cells create no stacking context of their
own, so every layer competes directly; `virtualized-grid.css` documents the
order next to `.vgrid-canvas`. Bottom to top: data cells and the sticky
first column; the selection handles (fill and move); the copy-source
outline; the inline cell editor; the row numbers; the sticky first row; the
column-header row. Anything scrolled under the row numbers, the sticky row,
or the column headers is therefore covered by them — a selection handle
never shows on top of a header.

Across the app, bottom to top, using the design system's layer tokens: the
formula-reference note (`--z-raised`, 10); docked side panels, floating
dialogs, and the filter popover (`--z-panel`, 100); the formula
autocomplete (`--z-popover`, 120); menu-bar drop-downs and context menus
(`--z-menu` 150, `--z-submenu` 160), so a menu opened next to a docked panel
is never drawn under it; the drag-and-drop overlay (`--z-modal`, 200); the
loading overlay (`--z-overlay`, 250); toasts (`--z-toast`, 300), shown at
the bottom centre of the sheet, and in the browser's top layer while a
dialog is open (`src/ui/toasts.ts`, design system D-66).

## Menu icons

Menu items put a decorative icon in the same left-hand column a checkable
item uses for its checkmark. `ICON_BY_COMMAND` (`src/ui/command-icons.ts`)
maps each command to its icon and is shared by the menu bar and every
context menu (grid, document tabs, worksheet strip), so a command shows the
same icon everywhere; submenu parents carry their own icon.

## Markdown display themes

A Markdown sheet's formatted view and its preview are documents to read, so
they take a **display theme** of their own (View > Markdown), apart from the
app's Light/Dark/Hybrid theme. A theme is data, not a stylesheet:
`MarkdownThemeSettings` (`src/core/markdown-theme.ts`) holds the body and
heading typefaces (Gothic, UD Gothic, Mincho, Monospace: system fonts only,
since the app is offline), the text size, line height, letter spacing, the
gap between blocks, the line length in `ic` (0 fills the view), the heading
scale and mark (plain, a rule under, a bar beside), how tables (boxed
cells, lines between rows, banded rows), emphasis (italic, or Japanese
emphasis dots) and links (underlined, or underlined on hover) look, whether
it follows the app's look or is always light or dark, and nine colours for
each look. `src/ui/markdown-theme-style.ts` writes it onto the two views
(`.md-doc`) as `--md-*` custom properties and `data-md-*` attributes, and
`src/styles/markdown-themes.css` draws everything from those. Colours are
`light-dark()` pairs, and a theme that is always light or dark sets
`data-theme` on the view, so it holds inside the Hybrid look too.

**The five built-in themes** are separate looks, not one look in five
colours: **Standard** (the app's colours, 44ic lines, 1.75 line height),
**Compact** (full width, small headings with a bar, boxed tables, tighter
gaps: the most on screen), **Documentation** (ink only with blue links,
large headings with a rule, 56ic lines), **Book** (Mincho body with Gothic
headings, warm paper, emphasis dots, 38ic lines, 1.9 line height) and
**High Contrast** (BIZ UD Gothic, 120% text, ruled headings, black on
white or white on black). Their colours all come from the design system's
palette, and `tests/core/markdown-theme.test.ts` holds them to 7:1 for
body text, 4.5:1 for other text on the page and on code, and 3:1 for
marks. Every built-in theme underlines links, because the link blues stand
out from the body text by less than 3:1 (WCAG 1.4.1). Themes chosen before
this lineup (`reading`, `paper`, `dark`) are read as Standard, Book and
Standard.

**Japanese text** is set with strict line breaking, `text-autospace`
between Japanese and Latin text, headings broken between phrases
(`word-break: auto-phrase`) and balanced, and paragraphs without a lone
last word (`text-wrap-style: pretty`). Only the `text-wrap-style` longhand
is set, so the view's no-wrap setting (Alt+Z) still works. At phone width
the text is one size step smaller, never under 16px, and headings take
three quarters of their scale. The line heights sit in rules of their own,
since no rule that sets a typeface may set a line height
(`tests/ui/grid-typography.test.ts`).

**The editor** (View > Markdown > Edit Display Themes…,
`src/ui/dialogs/markdown-theme-editor.ts`) is a side panel (D-46): each
change shows in the sheet at once. A built-in theme never changes: the
first change to one makes a copy ("Standard copy") among the user's own
themes, which can be renamed, duplicated and deleted. The colours are
edited for the light and the dark look in turn, and the panel names each
pair that falls short of its contrast (`lowContrastPairs`). The user's
themes (up to 50) and the chosen one are kept in this browser's storage
(`src/app/markdown-theme.ts`); stored data is read back through the same
validation as a file, so a damaged entry falls back rather than breaking
the view.

**Theme files.** The editor's Export Theme… saves the chosen theme as JSON
(`*.mdtheme.json`, `"type": "refrain-sheet.markdown-theme"`, `"version": 1`),
and its Import Themes… reads one or more such files, adding each as the
user's own theme and showing the last. A file is untrusted data: it is read
with `readThemeSettings`, which keeps only known choices, clamps every
number into its range, accepts only `#rgb`/`#rrggbb` colours and strips
control characters from the name, and a file over 64 KB or one that is not
a theme file is refused with a message. Only these checked values reach the
view's custom properties; the name is shown as text.

## Spreadsheet font

Two CSS variables define the type roles: `--font-ui` for the menu bar,
menus, dialogs, and general application chrome, and `--font-sheet` for the
grid, headers, cell values, the formula bar, the inline editor, and
selection overlays — the **spreadsheet font**.

**View > Spreadsheet Font** chooses one family for the whole spreadsheet UI
by updating the single `--font-sheet` variable; the current choice is
shown with a checkmark. The list is in two groups (design system D-77), and
every list of fonts in the app has the same ones (`src/ui/font-choices.ts`):

- **Monospace**: BIZ UD Gothic (the default), MS Gothic, and the device's
  own fixed-pitch font.
- **Proportional**: BIZ UDP Gothic, MS PGothic, MS UI Gothic, Meiryo UI,
  Yu Gothic UI, Hiragino Sans, Noto Sans JP, and the device's own font.

Only the fonts the device has are offered: `src/ui/device-fonts.ts` compares
the width of a sample drawn in the font with the same sample in the generic
fallbacks. A file that names a font the device lacks keeps it, and the list
then shows that one too, marked as shown in another font. The menu writes
each name in its own font.

Windows 11 Chrome/Edge is the primary target, so the defaults are the
Windows-bundled BIZ UD pair: **BIZ UDGothic** (fixed-pitch — full-width
kana/kanji, half-width Latin and digits) for the grid and **BIZ UDPGothic**
(proportional) for `--font-ui`. Both chains are the design system's
(`--font-data` and `--font-ui` in `foundations.css`, shared with the landing
site); the default spreadsheet font `--sheet-font-biz-ud` points at
`--font-data`. Both chains end in `sans-serif` and include
Hiragino (macOS/iOS) and Noto CJK (Android/Linux) so other platforms need
no extra fonts. The grid chain keeps fixed-pitch Windows families first
(MS Gothic), then families whose kana/kanji stay full-width but whose Latin
is proportional (Meiryo, Yu Gothic, Hiragino, Noto CJK); the UI-condensed
families (Meiryo UI, Yu Gothic UI, MS UI Gothic), whose kana are narrowed,
appear only in the UI chain. Row numbers set
`font-variant-numeric: tabular-nums` (equal-width digits only — it does not
make a font fixed-pitch); data cells do not, because auto-fit measures them
with canvas `measureText`, which cannot apply it. MS Gothic and MS UI Gothic
keep a `monospace` fallback; the #396 proportional families fall back to
`sans-serif`.

The font is a layered setting like zoom and wrap: worksheet > file > this
browser (`resolveSheetFont` in `src/app/state/view-layers.ts`), and a cell can
have its own font on top (Format > Font…).
Changing the sheet font is pure display state — it never alters CSV bytes
and never triggers a CSV → RSF conversion. No font is fetched from a CDN or
bundled; when a preferred family is not installed, the declared local
fallback chain (finally `sans-serif`, or `monospace` for MS Gothic / MS UI
Gothic) is used, matching the
offline-only guarantee in
[../operations/index.md](../operations/index.md).

## Vertical text centering

Cell text is **vertically centered** by one explicit typography model, not
by browser baseline behavior: every grid row is exactly
`--grid-row-height` (24px at 100% zoom, kept in sync with the
virtualization constant; the default column is 104px), cells use
border-box sizing with their single shared 1px grid line (right and bottom
border only) inside that box, pad 6px left/right and 3px top/bottom (both
scaled with the sheet zoom), and the single-line `line-height` equals the
remaining content height — so the line box itself centers the glyphs. The
inline cell editor offsets its 2px border against the same padding so
typed and IME-composed text starts exactly where the cell text is drawn.
`npm run ui:check` measures all of this in headless Chromium at every zoom
level (`scripts/ui-check/grid.mjs`). Because this depends on the line box rather
than any font's baseline or half-leading metrics, it holds identically for
every offered spreadsheet font and fallback stack, and for Japanese,
Latin, numeric, formula-result, error, and mixed-script values.

Row/column headers, the pinned first row, and formula-result cells share
the same model; the inline cell editor is a native input (vertically
centered by the browser) laid over the same box; selection outlines, fill
handles, and formula-reference highlights attach to the unchanged cell
box. Wrapped rows (below) opt into a multi-line box that is **top-aligned**
(flex, `flex-start`): a row can be capped shorter than its text (see the
12-line cap below), and the first line must stay visible, so the overflow is
clipped at the bottom. Every cell in such a row starts at the top; a cell's
explicit vertical alignment still wins. This adjustment is pure CSS — no CSV/RSF content,
formulas, stored values, or row structure change because of it. See
[../architecture/invariants.md](../architecture/invariants.md)'s "One zoom
sizing model" bullet for how this interacts with per-tab spreadsheet zoom.

## Automatic alignment: numbers and dates on the right

A cell with no alignment of its own places its text by its value
(`autoAlign` in `src/core/auto-align.ts`), as the design system's grid
conventions say: a **number or a date on the right**, so the digits of a
column line up; **TRUE/FALSE and error values in the middle**; any other text
on the left. It applies to spreadsheets and CSV files alike and is display
only: no CSV byte or RSF key changes, and an alignment the person chooses
(Format > Text Alignment, or the toolbar) always wins.

- **A number** is what the rest of the app counts as one (`literalToValue`:
  the status bar's sum, sorting, filters and formulas), so a value on the
  right is one the app will add up. `1,234`, `12%` and `$5` are text to the
  app and stay on the left. A formula cell goes by its result's type, so
  `=TEXT(3,"0")` is text and `=2*3` is a number.
- **A date** is text written as `2026-12-08`, `2026/12/08` or `2026年12月8日`
  (a real calendar day), optionally followed by a time such as `10:30`,
  `T10:30:15Z` or `T10:30+09:00`. A date a formula returns is already a
  number (`src/core/formula/date.ts`).
- **The same rule everywhere the cell is drawn:** the grid
  (`paintCellStyle` for a spreadsheet, the CSV branch of `paintCell`),
  printing (`print-view.ts`) and Copy Image (`screenshot-layout.ts`).
- **Pressed state.** Align Left, Center and Right show as pressed (in the
  menu and on the toolbar) only for an alignment the cells have of their
  own. Pressing it again takes the cells back to the automatic alignment,
  so Align Left is a real choice that keeps a number on the left.

## Conditional row-height wrapping

**View > Wrap Long Cell Text** wraps long content, but grows **only the
rows that actually need more than one visual line** — a row whose cells
all fit their current column widths keeps the normal single-line height.
Whether a row wraps is decided from the **rendered display value**,
measured under the active sheet font and the live column width (a formula
cell is measured from its _calculated result_, never its source), honoring
explicit newlines (`\n`), normal word-break opportunities, and long
unbroken text that must break to avoid overflow.

The same rule grows the row of a cell **while it is being typed in**: the
row follows the lines the editor's text takes, up to the same cap, and the
cell's text is then top-aligned as described above. Its details, and the
setting that turns it off, are in [editing-and-ime.md](editing-and-ime.md).

**The cap.** A row never grows past `MAX_WRAP_LINES` (`src/ui/grid/geometry.ts`):
12 visual lines, which is 224 px at 100% zoom and 448 px at 200%, the largest
zoom the grid offers. The wrap and the live
growth share this one cap; a row the person sized (Format > Row Height…)
keeps the height they set and never grows by itself.

Wrapping also turns **on automatically** the moment a cell edit commits a
value containing a line break — from Alt+Enter in the inline editor or
formula bar (see [editing-and-ime.md](editing-and-ime.md)), a pasted
multiline value, or a formula whose _result_ contains a newline. The change
is announced politely (never a blocking dialog) and travels in the **same
undoable step** as the edit that caused it — this bundling is recorded as
an invariant in
[../architecture/invariants.md](../architecture/invariants.md) ("Presenta-
tional state rides with its edit"). For RSF documents it is persisted per
worksheet in the container's display metadata; in plain CSV it is local
view state only and never changes the file's bytes.

Only affected row heights are recomputed after a cell edit, formula
recalculation, column-width change or auto-fit, sheet-font change, locale
change, wrap toggle, row/column insertion or deletion, and large
paste/fill/conversion operations.

**Time-sliced measurement for virtualized rows.** For virtualized
documents the visible rows are measured immediately, and off-screen rows
are filled in **incrementally in cooperative time slices** (with a
percentage progress label if the pass is long-running), so the grid never
blocks on a synchronous full-document loop — the same slicing discipline
documented generally in
[../architecture/system-overview.md](../architecture/system-overview.md)'s
"Long-running operations" section. A **row-height index** (a sparse
prefix-sum of the rows that grew) keeps scroll offsets, the virtualization
window, keyboard navigation, and the pinned sticky row correct as heights
vary; the pinned first row itself stays single-line so the pinned area
keeps a stable height.

Turning wrapping off restores every row to the single-line height. Row
heights are **derived view state** recomputed from content, column widths,
and font — never persisted into CSV bytes or the RSF container — and a
value containing explicit newlines is preserved unchanged when wrapping is
off (it simply displays clipped to the first line, with the full value
visible in the formula bar).
