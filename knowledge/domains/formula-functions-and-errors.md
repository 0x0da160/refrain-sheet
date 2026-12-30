---
type: domain-concept
title: Formula functions and errors
description: The function inventory by group, criteria syntax for COUNTIF/SUMIF, lookup semantics, choosing among cases, SUMPRODUCT, subtotals of the rows on screen, cell positions, Unicode-code-point-safe text functions (including TEXTSPLIT, bytes and width conversion), numbers and dates read from text, rounding, random numbers, finance, dates as numbers, and the full error code list.
sources:
  - resource: ../../src/core/formula/functions/index.ts
  - resource: ../../src/core/formula/criteria.ts
  - resource: ../../src/core/formula/date.ts
  - resource: ../../src/core/formula/text.ts
  - resource: ../../src/core/formula/value.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# Formula functions and errors

**This is not a claim of Excel or Google Sheets compatibility.** The
functions use familiar names and argument orders, and their results follow
those of other spreadsheets (the owner's decision of 2026-12-24; what is easy
to misread there is pointed out on screen, see "What the app points out").
The differences that are left are documented here.

## Function inventory

All 508 functions, grouped as the offline help
(**Help > Formula and Function Help**) lists them. `[square brackets]` mark optional
arguments. `src/core/formula/functions/index.ts`'s `FUNCTION_DEFS` is the single
shared source of truth for this list, the autocomplete metadata, and the
evaluator, so documented functions cannot drift from implemented ones — a
test enforces this.

