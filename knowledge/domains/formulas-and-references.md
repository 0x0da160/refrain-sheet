---
type: domain-concept
title: Formulas and references
description: Formula syntax, the four A1-style reference forms, whole-column/row ranges, cross-sheet references and quoting, what worksheet lifecycle changes do to references, and circular-reference detection.
sources:
  - resource: ../../src/core/formula/index.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# Formulas and references

RSF-only (see [workbook-and-worksheet-lifecycle.md](workbook-and-worksheet-lifecycle.md)):
plain CSV documents have no formula concept.

## Syntax

A cell whose input begins with `=` is a formula. The grid shows the computed
value; the formula bar shows the underlying expression. 494 functions are
supported (see
[formula-functions-and-errors.md](formula-functions-and-errors.md)), plus
operators `+ - * /`, the power `^` (from left to right, after a sign:
`-2^2` is 4), `%` after a value (`110%` is 1.1), the text join `&` (binding
between `+ -` and the comparisons), parentheses, the comparisons
`= <> < > <= >=`, and numeric (`12`, `.5`, `1.5E3`) / string / boolean
(`TRUE`, `FALSE`, also written `TRUE()` and `FALSE()`) literals. The engine
(`src/core/formula/`, entered through its `index.ts`) is a hand-written
parser and evaluator — there is no `eval`, no `new Function`, no dynamic
code generation, no macros, and loading a document never executes anything;
see
[`../operations/security-threat-model.md`](../operations/security-threat-model.md)
for why that matters against a hostile file.

## References

References may be single cells (`A1`), rectangular ranges (`A1:B3`), and
whole columns or rows (`A:A`, `A:C`, `1:1`, `2:10`), bounded to the used
grid.

**All four A1-style forms** are supported, including as range endpoints and
on whole-column/row spans:

| Form   | Meaning         | Example                  |
| ------ | --------------- | ------------------------ |
| `A1`   | relative        | `A1`, `SUM(A1:A10)`      |
| `$A$1` | absolute        | `$A$1`, `SUM($A$1:$A10)` |
| `$A1`  | absolute column | `$A1`, `$A:C`            |
| `A$1`  | absolute row    | `A$1`, `$1:10`           |

The `$` markers are preserved exactly as written when formulas are
displayed, stored, and rewritten. Copying, pasting, filling, and Insert
Copied Cells/Rows/Columns shift only the relative components; absolute
components stay fixed. Row/column insertion and deletion adjust absolute
and relative references alike (both keep pointing at the same data),
preserving the markers.

## Operators between references

| Written                 | Means                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `(A1:A3,C5)`            | Several ranges as one argument, in brackets (`SUM`, `AREAS`, `INDEX` with an area).   |
| `A1:C5 B2:E3` (a space) | The cells the ranges have in common, or `#NULL!`.                                     |
| `A1:INDEX(A:A,5)`       | A range up to a cell that a function gives (`INDEX`, `OFFSET`, `INDIRECT`, `CHOOSE`). |
| `A1:.C9`, `A.:.C`       | A range without the blank rows and columns at the end that has the dot, or both ends. |
| `B1#`                   | All cells the array in `B1` fills, however many; `#REF!` when `B1` has none.          |
| `@A1:A9`                | The cell of the range in the formula's own row or column, or `#VALUE!`.               |
| `Jan:Mar!B2`            | The same cells of every worksheet from one to the other, in the order of the tabs.    |

`src/core/formula/areas.ts` works out which cells these are. `INDIRECT` and
`OFFSET` name cells only when they are evaluated, so formulas with them are
volatile: they are worked out again after every change.

## Names and functions inside a formula

`LET(name, value, …, result)` gives a value or a range a name for one formula,
and `LAMBDA(name, …, result)` is a function. It can be called at once
(`LAMBDA(x,x*2)(5)`), given a name by `LET`, or handed to `MAP`, `BYROW`,
`BYCOL`, `REDUCE`, `SCAN` and `MAKEARRAY`, which also take the bare name of a
function (`BYROW(A1:C9,SUM)`). `[name]` is an argument that can be left out
(`ISOMITTED`). A function as the result of a cell is `#CALC!`, and one that
calls itself without end is `#NUM!`: calls are counted.

## Defined names

A workbook can have names for cells, values and calculations (**Insert >
Defined Names…**), which its formulas use: `=SUM(Sales)*Tax_rate`. A name is of
the whole file or of one worksheet, whose own names come first there;
`Data!Sales` asks for the one of `Data`. What one can be called
(`isNameText`) is what reads as nothing else in a formula: no `A1` or `R1C1`,
no spaces.

