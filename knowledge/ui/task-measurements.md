---
type: ui-concept
title: Task measurements
description: The twelve representative tasks the UI plan measures and the five of handing over a CSV file, how `npm run ui:tasks` counts their steps, the menus and panels opened on the way and the time spent with a side panel open, the keystroke-level model behind the time estimate, and the values before the overhaul, after Phase 2 and after Phase 3, the twelve at phone and tablet sizes in Phase 4, three of handing over before and after they were joined into one flow (2026-12), and all seventeen before and after the heading row and Check Before Sending (2027-01). Time-sensitive — measure again before relying on the numbers.
sources:
  - resource: ../../scripts/ui-check/tasks.mjs
  - resource: ../../scripts/ui-check/tasks-list.mjs
  - resource: ../../scripts/ui-check/tasks-model.mjs
  - resource: ../../scripts/ui-check/app-driver.mjs
  - resource: ../../tests/tooling/ui-tasks.test.ts
status: stable
stale_after: 2027-06-07T00:00:00Z
generated:
  by: claude-code
  at: 2026-12-08T04:40:00Z
---

# Task measurements

The UI plan judges each phase by whether everyday work got easier, not by
impressions. `npm run ui:tasks` performs twelve representative tasks, and five
of handing over a CSV file, in the built app and reports, for each one, how many
steps a person takes, how many menus and panels they open on the way, about how
long a practised person needs, and how fast the app answers each step. Its
companion, the screen catalog (`npm run ui:catalog`, see the `verify-ui` skill),
covers how the screens look; this page covers how the work goes.

## The tasks

Each task is done the way a person finds it today: through the menus, the
toolbar, the context menus and the panels, typing only data and the keys that
commit it (Enter, Tab, Escape). Shortcuts are left out on purpose. A
practised user who knows them is fast already; the plan measures for the
person who does not. Every task ends with a check that reads the result back
from the screen or from the saved file. A fast wrong path never counts.

| Task                     | What it does                                                                       | Check                                           |
| ------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------- |
| `open-edit-save`         | File > Open, pick a CSV, change one cell, start editing, save                      | the saved bytes equal the original but one      |
| `sort-descending`        | the button of a column's heading, sort descending                                  | the column reads largest first                  |
| `filter-by-value`        | the button of a column's heading, keep only one value, apply                       | only that value is left                         |
| `sum-row`                | type `=SUM(E2:E7)` under a column                                                  | the total                                       |
| `long-formula`           | type a 36-character `IF` formula, then select it again                             | the result and the formula bar                  |
| `color-and-borders`      | fill colour and all borders from the toolbar                                       | the fill                                        |
| `thousands-separator`    | Format > Numbers > Number                                                          | `1,440.00`                                      |
| `conditional-format`     | Format > Conditional formatting, "greater than 999", apply                         | exactly the cells of 1,000 or more coloured     |
| `chart-with-title`       | Insert > Chart, then type a title in the panel                                     | the chart shows the title                       |
| `markdown-heading-table` | File > New > Markdown, Markdown mode, type a heading and table                     | the visual page shows both                      |
| `print-one-page`         | File > Print, then Print                                                           | the preview says 1 page; print was asked        |
| `phone-edit-save`        | `open-edit-save` at 390×844 with touch, menus behind the button                    | as `open-edit-save`                             |
| `check-fix-save`         | open a CSV, check it against a check sheet, fix the value that breaks a rule, save | as `open-edit-save`                             |
| `review-hand-over`       | see the changes and that the file keeps the rules, save it with a change record    | the record was saved and has the check's result |
| `check-before-sending`   | Check Before Sending on the home screen, pick a CSV                                | the panel counts what is in the file            |
| `compare-hand-over`      | Compare Two Files on the home screen, pick both, make a change record              | the record was saved and names the second file  |
| `save-elsewhere`         | save under another name after the file could not be overwritten                    | the new file has the edited content             |