| Group                                             | Functions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Math, with sums and averages                      | `ABS` `ACOS` `ACOSH` `ACOT` `ACOTH` `AGGREGATE` `ARABIC` `ASIN` `ASINH` `ATAN` `ATAN2` `ATANH` `AVERAGE` `BASE` `CEILING` `CEILING.MATH` `COMBIN` `COMBINA` `COS` `COSH` `COT` `COTH` `COUNT` `CSC` `CSCH` `DECIMAL` `DEGREES` `EVEN` `EXP` `FACT` `FACTDOUBLE` `FLOOR` `FLOOR.MATH` `GCD` `INT` `LCM` `LN` `LOG` `LOG10` `MAX` `MDETERM` `MIN` `MINVERSE` `MMULT` `MOD` `MROUND` `MULTINOMIAL` `MUNIT` `ODD` `PERCENTOF` `PERMUT` `PI` `POWER` `PRODUCT` `QUOTIENT` `RADIANS` `RAND` `RANDARRAY` `RANDBETWEEN` `ROMAN` `ROUND` `ROUNDDOWN` `ROUNDUP` `SEC` `SECH` `SERIESSUM` `SIGN` `SIN` `SINH` `SQRT` `SQRTPI` `SUBTOTAL` `SUM` `SUMPRODUCT` `SUMSQ` `SUMX2MY2` `SUMX2PY2` `SUMXMY2` `TAN` `TANH` `TRUNC`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Counting and adding up by conditions              | `AVERAGEIF` `AVERAGEIFS` `COUNTA` `COUNTBLANK` `COUNTIF` `COUNTIFS` `MAXIFS` `MINIFS` `SUMIF` `SUMIFS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Logic, names (`LET`) and own functions (`LAMBDA`) | `AND` `IF` `IFERROR` `IFNA` `IFS` `LAMBDA` `LET` `NOT` `OR` `SWITCH` `XOR`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Kinds of value and cells                          | `CELL` `ERROR.TYPE` `INFO` `ISBLANK` `ISERR` `ISERROR` `ISEVEN` `ISFORMULA` `ISLOGICAL` `ISNA` `ISNONTEXT` `ISNUMBER` `ISODD` `ISOMITTED` `ISREF` `ISTEXT` `N` `NA` `SHEET` `SHEETS` `T` `TYPE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Lookup and reference                              | `ADDRESS` `AREAS` `CHOOSE` `COLUMN` `COLUMNS` `FORMULATEXT` `GETPIVOTDATA` `HLOOKUP` `HYPERLINK` `INDEX` `INDIRECT` `LOOKUP` `MATCH` `OFFSET` `PICTURE` `ROW` `ROWS` `VLOOKUP` `XLOOKUP` `XMATCH`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Text                                              | `ARRAYTOTEXT` `ASC` `BAHTTEXT` `CHAR` `CLEAN` `CODE` `CONCAT` `DOLLAR` `ENCODEURL` `EXACT` `FILTERXML` `FIND` `FINDB` `FIXED` `JIS` `LEFT` `LEFTB` `LEN` `LENB` `LOWER` `MID` `MIDB` `NUMBERSTRING` `NUMBERVALUE` `PHONETIC` `PROPER` `REGEXEXTRACT` `REGEXREPLACE` `REGEXTEST` `REPLACE` `REPLACEB` `REPT` `RIGHT` `RIGHTB` `SEARCH` `SEARCHB` `SUBSTITUTE` `TEXT` `TEXTAFTER` `TEXTBEFORE` `TEXTJOIN` `TEXTSPLIT` `TRIM` `UNICHAR` `UNICODE` `UPPER` `USDOLLAR` `VALUE` `VALUETOTEXT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Date and time                                     | `DATE` `DATEDIF` `DATESTRING` `DATEVALUE` `DAY` `DAYS` `DAYS360` `EDATE` `EOMONTH` `HOUR` `ISOWEEKNUM` `MINUTE` `MONTH` `NETWORKDAYS` `NETWORKDAYS.INTL` `NOW` `SECOND` `TIME` `TIMEVALUE` `TODAY` `WEEKDAY` `WEEKNUM` `WORKDAY` `WORKDAY.INTL` `YEAR` `YEARFRAC`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Statistics                                        | `AVEDEV` `AVERAGEA` `BETA.DIST` `BETA.INV` `BINOM.DIST` `BINOM.DIST.RANGE` `BINOM.INV` `CHISQ.DIST` `CHISQ.DIST.RT` `CHISQ.INV` `CHISQ.INV.RT` `CHISQ.TEST` `CONFIDENCE.NORM` `CONFIDENCE.T` `CORREL` `COVARIANCE.P` `COVARIANCE.S` `DEVSQ` `EXPON.DIST` `F.DIST` `F.DIST.RT` `F.INV` `F.INV.RT` `F.TEST` `FISHER` `FISHERINV` `FORECAST.ETS` `FORECAST.ETS.CONFINT` `FORECAST.ETS.SEASONALITY` `FORECAST.ETS.STAT` `FORECAST.LINEAR` `FREQUENCY` `GAMMA` `GAMMA.DIST` `GAMMA.INV` `GAMMALN` `GAMMALN.PRECISE` `GAUSS` `GEOMEAN` `GROWTH` `HARMEAN` `HYPGEOM.DIST` `INTERCEPT` `KURT` `LARGE` `LINEST` `LOGEST` `LOGNORM.DIST` `LOGNORM.INV` `MAXA` `MEDIAN` `MINA` `MODE.MULT` `MODE.SNGL` `NEGBINOM.DIST` `NORM.DIST` `NORM.INV` `NORM.S.DIST` `NORM.S.INV` `PEARSON` `PERCENTILE.EXC` `PERCENTILE.INC` `PERCENTRANK.EXC` `PERCENTRANK.INC` `PERMUTATIONA` `PHI` `POISSON.DIST` `PROB` `QUARTILE.EXC` `QUARTILE.INC` `RANK.AVG` `RANK.EQ` `RSQ` `SKEW` `SKEW.P` `SLOPE` `SMALL` `STANDARDIZE` `STDEV.P` `STDEV.S` `STDEVA` `STDEVPA` `STEYX` `T.DIST` `T.DIST.2T` `T.DIST.RT` `T.INV` `T.INV.2T` `T.TEST` `TREND` `TRIMMEAN` `VAR.P` `VAR.S` `VARA` `VARPA` `WEIBULL.DIST` `Z.TEST` |
| Financial                                         | `ACCRINT` `ACCRINTM` `AMORDEGRC` `AMORLINC` `COUPDAYBS` `COUPDAYS` `COUPDAYSNC` `COUPNCD` `COUPNUM` `COUPPCD` `CUMIPMT` `CUMPRINC` `DB` `DDB` `DISC` `DOLLARDE` `DOLLARFR` `DURATION` `EFFECT` `FV` `FVSCHEDULE` `INTRATE` `IPMT` `IRR` `ISPMT` `MDURATION` `MIRR` `NOMINAL` `NPER` `NPV` `ODDFPRICE` `ODDFYIELD` `ODDLPRICE` `ODDLYIELD` `PDURATION` `PMT` `PPMT` `PRICE` `PRICEDISC` `PRICEMAT` `PV` `RATE` `RECEIVED` `RRI` `SLN` `SYD` `TBILLEQ` `TBILLPRICE` `TBILLYIELD` `VDB` `XIRR` `XNPV` `YIELD` `YIELDDISC` `YIELDMAT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Engineering                                       | `BESSELI` `BESSELJ` `BESSELK` `BESSELY` `BIN2DEC` `BIN2HEX` `BIN2OCT` `BITAND` `BITLSHIFT` `BITOR` `BITRSHIFT` `BITXOR` `COMPLEX` `CONVERT` `DEC2BIN` `DEC2HEX` `DEC2OCT` `DELTA` `ERF` `ERF.PRECISE` `ERFC` `ERFC.PRECISE` `EUROCONVERT` `GESTEP` `HEX2BIN` `HEX2DEC` `HEX2OCT` `IMABS` `IMAGINARY` `IMARGUMENT` `IMCONJUGATE` `IMCOS` `IMCOSH` `IMCOT` `IMCSC` `IMCSCH` `IMDIV` `IMEXP` `IMLN` `IMLOG10` `IMLOG2` `IMPOWER` `IMPRODUCT` `IMREAL` `IMSEC` `IMSECH` `IMSIN` `IMSINH` `IMSQRT` `IMSUB` `IMSUM` `IMTAN` `OCT2BIN` `OCT2DEC` `OCT2HEX`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A table with criteria                             | `DAVERAGE` `DCOUNT` `DCOUNTA` `DGET` `DMAX` `DMIN` `DPRODUCT` `DSTDEV` `DSTDEVP` `DSUM` `DVAR` `DVARP`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Arrays                                            | `BYCOL` `BYROW` `CHOOSECOLS` `CHOOSEROWS` `DROP` `EXPAND` `FILTER` `GROUPBY` `HSTACK` `MAKEARRAY` `MAP` `PIVOTBY` `REDUCE` `SCAN` `SEQUENCE` `SORT` `SORTBY` `TAKE` `TOCOL` `TOROW` `TRANSPOSE` `TRIMRANGE` `UNIQUE` `VSTACK` `WRAPCOLS` `WRAPROWS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Older names                                       | `BETADIST` `BETAINV` `BINOMDIST` `CEILING.PRECISE` `CHIDIST` `CHIINV` `CHITEST` `CONCATENATE` `CONFIDENCE` `COVAR` `CRITBINOM` `DBCS` `EXPONDIST` `FDIST` `FINV` `FLOOR.PRECISE` `FORECAST` `FTEST` `GAMMADIST` `GAMMAINV` `HYPGEOMDIST` `ISO.CEILING` `LOGINV` `LOGNORMDIST` `MODE` `NEGBINOMDIST` `NORMDIST` `NORMINV` `NORMSDIST` `NORMSINV` `PERCENTILE` `PERCENTRANK` `POISSON` `QUARTILE` `RANK` `STDEV` `STDEVP` `TDIST` `TINV` `TTEST` `VAR` `VARP` `WEIBULL` `ZTEST`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

The older names (`STDEV`, `RANK`, `CONCATENATE`, …) are functions of their
own (`functions/older-names.ts`), so a formula keeps the name it was written
with; completion offers them last.

Not there on purpose, and `#NAME?`: functions that connect to a server or a
program (`WEBSERVICE`, `RTD`, `CUBE…`). A formula of an `.xlsx` file that
calls one keeps the file's value.

