# UI

How a person actually interacts with Refrain Sheet: the grid, the keyboard,
dialogs and dockable panels, mobile/touch, accessibility, and theming. This
domain covers **interaction and presentation** behavior — what a user sees,
clicks, types, and drags, and the guarantees that make that safe (IME
composition, keyboard operability, non-color state cues). It is a sibling of
[`domains/`](../domains/index.md), which covers data and calculation
semantics (formulas, workbook lifecycle, CSV preservation); this domain does
not re-derive that material, and links to it and to
[`architecture/`](../architecture/index.md) (layering, command dispatch,
module boundaries) wherever a concept here builds on it instead of restating
it.

- [Editing and IME](editing-and-ime.md) — inline cell editing, the formula
  bar as a second edit surface, multi-line editing, and the user-facing flow
  behind the IME-safe hidden "sink" textarea.
- [Selection and navigation](selection-and-navigation.md) — selecting cells,
  rows, columns, and ranges; the four selection-role visuals; Select All;
  Go to Cell; the cell-reference box.
- [Copy, paste, fill, and Flash Fill](copy-paste-fill-and-flash-fill.md) —
  clipboard formats, pattern-repeat paste tiling, Insert Copied
  Cells/Rows/Columns, the fill handle and AutoFill of series, moving a
  selected range, and Flash Fill's safe-transformation/preview/refusal model.
- [Menus and the action search](menus-and-action-search.md) — the eight
  menus and their limits, and the Alt+/ search that finds a command by name
  in either language, shows its place, explains a greyed one, and lists
  recent actions.
- [Merged cells](merged-cells.md) — several cells shown as one: what
  selecting, writing, copying, moving, sorting, printing and saving do with
  them, and what is refused so that no value is hidden without a word.
- [Hidden rows, columns and sheets](hidden-rows-columns-and-sheets.md) — the
  marks that say something is hidden, how it differs from what a filter hides,
  groups of rows and columns that fold away, and what print, sorting and files
  do with it.
- [Links in cells and on objects](links-in-cells.md) — what a link may lead to, which ones are
  opened and which are only shown, the bar beside the cell, and what editing,
  copying, moving and files do with them.
- [Tables](tables.md) — the look a table gives its cells, part by part and under
  their own formatting, how one is made, changed and removed, what changes to the
  sheet do with it, and how files keep it.
- [Find, Replace, Go to Cell, and Go to Line](find-replace-and-goto.md) — the
  Find/Replace bar, match case, bounded regex mode, RSF's workbook-wide search
  scope, and Ctrl+G in a text worksheet.
- [Comparing two files](comparing-two-files.md) — two files dropped together,
  the comparison's own tab, how rows are matched, what counts as a change, and
  the ways to show it on a computer and on a phone.
- [Checking a file before it is sent, and the column list](checking-before-sending.md) —
  the two panels that look through a whole file without changing it: what is
  worth a look before it goes to somebody else, and what each column holds.
- [Column resize and auto-fit](column-resize-and-autofit.md) — manual
  drag-resize, single- and multi-column auto-fit, what auto-fit actually
  measures, and the virtualized sampling strategy for huge sheets.
- [View, formatting, and dockable panels](view-formatting-and-panels.md) —
  Filter, Sort, Clean Up Values, Data Validation, Conditional Formatting, and Cell Formatting
  as a functional group (what's saved vs. session-only), plus the shared
  dockable-panel chrome (dock/resize/maximize) those and other panels share.
- [Print and PDF](print-and-pdf.md) — File > Print…: what prints, the page
  settings, and how the browser's print makes the PDF.
- [Tabs and worksheet strip](tabs-and-worksheet-strip.md) — the interaction
  model of the two independent tab strips: drag reorder, keyboard
  equivalents, roving tabindex, dirty indicators, and the close-tab flow.
- [Mobile and touch](mobile-and-touch.md) — touch drag gestures, on-screen-
  keyboard suppression, and phone-width layout adaptations.
- [Accessibility](accessibility.md) — keyboard-only operability, ARIA
  labeling, focus management, and never signaling state by color alone.
- [Theming and the visual system](theming-and-visual-system.md) — System/
  Light/Dark/Hybrid themes, live `prefers-color-scheme` tracking, the
  Markdown display themes and their editor, the spreadsheet font choice,
  vertical text centering, and conditional row-height wrapping.
- [Task measurements](task-measurements.md) — the twelve representative
  tasks and the three of handing over a CSV file that `npm run ui:tasks`
  performs, how it counts steps and the menus and panels opened, the
  keystroke-level time estimate, and the values before the UI overhaul.
- [UI writing and wording rules](ui-writing-and-wording.md) — how in-app
  text is written: action-first labels, calm polite Japanese, full impact
  statements for save/convert/discard/encoding changes, where each kind of
  text goes (always shown, folded, or Help), how explanatory text is
  formatted (emphasis, literals, key caps, menu locations, callouts),
  recommended terms, how release notes and product pages are written, and
  the review checklist for any string change (canonical text in Japanese).

Before choosing or changing a keyboard shortcut, the
[spreadsheet shortcut comparison](../references/spreadsheet-shortcut-comparison.md)
lists what Excel for the web, Google Sheets, and LibreOffice Calc document and where they
disagree or collide with the browser. It is background, not a spec; the
shipped keys and their browser-safety rules are in `src/app/shortcuts.ts`
and [accessibility.md](accessibility.md).

Any change to how the UI looks or is laid out also falls under the
[IP risk policy](../decisions/ip-risk-policy.md): familiar operation is
welcome, but screens, icons, wording, and layout stay original, never a
reproduction of a specific Excel screen.