When the UI changes, the task's `run` in `scripts/ui-check/tasks-list.mjs` is
rewritten to the new shortest way a person finds, never to a path the UI does
not show. That is how a phase's effect shows up in the numbers.

A task can start in the middle of the work: `setup` brings the app there, and
its steps are not counted. `review-hand-over` starts with a file that was
checked, had the panel closed and was changed since; `save-elsewhere` with an
edited file that a stand-in for the disk refuses to take.

## What is measured

- **Steps**: clicks (a `<select>` counts two, open and choose; picking a file
  in the system picker counts one), key presses (a chord counts one), and
  typed characters.
- **Surfaces**: the menus, context menus, panels, dialogs and popovers that
  appeared, each counted once by its title. The plan's measure of searching
  is "at most one per task".
- **Estimate**: the keystroke-level model of Card, Moran and Newell. K 0.28 s
  a key (an average typist), P 1.1 s to point, B 0.1 s a button press or
  release, H 0.4 s to move a hand between keyboard and mouse, and M 1.35 s to
  decide before each action, except the Enter or Tab that ends what was just
  typed. On the phone, taps count as pointing and no hand moves. The model
  describes a practised person who makes no mistakes, so it is a floor: use it
  to compare two runs, not as a promise to users.
- **Panel open**: the part of the estimate spent with a side panel open
  beside or over the table, which narrows it or covers it: the time of each
  action that starts with a panel open, the steps taken then, and whether a
  panel is still open when the task ends ("left open"; the table stays
  narrowed until the person closes it). Popovers, menus, dialogs and the
  small find bar do not count. Phase 3's measure.
- **Response**: for each click or key, the time from the input to the second
  frame after it. It includes Playwright's own overhead, so about 40 ms is
  the floor. Typed strings are left out, since the automation types them as a
  whole. A menu that is still growing into place (140 ms, design system D-64)
  is waited for before the clock starts: Playwright presses only what stands
  still, while a person can press it at once, which
  `scripts/ui-check/opening.mjs` checks with the bare mouse.