The values in `tests/core/formula/functions/*-functions.test.ts` were worked
out by LibreOffice or with mpmath, not by the app; an error LibreOffice names
otherwise is the one the function is documented to give.

Regular expressions, `GROUPBY`, `PIVOTBY` and the `FORECAST.ETS` functions are in
[patterns-groups-and-forecasts.md](patterns-groups-and-forecasts.md).
Functions that return arrays are covered in depth in
[dynamic-arrays-and-spilling.md](dynamic-arrays-and-spilling.md), and so are
the ones that take one value per argument (`INT`, `FIND`, `ISNUMBER`,
`WEEKDAY`, …), which are worked out for each cell when they are given a range.

## Choosing among cases (`IFS`, `SWITCH`)

- `IFS` tests its conditions in order and returns the value paired with
  the first true one. When none is true it is `#N/A`; write `TRUE` as the
  last condition for a default. Conditions read as `IF`'s does: a number is
  true unless it is zero, text is `#VALUE!`, and an error propagates. An
  odd number of arguments is `#ERROR!`, like any wrong argument count.
- `SWITCH` compares its first argument with each case using the lookups'
  equality (below): text ignores case, a number never equals text, and a
  blank equals `""`. A last argument without a pair is the default; with
  none, no match is `#N/A`.
- Both evaluate only what they need, as `IF` does: the value or result
  that is not chosen is never evaluated, so it may hold an error.

## Comparing two values

`=`, `<>`, `<`, `>`, `<=` and `>=` compare any two values, and `SORT`, `UNIQUE`
and the lookups use the same order (`compareValues` in
`src/core/formula/value.ts`):

- Every number is before every text, and every text before `FALSE` and
  `TRUE`. So `="5"=5` is `FALSE` and `="apple">100` is `TRUE`, and neither is
  an error.
- Text compares without regard to case: `="apple"="Apple"` is `TRUE`. `EXACT`
  tells them apart.
- `=` and the other operators see numbers to 15 digits, so `=0.1+0.2=0.3` is
  `TRUE`. Whole numbers up to 2^53 count to their last digit.
- A blank cell is equal to 0, to `""` and to `FALSE`.
- Beside a number, text that is a date or a time is that date
  (`=A1<DATE(2027,1,1)`), because in a cell without a date format it is text.

## What a formula gives in the end

- A result is never blank: `=A1` with nothing in `A1` is 0, and so are blank
  cells of an array result (`settled` in `src/core/formula/evaluator.ts`).
  Inside a formula they are still blank, so `=IF(A1="", "", A1)` shows nothing
  and `=A1&""` is an empty text.
- When the last step of a formula is `+` or `-` and takes a number from one
  that is the same to 15 digits, the result is exactly 0: `=0.1+0.2-0.3` is 0.
  Within a formula the tiny rest stays, as in `=1*(0.1+0.2-0.3)`.

## Text where a number is needed

Arithmetic, and a function that takes one number, read a number, date or time
in text as `VALUE` does: with `2026-12-24` in `A1`, `=A1+7` is a week later and
`=YEAR(A1)` is 2026; `="1,234"+1` is 1235 and `="50%"*2` is 1. Text that is
none of them is `#VALUE!`, `""` included. Functions that take the numbers of a
range pass over text, as the next section says.

## What is added up and counted

What cells hold is taken as it is, and what the formula itself holds is
converted. With the text `5` in `A1` and `TRUE` in `A2`, `=SUM(A1, A2)` and
`=SUM(A1:A2)` are 0, and `=SUM("5", TRUE)` is 6.

- `SUM`, `AVERAGE`, `MIN`, `MAX`, `PRODUCT`, `MEDIAN` and the other functions
  of a list of numbers take the numbers in cells and in arrays, and pass over
  blanks, text, `TRUE` and `FALSE`. Text the formula holds that is not a
  number is `#VALUE!`.
- `COUNT` takes the same numbers and also passes over errors. `COUNTA` counts
  everything but blanks, errors included.
- `AVERAGEA`, `MAXA` and `MINA` count text in cells as 0, `TRUE` as 1 and
  `FALSE` as 0.
- `GCD` and `LCM` cannot pass over a text in a cell given by itself: it is
  `#VALUE!`.
- `AND`, `OR` and `XOR` pass over blanks and text in cells and in arrays. Of
  the texts a formula holds, `"TRUE"` and `"FALSE"` are read, as they are by
  `IF` and `NOT`, and any other is `#VALUE!`.
- An argument left empty is 0: `=AVERAGE(4,)` is 2.

## `SUMPRODUCT`

Multiplies the cells at the same position in every array and adds the
products. The arrays must have the same shape, or the result is
`#VALUE!` (never truncated or recycled). A number counts as itself, and
anything else (`TRUE`, `FALSE`, text and blanks) as 0; an error propagates.

