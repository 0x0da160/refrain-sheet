---
type: domain-concept
title: Functions of patterns, groups and forecasts
description: What REGEXTEST, REGEXEXTRACT and REGEXREPLACE understand and where they stop, how GROUPBY and PIVOTBY lay out their tables, and how the FORECAST.ETS functions work out a forecast, a margin and a season, with what is and is not known to match published results.
sources:
  - resource: ../../src/core/pattern/dialect.ts
  - resource: ../../src/core/formula/functions/patterns.ts
  - resource: ../../src/core/formula/functions/grouping.ts
  - resource: ../../src/core/formula/functions/smoothing.ts
  - resource: ../../src/core/formula/functions/timeline.ts
status: stable
generated:
  by: claude-code/claude-opus-5-6
  at: 2026-12-29T10:55:00Z
---

# Functions of patterns, groups and forecasts

These functions do much with one call, so what they take and give is written
down here rather than in
[formula-functions-and-errors.md](formula-functions-and-errors.md).

## Regular expressions (`REGEXTEST`, `REGEXEXTRACT`, `REGEXREPLACE`)

- Patterns are written in the PCRE2 dialect. `src/core/pattern/dialect.ts`
  rewrites one for the browser's engine: `(?i)`, `(?m)` and `(?s)` at the start,
  `[[:alpha:]]` and the like, `\h`, `\R`, `\A`, `\z`, `\Q…\E`,
  `\x{1F600}`, `(?P<name>…)` and `\p{…}`.
- What has no counterpart there is `#VALUE!`, as a mistake in the pattern is:
  atomic groups, possessive repeats (`a++`), recursion and conditions. A
  pattern never quietly means something else.
- `.` matches everything but a line feed, and `^` and `$` are the ends of the
  text unless `(?m)` is given.
- `REGEXEXTRACT` without a match is `#N/A`. Its mode 1 gives every match and
  mode 2 the groups of the first one, each along a row. As other functions of
  one value, it is worked out for each cell of a range, and then gives the
  first of them.
- In a replacement `$1`, `${1}`, `$name` and `${name}` are groups and `$$` is a
  dollar sign; a group the pattern does not have is `#VALUE!`. An
  `occurrence` below 0 counts from the last match.
- They run through `SafePattern`, so no pattern can keep the app busy. A
  formula whose patterns take more than a fixed number of steps in all is
  `#NUM!` (see
  [`../operations/security-threat-model.md`](../operations/security-threat-model.md)).
- `XLOOKUP` and `XMATCH` have no match mode for regular expressions.

## Tables from formulas (`GROUPBY`, `PIVOTBY`, `PERCENTOF`)

- The function is given by its name (`SUM`), as a `LAMBDA`, or as several of
  them side by side or one below the other: `HSTACK(SUM,COUNT)` makes a column
  for each. In `PIVOTBY`, a `LAMBDA` of two values is given the values of the
  group and those of the whole that `relative_to` names, which is what
  `PERCENTOF` needs.
- Without `field_headers`, the first row is a header when the first value is
  text and the second a number, and the names show only when there are several
  functions side by side or several column fields. With several functions a
  line, or a column, says which is which; labels of one's own can be put below
  or beside them (`VSTACK(HSTACK(SUM,COUNT),{"Cost","Orders"})`).
- Groups are in ascending order, each field for itself. `sort_order` names
  columns of the result by number, descending with a minus sign.
- `total_depth` 1 is a total below, 2 also a subtotal of each group of the
  first field, and so on; a minus sign puts them above. Asking for more levels
  than there are fields is `#VALUE!`.
- The words in the result (Total, Grand Total, Row Field, …) are in the display
  language of the workbook, not of the app, so everyone sees the same table.
- The result is limited as any array is, and so is the number of values that
  all calls of the function together are given (100,000,000).

## Forecasts (`FORECAST.ETS` and the three beside it)

They smooth the values exponentially, with an additive trend and an additive
season (Holt-Winters; `smoothing.ts`), one step of the timeline at a time
(`timeline.ts`).

### The timeline

- Points can be in any order. They are a whole number of steps apart: a number,
  a time of day, or months on one day of the month (31 January, 28 February and
  31 March are). Otherwise the result is `#NUM!`.
- Up to 30% of the points can be missing or without a value. Each becomes the
  average of the nearest values on both sides, or 0 with `data_completion` 0.
- Several values of one point become their average, or what `aggregation` (1 to 7) says.
- A target date between two points gives a value between their forecasts; one
  before the last point is `#NUM!`.

### The state and the weights

- **Without a season** the trend begins as the slope of the straight line
  through the values, and the level so that the first value is met. Each error
  moves the level by `alpha` times and the trend by `beta` times itself. When
  the trend at the end goes against that of the line, the forecast goes on from
  the last value along the line.
- **With a season** the indices begin as in a classical decomposition (the
  average distance from a centered moving average), and level and trend as the
  line through what is left.
- **The weights** are looked for among a few values by the mean absolute error,
  one step ahead: `alpha` from 0.5 downwards and then upwards for as long as
  each step lowers the error by 1%, then `beta`.
- **The margin** of `FORECAST.ETS.CONFINT` is the normal quantile times the root
  mean squared error, times the growth of the variance of this model.
- **The season** is the length with the best Bayesian information criterion, of
  those the values go through three times at least; 0 when none is much better
  than a line. A given season the values do not go through twice is left out.
- `FORECAST.ETS.STAT` gives the weights (1 to 3), the errors (4 to 7) and the
  step (8), which is the days from the first point to the next one for months.

### What is known to match

How the weights and the first indices are chosen is documented nowhere, so this
was worked out from published examples and compared with them in 2026-12:

- **Without a season**, 14 of 24 examples have the same digits as here. In 3 the
  published result needs other weights of this model. In 7 no weights of it give
  the published result; why is not known.
- **With a season**, the forecasts of 9 examples differ by 0.5% on average, and a
  single one by 3.1% at most. The 6 published margins for the next value are from
  35% narrower to 11% wider here.
- **The length of the season** was found in the 10 examples whose values go
  through it three times.

A file from elsewhere keeps the value it was saved with until the formula is worked out again, as for
every formula (see
[import-export-and-conversion.md](import-export-and-conversion.md)).