The app opens from disk with the File System Access pickers removed, so Open
uses its file input and Save a download; `window.print` is replaced by a
counter. The run writes `ui-tasks/<label>.json` (untracked) and prints a
table; `--compare <label>` adds the change from an earlier run.
`--size <phone|tablet|laptop|desktop>` runs every task at that size (the
catalog's sizes; phone and tablet with touch) instead of each task's own.

## Values before the overhaul

Measured on 2026-12-07 at `main` 70ae1dd (v0.9.46) plus the menu attributes
the catalog added, in Japanese, at 1400×900 (the phone task at 390×844), in
headless Chromium on a 4-core Linux container. Steps and surfaces were the
same in every run; response times varied by about 30 ms between runs.

| Task                     | Steps | Clicks / keys / typed | Surfaces | Estimate (s) | Slowest step (ms) |
| ------------------------ | ----: | --------------------- | -------: | -----------: | ----------------: |
| `open-edit-save`         |     9 | 6 / 1 / 2             |        2 |         18.9 |               123 |
| `sort-descending`        |     5 | 5 / 0 / 0             |        3 |         13.3 |               109 |
| `filter-by-value`        |     7 | 7 / 0 / 0             |        3 |         18.6 |               154 |
| `sum-row`                |    13 | 1 / 1 / 11            |        0 |          7.8 |                57 |
| `long-formula`           |    39 | 2 / 1 / 36            |        0 |         17.8 |                62 |
| `color-and-borders`      |     6 | 6 / 0 / 0             |        2 |         16.2 |                84 |
| `thousands-separator`    |     5 | 5 / 0 / 0             |        2 |         13.5 |               109 |
| `conditional-format`     |     9 | 6 / 0 / 3             |        2 |         19.2 |               105 |
| `chart-with-title`       |    11 | 5 / 1 / 5             |        2 |         17.0 |               146 |
| `markdown-heading-table` |    59 | 6 / 0 / 53            |        3 |         32.9 |               122 |
| `print-one-page`         |     3 | 3 / 0 / 0             |        2 |          8.0 |               137 |
| `phone-edit-save`        |    10 | 7 / 1 / 2             |        2 |         20.7 |               123 |

What the numbers show, for the phases that follow:

- Opening a file and typing into it costs a dialog and a click (the
  protection prompt) before the first edit counts.
- Sorting and filtering by value each start with three menu clicks to turn the
  header filter buttons on, and open three surfaces, above the plan's target
  of one.
- Conditional formatting has no "at least" rule, so "1,000 or more" has to be
  typed as "greater than 999".
- Number formats, conditional formatting and charts are reached only through
  the menus: none is on the default toolbar.
- A Markdown table can be written only as Markdown text; the visual mode has
  no table.
- Print gives no page count before printing, so "fits on one page" cannot be
  confirmed in the app; the check stops at "the browser was asked to print".
- Every step answers within the plan's 200 ms. Opening a panel (chart, print)
  is the slowest, at 140 to 150 ms.

## Values after Phase 2

Measured on 2026-12-07 under the same conditions, with all of Phase 2 in the
build: toolbars by scene (2-2), the regrouped menus (2-3), Search Actions
(2-4), the one-line status bar (2-5) and the protection banner (2-6). In
brackets, the change from the values before the overhaul.

| Task                     | Steps    | Clicks / keys / typed | Surfaces | Estimate (s) | Slowest step (ms) |
| ------------------------ | -------- | --------------------- | -------- | ------------ | ----------------: |
| `open-edit-save`         | 9 (0)    | 5 / 2 / 2             | 1 (−1)   | 17.9 (−1.0)  |               128 |
| `sort-descending`        | 4 (−1)   | 4 / 0 / 0             | 2 (−1)   | 10.6 (−2.7)  |                73 |
| `filter-by-value`        | 6 (−1)   | 6 / 0 / 0             | 2 (−1)   | 15.9 (−2.7)  |                62 |
| `sum-row`                | 13 (0)   | 1 / 1 / 11            | 0 (0)    | 7.8 (0)      |                58 |
| `long-formula`           | 39 (0)   | 2 / 1 / 36            | 0 (0)    | 17.8 (0)     |                61 |
| `color-and-borders`      | 6 (0)    | 6 / 0 / 0             | 2 (0)    | 16.2 (0)     |                81 |
| `thousands-separator`    | 5 (0)    | 5 / 0 / 0             | 2 (0)    | 13.5 (0)     |               126 |
| `conditional-format`     | 9 (0)    | 6 / 0 / 3             | 2 (0)    | 19.2 (0)     |                91 |
| `chart-with-title`       | 11 (0)   | 5 / 1 / 5             | 2 (0)    | 17.0 (0)     |                94 |
| `markdown-heading-table` | 31 (−28) | 7 / 4 / 20            | 4 (+1)   | 34.6 (+1.7)  |               110 |
| `print-one-page`         | 3 (0)    | 3 / 0 / 0             | 2 (0)    | 8.0 (0)      |               122 |
| `phone-edit-save`        | 10 (0)   | 6 / 2 / 2             | 1 (−1)   | 19.7 (−1.0)  |               110 |

What changed, and what did not:

- Opening a file and typing into it no longer opens a dialog: a second Enter
  takes the place of the Unlock click, so the steps stay at 9 (10 on the
  phone) but there is one surface and one pointing move fewer.
- Sorting and filtering by value reach the header filter buttons in the Data
  menu, one click and one surface fewer. Two surfaces remain (the menu and
  the filter list), still above the plan's target of one.
- A Markdown heading and table take 31 steps instead of 59, with Paragraph
  Type and Table on the toolbar. The estimate rises by 1.7 s, because pointing
  at buttons costs more than typing the Markdown, and the Paragraph Type list
  is one more surface.
- The menu paths that were already two clicks (File > Open, File > Print,
  Format > Conditional Formatting, Insert > Chart) and Format > Numbers (three
  clicks) are unchanged, so those tasks are too. Search Actions (Alt+/) reaches
  any of them by name, but typing a name is more steps in this model.
- Every step still answers within the plan's 200 ms; the slowest is 128 ms.

## Values after Phase 3

Measured on 2026-12-08 under the same conditions, with all of Phase 3 in the
build: one panel frame (3-1), popovers for colours, borders, number format,
font and row height (3-2), object settings that open by themselves and the
shape bar (3-3), the small find bar (3-4), Settings by category (3-5), the
print preview (3-6) and the header menus (3-7). The Phase 2 build (`main`
2b42b98) was measured again in the same run for the new panel column. Phase
3's goal was less time with a panel open across the twelve tasks.

| Task                     | Steps | Surfaces | Estimate (s) | Panel open (s), Phase 2 → 3 | Left open | Slowest step (ms) |
| ------------------------ | ----: | -------: | -----------: | --------------------------- | --------- | ----------------: |
| `open-edit-save`         |     9 |        1 |         17.9 | 0 → 0                       | no        |               106 |
| `sort-descending`        |     4 |        2 |         10.6 | 0 → 0                       | no        |                74 |
| `filter-by-value`        |     6 |        2 |         15.9 | 0 → 0                       | no        |               106 |
| `sum-row`                |    13 |        0 |          7.8 | 0 → 0                       | no        |                57 |
| `long-formula`           |    39 |        0 |         17.8 | 0 → 0                       | no        |                62 |
| `color-and-borders`      |     6 |        2 |         16.2 | 0 → 0                       | no        |                76 |
| `thousands-separator`    |     5 |        2 |         13.5 | 0 → 0                       | no        |               108 |
| `conditional-format`     |     9 |        2 |         19.2 | 8.3 → 8.3                   | yes       |                75 |
| `chart-with-title`       |    11 |        2 |         17.0 | 6.1 → 6.1                   | yes       |               107 |
| `markdown-heading-table` |    31 |        4 |         34.6 | 0 → 0                       | no        |               110 |
| `print-one-page`         |     3 |        2 |          8.0 | 2.7 → 2.7                   | yes       |               105 |
| `phone-edit-save`        |    10 |        1 |         19.7 | 0 → 0                       | no        |               104 |

What changed, and what did not:

- No task changed in steps, surfaces or estimate, and the time with a panel
  open did not fall: 17.1 s in all, in the same three tasks, before and after.
  The twelve tasks do not take the ways Phase 3 changed. Their fill colour and
  borders come from the toolbar, which already opened popovers. The three
  panels they open stay panels under D-53: Conditional Formatting and the
  chart's settings are adjusted while looking at the result, and Print is a
  work panel that stays open to print again.
- Inserting a chart now opens the chart's own settings panel instead of the
  Objects panel, in the same number of steps.
- Whether a print fits on one page can now be read in the app: the Print
  panel's preview says 1 page before Print is pressed, and the task's check
  reads it back. Before Phase 3 the check could only confirm that printing
  was asked for.
- The ways Phase 3 did change were measured once more on both builds, with
  the same driver and model but outside `npm run ui:tasks`, on the same
  spreadsheet:

| Way                                                       | Panel open (s), Phase 2 → 3 | Left open, Phase 2 → 3 | Surfaces |
| --------------------------------------------------------- | --------------------------- | ---------------------- | -------- |
| Format > Text Color… on E2:E7, pick a colour              | 2.7 → 0                     | yes → no               | 3 → 3    |
| Format > Borders… on A1:E7, All Borders                   | 2.7 → 0                     | yes → no               | 3 → 3    |
| Find… from the Edit menu, type Fruit, Enter twice, Escape | 6.7 → 0                     | no → no                | 3 → 2    |

The menu's colours and borders open the same popover as the toolbar and
leave the table as wide as it was; before, each opened a panel that stayed
open. Finding opens the bar above the table instead of the Find and Replace
panel, where 8 of the 11 steps were taken with the table narrowed.

- Every step still answers within the plan's 200 ms; the slowest is 110 ms.

## Values at phone and tablet sizes (Phase 4)

Phase 4's goal is that all twelve tasks can be done on a phone and a tablet.
Measured on 2026-12-08 with Phase 4's first steps in the build (the bottom
action bar and All Actions, the input bar above the keyboard, panels below
the table on an upright tablet, menus that open submenus in place), with
`--size phone` (390×844) and `--size tablet` (820×1180), both with touch,
in Chromium's emulation. On the phone every command is taken from All
Actions; the tablet keeps the menu bar.