A condition is multiplied in, `=SUMPRODUCT((A1:A9="Tokyo")*C1:C9)`, or made
a number in an argument of its own, `=SUMPRODUCT(--(A1:A9="Tokyo"), C1:C9)`:
operators are worked out for each cell (see
[dynamic-arrays-and-spilling.md](dynamic-arrays-and-spilling.md)).

## The rows on screen (`SUBTOTAL`, `AGGREGATE`)

`=SUBTOTAL(9, B2:B20)` adds up the rows that are shown
(`src/core/formula/functions/subtotal.ts`). The first argument says what to
do: 1 `AVERAGE`, 2 `COUNT`, 3 `COUNTA`, 4 `MAX`, 5 `MIN`, 6 `PRODUCT`,
7 `STDEV.S`, 8 `STDEV.P`, 9 `SUM`, 10 `VAR.S`, 11 `VAR.P`. Each does with the
cells that are counted what the function of that name does with a range.

- Rows a filter hides are never counted. Rows a person hid are not counted
  when 100 is added to the number (`109`). Hidden columns are.
- A cell whose formula calls either function is not counted by `SUBTOTAL`, so a
  grand total can cover the totals of its groups. An error in a cell that is
  not counted does not matter.
- The other arguments are references. Anything else, and any other number,
  is `#VALUE!`.
- `AGGREGATE(function_num, options, …)` has the same functions, then 12
  `MEDIAN`, 13 `MODE.SNGL`, and with an argument after the cells 14 `LARGE`,
  15 `SMALL`, 16 `PERCENTILE.INC`, 17 `QUARTILE.INC`, 18 `PERCENTILE.EXC`,
  19 `QUARTILE.EXC`. Its options say what is not counted: 0 subtotals (cells
  that call `SUBTOTAL` or `AGGREGATE`), 1 hidden rows too, 2 errors too,
  3 all of these; 4 nothing, 5 hidden rows, 6 errors, 7 hidden rows and
  errors. A row a filter hides is a hidden row here, so 0 and 4 count it.
- These two are the only functions whose result changes without a cell
  changing. A filter or hiding rows by hand recomputes the formulas that call
  them and what reads them (`RecalcEngine.shownRowsChanged`), and the clock of `TODAY` stays
  where it is.
- What a filter hides is what it hid when it was applied
  (`workbook/filter/filtered-rows.ts`). In a file just opened nobody has worked
  that out yet, so the engine does before the first formula is evaluated, once
  a formula of the workbook asks (`workbook/shown-rows.ts`).
- Turning on a filter, and Reapply, do not take the subtotals under a list
  for its data.

## Cell positions (`ROW`, `COLUMN`)

- With nothing between the brackets they report the formula's own cell,
  1-based, so they change when rows or columns are inserted above or to
  the left of it.
- With a reference they report where it points: `ROW(C5)` is 5,
  `COLUMN(C5)` is 3. A range of several rows (for `ROW`) or columns (for
  `COLUMN`) spills one number per row down a column, or per column along a
  row; a whole-column range covers the used rows.
- The reference is never read, so `=ROW(A1)` in `A1` is not a circular
  reference. What is no reference — `ROW(5)`, `ROW("A1")` — is `#VALUE!`.
  Functions that give one (`INDEX`, `OFFSET`, `INDIRECT`, `CHOOSE`, `IF`,
  `XLOOKUP`; see [formulas-and-references.md](formulas-and-references.md))
  can stand there.
- `ROWS` and `COLUMNS` give the size of a reference or an array, and
  `ADDRESS` a reference as text.

## Links (`HYPERLINK`)

- The result is the second argument, a number included, or else the address.
  A blank cell there is 0, and an error in either argument is the result.
- Where the value leads is kept beside it (`formula/linked-value.ts`), so
  nothing else about it is special. `IF`, `IFERROR`, `INDEX` and others that
  hand a value on hand on where it leads; `&` and others that make a new one
  do not.