- **What a definition does not fix with `$` counts from the cell the name is
  used in.** It is kept as it would read in `A1`, so `=Data!A2` is the cell
  below. An offset upwards or to the left goes round the edge of the largest
  sheet, as in `.xlsx` files: `=Data!A1048576` is the cell above
  (`shiftedDefinition`).
- **A formula keeps the name.** It is parsed with the name in it, and what the
  name stands for is put in its place before the formula is worked out
  (`bindNames` in `src/core/formula/names.ts`, asked by
  `src/core/workbook/formula-runs.ts`). So what goes by the cells a formula
  reads (which results a change reaches, spills, circular references) needs to
  know nothing of names, and formulas without one cost nothing more. A name
  that is not there is `#NAME?`, and one that needs itself `#CYCLE!`.
- **Names follow the cells they stand for** when rows, columns, worksheets and
  ranges are inserted, deleted, moved or renamed
  (`src/app/state/name-rewrites.ts`), in the same undoable step. A changed
  name is changed in every formula, rule and definition with it
  (`src/app/state/names.ts`). A deleted one leaves `#NAME?` behind, and the app
  says how many formulas that are.
- **Rules use them too**: conditional formats, validation lists, and the ranges
  of sparklines.

`src/core/workbook/names.ts` is the list, changed as a whole. The panel is in
[../ui/view-formatting-and-panels.md](../ui/view-formatting-and-panels.md#defined-names).

## Cross-sheet references

A reference can address another worksheet of the same workbook:
`Sheet1!A1`, `Sheet1!A1:B10`, `Sheet1!$A$1`, `SUM(Sheet1!A1:A10)`.

- Wrap the worksheet name in single quotes when it is not a plain
  identifier — `'Quarter 1'!A1`, `'Quarter 1'!$A$1:$B10` — and double a
  literal single quote inside it (`'O''Brien'!A1`).
- A name that other software wrote without the quotes it needs is read
  (`2024_plan!A1`, `売上（税込）!A1`) up to its `!`.
- An unqualified reference always means the current worksheet, and
  worksheet names match case-insensitively.
- Circular references are detected **across** worksheets, not just within
  one.
- `Jan:Mar!A1:B2` takes in the same cells of several worksheets, for functions
  that add up or count (`SUM`, `AVERAGE`, `COUNTA`, `MAX`, `STDEV.S`, …). With a
  name that needs quotes, both are quoted together: `'Jan 1:Mar'!A1`. A range
  between cells of two worksheets (`Sheet1!A1:Sheet2!B2`) is `#VALUE!`.

The container-level grammar for how a cross-sheet reference is encoded is
covered by
[`../formats/rsf/cross-sheet-references.md`](../formats/rsf/cross-sheet-references.md);
this section is the syntax a person types.

## What worksheet lifecycle changes do to references

- **Rename** rewrites every reference to that worksheet across the workbook
  (re-quoting as needed) without changing any result.
- **Delete** turns references to the deleted worksheet into `#REF!` — never
  silently redirected to another worksheet. When it is the first or last of
  `Jan:Mar!`, the next worksheet inside takes its place.
- **Duplicate** copies formulas verbatim: qualified references still point
  at the worksheets they name, while unqualified ones stay relative to the
  copy.
- **Insert/delete rows or columns** rewrites references in the whole
  worksheet — and `Name!`-qualified references to it from every other
  worksheet — as one atomic, undoable operation. A formula's own unqualified
  references are never moved by an edit on a different worksheet.

Every one of these rewrites rides inside the same `HistoryEntry` as the
structural change that caused it; see
[undo-redo-and-history.md](undo-redo-and-history.md).

## Circular references

Circular references resolve to `#CYCLE!` rather than hanging. See
[formula-functions-and-errors.md](formula-functions-and-errors.md) for the
full error code list.

## Display

Formula cells are shown upright, never italic (italic hurts CJK legibility).
They are differentiated by a subtle green tint and a small non-italic
corner marker; error cells show the literal error code (e.g. `#DIV/0!`) in
bold, so the state is clear without relying on color or italic.

A number is shown, and joined to text by `&`, with 15 digits (`numberToText` in
`src/core/formula/value.ts`): `=0.1+0.2` is `0.3` and `=1/3` is
`0.333333333333333`. Where that would take more than 20 characters it has an
exponent, `1E+20` or `1.23456790123457E-05`. A whole number up to 2^53 keeps every
digit, because it may be an identifier.

Only what is shown is rounded. Calculations, Paste Values, the export as CSV,
queries, and values saved into `.xlsx` files have every digit (`exactText`). Up to
0.12.3 up to 17 digits were shown, so a filter's list of values saved then is
matched in both forms.