- **Tablet: 12 of 12.** Steps, surfaces and estimates equal the desktop
  run's; the panels open below the table instead of beside it.
- **Phone: 11 of 12 at first.** `chart-with-title` could not finish: on a
  phone held upright the chart's settings do not open by themselves (they
  would cover the sheet), and the only way to them was a double tap on the
  chart. The object's menu could not help, since it opened only on a
  right-click, which Safari on iOS never sends. Now the bar under a picked
  object has Settings on a phone held upright, the object's menu starts
  with its settings, and a press held still on an object opens that menu
  (see [mobile-and-touch.md](mobile-and-touch.md)). With the task taking
  the Settings button, the phone does all twelve:

| Task                     | Steps | Surfaces | Estimate (s) | Panel open (s) | Slowest step (ms) |
| ------------------------ | ----: | -------: | -----------: | -------------- | ----------------: |
| `open-edit-save`         |     9 |        1 |         17.1 | 0              |               106 |
| `sort-descending`        |     4 |        2 |         10.6 | 0              |                90 |
| `filter-by-value`        |     6 |        2 |         15.9 | 0              |                88 |
| `sum-row`                |    13 |        0 |          7.4 | 0              |                58 |
| `long-formula`           |    39 |        0 |         17.0 | 0              |                61 |
| `color-and-borders`      |     6 |        2 |         16.2 | 0              |                77 |
| `thousands-separator`    |     5 |        2 |         13.5 | 0              |               301 |
| `conditional-format`     |     9 |        2 |         18.4 | 7.5, left open |               104 |
| `chart-with-title`       |    12 |        2 |         19.2 | 5.7, left open |               101 |
| `markdown-heading-table` |    31 |        4 |         33.4 | 0              |               267 |
| `print-one-page`         |     3 |        2 |          8.0 | 2.7, left open |                71 |
| `phone-edit-save`        |     9 |        1 |         17.1 | 0              |                73 |