- What a cell does with it is in
  [links-in-cells.md](../ui/links-in-cells.md#links-of-formulas).

## Errors

`#ERROR!` (does not parse), `#NAME?` (unknown function), `#VALUE!` (wrong
type or shape), `#DIV/0!`, `#REF!` (deleted or invalid reference),
`#CYCLE!` (circular reference — see
[formulas-and-references.md](formulas-and-references.md)), `#N/A` (lookup
found nothing), `#NUM!` (out of range or not a finite number), `#SPILL!` (a
dynamic array cannot write its result), `#CALC!` (a dynamic array
produced no values, or a function is left as a result) and `#NULL!` (two
ranges with a space between them have no cell in common). Errors propagate through every operator and function,
except those that ask about errors: `IFERROR`, `IFNA` (which replaces only
`#N/A`), the `IS…` functions, `COUNT` and `COUNTA`, the ranges criteria are
tested on, and `AGGREGATE` with an option that leaves errors out.

## Criteria (`COUNTIF`, `SUMIF`, and friends)

A criterion is a value, or text beginning with a comparison operator:
`"apple"`, `"=apple"`, `"<>apple"`, `">10"`, `">=10"`, `"<5"`, `"<=5"`.

- Text comparison is **case-insensitive** and uses a fixed,
  locale-independent case fold, so results never depend on the host's
  language settings.
- `*` matches any run of characters and `?` matches exactly one Unicode
  code point. Write `~*`, `~?`, or `~~` for a literal one.
- An ordering comparison (`<`, `<=`, `>`, `>=`) with a numeric operand
  matches only numeric cells; with a text operand it matches only text
  cells — that is what stops `">10"` from counting the word `"zebra"`.
- Numbers are the same when they are to 15 digits, as for `=` and `<`, so
  `0.3` matches the result of `0.1+0.2` and `">0.3"` leaves it out. Whole
  numbers are told apart to their last digit.
- `10` and `"10"` match the number 10 and text that reads as it; an ordering
  comparison leaves such text out. `TRUE` matches `TRUE` and the word, not 1.
- A date or time in a criterion (`">=2026-12-01"`) is compared with numbers and
  with text that is a date or time, so typed dates count too.
- A wildcard matches text alone, so `"*"` counts the cells with text.
- `""` matches blank cells and empty texts, `"="` blank cells alone, and
  `"<>"` the cells that are not blank. A blank cell given as the criterion
  is 0.
- An error in the range is one more value: `"#N/A"` counts it, `"<>x"` does
  too, and `">0"` passes over it. An error in the cells added up is the result
  when its row meets the criteria.
- Every criteria range in one call must have the same shape; a mismatch is
  `#VALUE!` rather than a silently misaligned scan.
- `SUMIF` and `AVERAGEIF` are the exception: of the range to add up only the
  first cell counts, and it is as large as the range that is asked
  (`SUMIF(A1:A9,">5",B1)` adds up cells of `B1:B9`). The parser writes it out
  so (`src/core/formula/sum-range.ts`), which keeps every cell that is read
  known to the recalculation.
- A criterion is never compiled to a regular expression. The wildcard matcher
  (`src/core/formula/criteria.ts`) is a hand-written, bounded scan whose
  worst case is proportional to pattern length × subject length, so no
  criterion can trigger catastrophic backtracking — see
  [`../operations/security-threat-model.md`](../operations/security-threat-model.md).

## Lookups

- `XLOOKUP` and `XMATCH` match exactly (`match_mode` 0, the default), exactly
  or the next smaller (-1) or larger (1) value there is, in any order, by
  wildcards (2), or by a regular expression (3) that is found anywhere in the
  text (see [patterns-groups-and-forecasts.md](patterns-groups-and-forecasts.md)).
  They search first-to-last (`search_mode` 1, the default),
  last-to-first (-1), or by halving a sorted list (2, or -2 from the largest).
- `VLOOKUP`, `HLOOKUP`, `LOOKUP` and `MATCH` offer approximate matching. It
  assumes the lookup column (for `HLOOKUP`, row) is sorted ascending
  (descending for `MATCH` with `match_type` -1) and halves it at every step, so
  an unsorted list gives what other spreadsheets give, right or wrong.
- An empty cell looked for is 0, and an empty cell of the list matches nothing;
  `XLOOKUP` and `XMATCH` do find empty cells.
- Wildcards are looked for in text only, and text never matches a number:
  `=MATCH("1*", A1:A9, 0)` passes over the number 12.
- Nothing found is `#N/A`, unless `XLOOKUP`'s `if_not_found` argument is
  given.
- Lookup arrays may live on another worksheet of the same workbook.

## A pivot table's values (`GETPIVOTDATA`)

`GETPIVOTDATA(data_field, pivot_table, [field, item], …)` gives the value that
a pivot table shows for the items named, whichever cell it is in now. It
finds the cell by a description of the block (`src/core/pivot/block.ts`): the
items that each of its rows and columns is about.

- A pivot table of an `.xlsx` file is plain cells here, and its description is
  read from the file (`src/core/interchange/xlsx/read/pivots.ts`). The key
  `pivotBlocks` keeps it in an `.rsf` file.
- The app's own pivot table sheets are described from their settings
  (`src/core/pivot/summary-block.ts`). When somebody has changed the cells of
  such a sheet by hand, it has no description (`src/core/workbook/pivot-values.ts`).
- What the pivot table does not show, such as an item its filter leaves out, is
  `#REF!`.
- An exported `.xlsx` file has the cells and no pivot table, so the value is
  written in place of the formula there. Saving into the opened file keeps both.

## XML (`FILTERXML`)

`FILTERXML(xml, xpath)` gives the values that an XPath 1.0 expression finds in
XML text, below each other. XML and XPath are read by the app
(`src/core/formula/xpath/`), not by the browser: the core has no DOM, and what
is allowed is bounded (length and depth of the XML, parts of the expression,
elements looked at). A document type declaration is `#VALUE!`, so nothing
can be expanded or fetched. A value that reads as a number is one.

## Money and the program (`EUROCONVERT`, `INFO`)

`EUROCONVERT` uses the rates that were fixed by law when a currency became the
euro (`src/core/formula/functions/euro.ts`), so it needs no network and never
changes. `INFO` says the same on every machine: what tells systems apart would
make one workbook give two results. `"numfile"` is the number of worksheets,
and what a page is not told (`"directory"`, the memory) is `#N/A`.

## Text and Unicode

`LEN`, `LEFT`, `RIGHT`, `MID`, `REPLACE`, and the `?` wildcard count
**Unicode code points**, never UTF-16 units and never grapheme clusters:

- Not UTF-16 units, so `LEFT` can never cut an emoji in half or emit a lone
  surrogate.
- Not grapheme clusters, because segmenting those depends on the host's
  bundled Unicode tables — and a `.rsf` file must compute the same values
  on every machine (see the determinism note in
  [`../operations/security-threat-model.md`](../operations/security-threat-model.md)).

So `LEN("日本語")` is 3 and `LEN("🍎")` is 1, while a combining accent
(`e` + U+0301) counts 2 and a three-person family emoji counts 5. `TRIM`
removes surrounding whitespace and collapses runs of ordinary spaces, but
never touches a line break or an ideographic space. Text results are capped
at 32,767 characters.

`TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty],
[match_mode], [pad_with])` splits at the row delimiters first, then each
row at the column delimiters, and returns the pieces as text:

- A delimiter argument may be a range or an array naming several delimiters
  (`{",",";"}`), up to 32 in all. Where two
  match at the same position the longer is used. An empty delimiter is
  ignored, and at least one non-empty one is needed (`#VALUE!` otherwise).
- `ignore_empty` `TRUE` drops empty pieces and empty rows; `match_mode` 1
  ignores case (0, the default, matches it exactly). Rows shorter than the
  widest are padded with `pad_with`, `#N/A` unless given. `text` must be a
  single value, and a result that would exceed the dynamic-array limits is
  `#NUM!`.

`ASC` makes text half-width and `JIS` full-width, with the same table as
**Data > Clean Up Values**' width tool (`convertWidth` in
`src/core/formula/text.ts`): ASCII letters, digits, symbols and the space
against their full-width forms (U+FF01–U+FF5E and U+3000), and katakana
against the half-width katakana block, where `ｶﾞ` and `ガ` correspond.
Kanji, hiragana and every other character are kept, and the punctuation
`「」。、` stays full-width under `ASC`, as in Clean Up. The table is fixed
in the code rather than asked of the host, so the result is the same on
every machine.

`PHONETIC` gives how the text of a cell is read, from the furigana an `.xlsx`
file keeps with it (`src/core/formula/text-reading.ts`, `reading` in an `.rsf`
file). A part without furigana is itself, in the kana of the others. Text
without any comes back with its hiragana as katakana. Changing the text ends
its furigana.

`FIND` and `SEARCH` count code points as well; `SEARCH` ignores case and
knows the wildcards of the criteria. `LENB`, `LEFTB`, `RIGHTB` and `MIDB`
count bytes the way Japanese text is counted: 1 for ASCII and half-width
katakana, 2 for every other character. A character cut in half becomes a
space. `CHAR` and `CODE` use Windows-1252 on every machine, and `UNICHAR` and
`UNICODE` any character.

`VALUE`, `NUMBERVALUE`, `DATEVALUE` and `TIMEVALUE` read numbers, dates and
times written as text (`src/core/formula/text-number.ts`), full-width digits
included. A date has its year first (`2026-12-24`, `2026/12/24`,
`2026年12月24日`, `令和8年12月24日`) or its month by name (`24 December 2026`,
`24-Dec-26`; two digits stand for the years 1950 to 2049). A space may be next to a
sign of money (`$ 1,000`).
`1/2/26` is `#VALUE!`: which number is the month depends on the country.
Every place that needs a number reads text the same way.

## Rounding

`CEILING`, `FLOOR`, `MROUND`, `ROUNDUP` and `ROUNDDOWN` see a number to 15
digits, so a multiple of a decimal step stays one although it has no exact
binary form: `=ROUNDDOWN(4.35, 2)` is 4.35. `CEILING` and `FLOOR` with a
number above 0 and a step below 0 are `#NUM!`, and so is `MROUND` with two
different signs. `INT` rounds down and `TRUNC` towards 0.

## Random numbers

`RAND` and `RANDBETWEEN` are volatile, as `TODAY` is. The number comes from
the clock of the recalculation and the formula's cell
(`src/core/formula/functions/random.ts`), so everything that reads the cell
sees the same one until the workbook recalculates. They are not for
passwords or other secrets.

## Money over time

`PMT`, `PV`, `FV`, `NPER`, `RATE`, `IPMT` and `PPMT` share the usual sign
convention: money received is above 0, money paid below. `RATE`, `IRR` and
`XIRR` search for the rate; when there is none, or it is not found within a
fixed number of steps, the result is `#NUM!`.

## What typed text becomes

Text typed into a cell of a spreadsheet, or pasted from elsewhere, is read
once, when it is entered (`src/core/workbook/entered-input.ts`, called by
`src/app/state/entered.ts`). The cell then holds the plain input, so nothing
else has to know these spellings, and a number format that shows it as typed,
in the same undoable step:

| Typed                        | Input                       | Number format        |
| ---------------------------- | --------------------------- | -------------------- |
| `1 1/2`, `0 3/16`            | `1.5`, `0.1875`             | `# ?/?`, `# ??/??`   |
| `4-Dec`, `Dec 4`             | `2026/12/4` (of this year)  | `d-mmm`, `mmm d`     |
| `26/12/29` (see below)       | `2026/12/29`                | `yyyy/m/d`           |
| `12/29/26`, `12/29/2026`     | `2026/12/29`                | `m/d/yyyy`           |
| `#N/A`, `#div/0!`            | `=#N/A`, `=#DIV/0!`         | none                 |
| `1,234.5`                    | `1234.5`                    | thousands separators |
| `12.5%`                      | `0.125`                     | percentage           |
| `¥1,000`, `$5`, `€1`, `£1`   | `1000`, `5`, `1`, `1`       | currency             |
| `(1,234)`, `(¥5)`            | `-1234`, `-5`               | as above             |
| `１２３`                     | `123`                       | none                 |
| `12/24`, `12月24日`          | `2026/12/24` (of this year) | `m/d`, `m月d日`      |
| `true`, `False`              | `=TRUE`, `=FALSE`           | none                 |
| `'00123` (typed, not pasted) | `="00123"`                  | none                 |