- `chart-with-title` takes one step more on the phone (12), the Settings
  button; on the tablet it takes the desktop's 11.
- The two steps over 200 ms are both a press on a command right after All
  Actions slid to a submenu page (Format > Numbers > Number, File > New >
  Markdown). The page slides in for 180 ms, and Playwright waits for the
  row to stop moving before it presses, so the time includes the slide.
  With reduced motion the same press takes 78 to 93 ms (three runs each,
  outside `npm run ui:tasks`).
- Emulation is not the real thing: Chromium's touch emulation sends no long
  press of its own, and the real iPhone and iPad Safari, the plan's measure
  for this phase, have not been tried.

## Handing over a CSV file, 2026-12

The three tasks of handing over a CSV file joined the twelve on 2026-12-31, to
see whether the flow of the
[next-generation concept](../../docs/next-generation-phases-1-4.md) (phase 3) was
worth building. Measured under the conditions of "Values before the overhaul",
but on 2 cores. "Before" is `main` at adcb3bff; "after" is with the result of
Check Import and the end of the last save in the list of edited cells.

| Task               | Steps, before | After | Surfaces, before | After | Estimate, before (s) | After (s) | Panel open, before (s) | After (s) |
| ------------------ | ------------: | ----: | ---------------: | ----: | -------------------: | --------: | ---------------------: | --------: |
| `check-fix-save`   |            15 |    14 |                4 |     4 |                 33.8 |      31.1 |                   17.9 |      15.2 |
| `review-hand-over` |            11 |     5 |                7 |     4 |                 29.2 |      13.3 |                   13.3 |         0 |
| `save-elsewhere`   |             2 |     2 |                1 |     1 |                  5.3 |       5.3 |                      0 |         0 |