- **The year.** A line at the field offers this year, the next and the last
  for `12/24` (`daysWithoutYear`, `src/ui/year-choice.ts`; design system
  D-86, chosen by the owner on 2026-12-24). Enter without a choice takes this
  year. Another year gets a format that shows it (`yyyy/m/d`), also when it
  is changed later at the end of the formula bar (`changeYear` in
  `src/app/commands/cell-hints.ts`). Pasted dates are of this year.
- **The order of a day of numbers.** `26/12/29` has its year first where the
  person writes it so: in the Japanese display, and in a browser whose region
  does (`yearPlace` in `src/app/state/entered.ts`). `12/29/26` and
  `12/29/2026` are read where the region puts the month first. In a region
  that writes the day first, both stay text, as `12/24` has the month first
  everywhere. The input is the whole day with its year first and the format
  shows all four digits, so a wrong guess is seen at once and the file means
  the same day everywhere. Two digits are a year from 1950 to 2049. `VALUE`
  and the other functions read neither, for a formula has to give the same
  result everywhere.
- A number format the cell has stays, except that `12%` makes any other a
  percentage, and `¥1,000` a plain number format one of currency.
- In a cell of percentages, a number from 1 up is one (12 is 12%), and the
  editors show the percentage (`editedText`).
- In a cell of text (code `@`), and after an apostrophe, what would be read
  is quoted (`="00123"`), as an import does with such text.
- **Differences on purpose.** Numbers with hyphens (`1-2`, `03-04`) and a
  number alone in brackets (`(1)`) stay text: they are addresses, part numbers
  and items of a list far more often than dates and negative amounts.
- Not read: an entry of a cell that chooses from a list, the header of a
  table, rich text, a CSV file, and what a file holds when it is opened.
- Closing an editor with the text it opened with changes nothing.
- Paste Values keeps the kind of each value: a text that would be read as a
  number is quoted.

## What the app points out

Results follow the rules other spreadsheets have, also where those are easy
to misread. The owner decided on 2026-12-24 to keep such results and to say
so on screen instead (`src/core/workbook/cell/hints.ts` finds them,
`src/ui/cell/hint.ts` shows them at the end of the formula bar for the
selected cell, `src/app/commands/cell-hints.ts` has the notices and the
steps):

- **Numbers stored as text in a summed range.** `SUM` and the like pass over
  text. The hint counts the texts `toNumber` reads as a number, date or time
  in the ranges a formula names as arguments (`SUM(A1:A9)`, the third
  argument of `SUMIF`), each cell once. It does not follow ranges inside
  other calculations (`SUM(FILTER(…))`), and it does not test the conditions
  of `SUMIFS` or the hidden rows of `SUBTOTAL`. The count runs in slices and
  only for the selected cell, or once after a formula is typed.
- **An approximate match nobody asked for**: `VLOOKUP` and `HLOOKUP` with
  three arguments, `MATCH` with two. An empty last argument (`VLOOKUP(a,b,2,)`,
  `MATCH(a,b,)`) is `FALSE` or 0 there, so those search for exact matches.
- **Texts that look like a number, date or time** (`1,234` or `2026/12/24`
  from a CSV file, `="35"`): `lookalikeAt` in `src/core/workbook/cell/types.ts`.
  Codes a number would change (`00123`, 16 digits or more), `(1)`, results of
  formulas and cells with the format `@` are left alone; keeping such a text
  as it is sets that format. See "Value types" in
  `knowledge/ui/view-formatting-and-panels.md`.
- **Numbers that do not look as typed**: zeros in front, and whole numbers
  whose last digits are lost, in cells without a number format. The cell
  keeps the typed input, so it can become text (`="00123"`) at any time.

A new hint needs a result that is right by the rules and commonly taken for
something else, and a way out. Hints never change a result by themselves.

## Dates and times

A date is a **number**, not a separate kind of value:

- Whole numbers are days and the fraction is the time of day, so `=A1+7` means
  a week later. Serial `46380` is 2026-12-24.
- The serials are those of Excel and Google Sheets from **1900-03-01** on. For
  the days before, the calendar is the one spreadsheets share: 1 is 1900-01-01,
  60 the 29 February 1900 that never was, and 0 shows as 1900-01-00
  (`src/core/formula/date.ts`).
- **Date arithmetic is UTC.** `DATE`, `YEAR`, `MONTH`, `DAY`, `DATEDIF`,
  `EDATE`, and `EOMONTH` have no timezone or DST input at all, so they return the same answer on
  every machine.
- **`TODAY()` and `NOW()` use the workbook's own timezone**, not the
  opening machine's clock. Every workbook stores an IANA timezone
  (**File > This File > Timezone…**; a new workbook defaults to the browser's local
  zone), so a `.rsf` file still computes the same `TODAY()`/`NOW()`
  wherever it is opened — the timezone travels with the file. Changing it
  recalculates the workbook immediately, is not an undoable step, and waits
  to be saved like an edit. An `.xlsx` file and a text file have no place for
  it: the app uses the new timezone until the file is closed, which the dialog
  says, and does not count the change as unsaved (`changeSetting` in
  `src/app/commands/catalog/sheet.ts`). A file saved before this setting
  existed has no stored timezone and defaults to UTC, its original
  behavior. `TODAY()`/`NOW()` are volatile: they change only when the
  workbook is edited or **Data > Recalculate** is chosen — there is
  deliberately no background recalculation timer.
- **`TEXT()` reads the number format codes of spreadsheet files**, the same
  ones a cell shows its value with: numbers (`#,##0.0#`, `00000`, `0.0%`,
  `#,##0,"K"`), scientific notation (`0.00E+00`), fractions (`# ?/?`,
  `# ?/8`), dates and times (`yyyy/m/d(aaa)`, `ggge"年"`, `h:mm AM/PM`,
  `[h]:mm`, `ss.00`), text around them, up to four sections for positive
  numbers, negative numbers, zero and text (`#,##0;(#,##0);"-";@`),
  conditions (`[>=100]`), languages (`[$-411]`) and Japanese digits
  (`[DBNum1]`). The grammar is the header of
  `src/core/formula/format-code.ts`. A code it cannot read, such as one with
  letters that mean nothing or a calendar the app does not have, gives
  `#VALUE!` rather than a guess, and so does a date before 1900. `General` has
  eleven characters for a number and rounds what does not fit, as a cell of
  other spreadsheets does: `TEXT(PI(), "General")` is 3.141592654.
- **How codes are drawn.** Numbers round from their first 15 digits, as
  `ROUND` does, so `TEXT(1.005, "0.00")` is 1.01. A minus sign shows wherever
  a section also takes numbers that are not negative; a section for negative
  numbers says itself how they look. `-0.001` with `0.00` is `-0.00`, and a
  whole number keeps the point of `#.##` (`1.`). A fraction is the closest
  one among the convergents of the number's continued fraction, so 3.14159
  with `# ??/??` is `3 1/7`. The rules were compared with LibreOffice and
  with published test data of two open-source readers of the format; they were
  not checked in Microsoft Excel.
- **`ddd`/`dddd` render in the workbook's own stored display language**
  (**File > This File > Date and Weekday Language…**; a new workbook defaults to the
  application's current menu language), not the opening machine's UI
  language, for the same reproducibility reason as the timezone above. A
  change is saved, or lost on closing, as one of the timezone is. It is
  independent of the application's own English/日本語 menu-language toggle.
  A file saved before this setting existed has no stored display language
  and defaults to English.
- `DATE` rolls month and day overflow into neighbouring months and years,
  so `DATE(2020, 3, 0)` is 29 February 2020 and `DATE(2020, 13, 1)` is
  1 January 2021. A year of 0–1899 means 1900 + year.
- `EDATE` moves a date by whole months, keeping its day of the month or
  using the target month's last day when that month is shorter: one month
  after 31 January 2024 is 29 February 2024. `EOMONTH` gives the last day
  of the month that many months away. Both drop the time of day, truncate
  the month count toward zero, and work in UTC like `DATE`.
- `WEEKDAY` and `WEEKNUM` take the usual type numbers for the first day of
  the week (1 Sunday, 2 Monday, 11 to 17); `ISOWEEKNUM`, and `WEEKNUM` with
  21, number weeks as ISO 8601 does. `WORKDAY` and `NETWORKDAYS` leave out
  Saturdays, Sundays and the holidays listed, and their `.INTL` forms other
  days off, by number or as seven digits from Monday (`"0000011"`). Text among
  the holidays that is neither a date nor a number is `#VALUE!`, so a mistyped
  date is not passed over unnoticed.
- `DATEDIF` supports `"Y"`, `"M"`, `"D"`, `"YM"`, `"YD"`, and `"MD"`. `YD`
  and `MD` advance the start date to its last anniversary on or before the
  end date, so they never return the negative values Excel's `MD` is known
  for. A reversed range or an unknown unit is an error, not a guess.
- **Dates display as their serial number** unless the cell has a date
  format: **Format > Number Format > Number Format…**'s Date kind draws the
  serial with `TEXT()`'s date codes (`yyyy/mm/dd` and seven others), and its
  Custom code kind takes any other. `TEXT()` gives the same spelling as a
  value, except that plain `ddd` and `dddd` in a cell's custom code are
  English, as they are in the spreadsheet files such codes come from.
- **A date typed into a cell is text that a date format makes a number.** The
  cell keeps what was typed (`2026-12-24`, `10:30`), and under a format of
  dates or times `typedValue` (`src/core/workbook/cell/number-format.ts`)
  gives formulas its serial, so `SUM`, `MAX`, `COUNT` and `ISNUMBER` count it.
  Without one it is text, as in an imported CSV: `=A1+7` still reads it, a
  function over a range passes over it. This is the only way a format changes
  what formulas read, so `setCellStyleOn` drops the results that read the cell
  when it does (`readsOtherwise`). A format has to show the date the text
  names, or the time of a date with one, and a time alone stays text under a
  format that shows the day.
- **Entering a date gives the cell its format**
  (`src/core/workbook/entered-format.ts`), in the same undoable step. Text
  typed, pasted or filled into a cell without a number format gets the date
  format that draws it exactly as it was typed; when there is none
  (`2026/1/05`), or the text is a year and a month with a hyphen (`2026-12`),
  it stays text. A format the cell has stays, except one of dates that cannot
  show what was typed. A formula gets the format of the dates it works on
  (`=A1+7`, `=MAX(A1:A9)`, `=IF(A1="","",A1+7)`) or a plain one (`=TODAY()`,
  `=DATE(…)`); `=SUM` over times gets `[h]:mm`, two dates apart are a plain
  number of days, and a formula that fills several cells gets none. What tells
  is the formula, never its result. The header cells of a table stay text, and
  nothing is formatted when a file is opened.
- **A day without a year is one of this year** when it is typed or pasted
  (`12/24`, `12月24日`): the cell gets `2026/12/24` and a format that shows it
  as typed. See "What typed text becomes" below.
- **A date that is only passed on keeps its spelling.** The number of a typed
  date carries its text (`written` in `FormulaValue`), so `=A1` or
  `=SORT(A1:A9)` shows `2026-12-24` in cells without a number format. Any
  calculation drops it, and `&` joins the serial, as other spreadsheets do.