What changed, and what did not:

- `review-hand-over` was the one with a detour: the list of edited cells said
  nothing of the check, so it had to be closed and Check Import opened to know
  that the file still kept the rules, and then the list opened again to make the
  change record. Now the list says it.
- In `check-fix-save`, the value can be typed right after its entry in the list
  is pressed; before, its cell had to be pressed too.
- `save-elsewhere` is as it was. Before the save dialog of design system D-102
  there was no way to do it in the app: the file went to the downloads folder,
  and the person had to find and move it.
- The other twelve take the same steps, surfaces and time as before. Against the
  values above, `phone-edit-save` is one step shorter than after Phase 3, as in
  the phone run of Phase 4.
- Every step answers within the plan's 200 ms; the slowest took 171 ms (the
  chart's settings).

The numbers say that the way got shorter, not that people who hand over CSV
files want it. That has not been asked yet.

## The heading row and Check Before Sending, 2027-01

Measured on 2027-01-02, in Japanese and on 2 cores, before and after phase 7 of
the [next-generation concept](../../docs/next-generation-concept.md): the heading
row with its buttons (design system D-110), Check Before Sending (D-111) and the
home screen by jobs (D-112). "Before" is `main` at 3dd263de.

Two tasks are new, and were also done on the build before, by the shortest way it
showed. `check-before-sending` is given a file with two characters of one platform,
sixteen values that other software changes, and a row that is there twice. Before,
that took Check Characters, Check Values Other Software Changes, Start Editing and
Remove Duplicate Rows, one after the other. `compare-hand-over` began in the Data
menu.

| Task                   | Steps, before | After | Surfaces, before | After | Estimate, before (s) | After (s) | Panel open, before (s) | After (s) |
| ---------------------- | ------------: | ----: | ---------------: | ----: | -------------------: | --------: | ---------------------: | --------: |
| `sort-descending`      |             4 |     2 |                2 |     1 |                 10.6 |       5.3 |                      0 |         0 |
| `filter-by-value`      |             6 |     4 |                2 |     1 |                 15.9 |      10.6 |                      0 |         0 |
| `check-before-sending` |            12 |     2 |                6 |     1 |                 31.8 |       5.3 |                   18.6 |         0 |
| `compare-hand-over`    |             9 |     8 |                4 |     3 |                 23.9 |      21.2 |                      0 |         0 |

What changed, and what did not:

- Sorting and filtering by value now open one surface each, which is the target the
  UI plan set for them before the overhaul.
- `check-before-sending` ends with its panel open, since the list is what was asked
  for. What the steps do not show: before, the person had to know the names of the
  three tools. Now the panel names what it found.
- `compare-hand-over` saves only the press that opened the Data menu. Most of its
  steps are choices that have to be made: the two files and what to save.
- The other thirteen take the same steps, surfaces and time as before.
- On a phone (`--size phone`) all seventeen can be done: `sort-descending` in 3
  steps (4 before), `filter-by-value` in 5 (6), `check-before-sending` in 2 and
  `compare-hand-over` in 9 (10). One press more than on a desktop selects the
  heading first. Before, `check-fix-save` stopped there: the panel covered Save, so
  it had to be closed first. Now it folds once it has led to the cell.
- On a tablet (`--size tablet`) all seventeen can be done as well, in the phone's
  steps or fewer.
- On a desktop and a tablet every step answers within the plan's 200 ms; the slowest
  took 134 ms. On the phone three steps took up to 328 ms, each the press on a
  command right after All Actions slid to another page, as in Phase 4.

As before, the numbers say that the way got shorter, not that people want it.
