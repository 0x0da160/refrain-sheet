// SPDX-License-Identifier: MIT
/**
 * Lookup and reference functions and their exact/approximate matchers.
 */
import { compileWildcard, matchWildcard, unescapeWildcard } from '../criteria';
import { coerceToText, compareValues, type FormulaValue, makeGrid, numberValue, textValue } from '../value';
import {
  cellIn,
  gridOf,
  gridOrScalar,
  NA_ERR,
  numberOf,
  optionalBoolean,
  optionalNumber,
  REF_ERR,
  scannedGrid,
  VALUE_ERR,
} from './helpers';
import { type FnArg, type FnContext, functionGroup, type FunctionDef } from './contract';
import { findByPattern } from './patterns';
import { lineOf, onlyLineOf, type SearchedLine } from './searched-line';

const { defs, def } = functionGroup();

// ---------------------------------------------------------------------------
// Lookup helpers
// ---------------------------------------------------------------------------

/**
 * The place of the first value equal to `needle`, or of the last with
 * `reverse`, or -1. A text with `*`, `?` or `~` finds the texts it stands for;
 * an empty cell is only found with `blanks`.
 */
function findExact(line: SearchedLine, needle: FormulaValue, reverse = false, blanks = false): number {
  const pattern = needle.type === 'string' ? compileWildcard(needle.value) : null;
  if (!pattern) {
    const plain = needle.type === 'string' ? textValue(unescapeWildcard(needle.value)) : needle;
    return line.equal(plain, reverse, blanks);
  }
  return line.scan(reverse, (place) => {
    const value = line.at(place);
    return value.type === 'string' && matchWildcard(pattern, value.value);
  });
}

/**
 * Approximate lookup: the last value that does not exceed `needle` in an
 * **ascending** list (`direction` 1), or that is not below it in a
 * **descending** one (-1), found by halving. Values of another kind than the
 * needle are passed over: the next one of its kind stands in for them.
 *
 * On a list that is not sorted this gives some value that depends on the
 * order, always the same one. Halving is what the workbooks that rely on it
 * expect: `LOOKUP(2, 1/(A1:A9="x"), B1:B9)` is the last match, and a search
 * for a number above all others ends at the last number, sorted or not.
 */
function findApproximate(line: SearchedLine, needle: FormulaValue, direction: 1 | -1): number {
  let best = -1;
  let low = 0;
  let high = line.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const at = line.nextOf(needle.type, middle);
    if (at <= high && compareValues(line.at(at), needle) * direction <= 0) {
      best = at;
      low = at + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

// ----- Priority B: lookup and reference -----

/** What an older lookup function looks for: an empty cell stands for 0. */
function wanted(arg: FnArg): FormulaValue {
  const needle = arg.value();
  return needle.type === 'empty' ? numberValue(0) : needle;
}

/**
 * How `XLOOKUP` and `XMATCH` compare (0 exact, 2 wildcards, 3 a regular
 * expression, -1 or 1 the next below or above) and search: from the start (1)
 * or the end (-1), or by halving a list sorted up (2) or down (-2).
 */
interface SearchModes {
  readonly match: number;
  readonly search: number;
}

/** The match mode at `index` of `args` and the search mode after it. There is no halving with wildcards and patterns. */
function searchModes(
  args: readonly FnArg[],
  index: number,
): ({ ok: true } & SearchModes) | { ok: false; error: FormulaValue } {
  const match = optionalNumber(args, index, 0);
  if (!match.ok) {
    return match;
  }
  const search = optionalNumber(args, index + 1, 1);
  if (!search.ok) {
    return search;
  }
  const [matchMode, searchMode] = [Math.trunc(match.n), Math.trunc(search.n)];
  return [-1, 0, 1, 2, 3].includes(matchMode) &&
    [-2, -1, 1, 2].includes(searchMode) &&
    !(matchMode >= 2 && Math.abs(searchMode) === 2)
    ? { ok: true, match: matchMode, search: searchMode }
    : { ok: false, error: VALUE_ERR };
}

/** The 0-based place of `needle` in one row or column, or -1; an error when it cannot be looked for. */
function findInLine(
  line: SearchedLine,
  needle: FormulaValue,
  { match, search }: SearchModes,
  ctx: FnContext,
): number | FormulaValue {
  if (Math.abs(search) === 2) {
    return findByHalving(line, needle, match, search === 2 ? 1 : -1);
  }
  const reverse = search === -1;
  if (match === 2) {
    return findExact(line, needle, reverse, true);
  }
  if (match === 3) {
    return findByPattern(line, coerceToText(needle) ?? '', reverse, ctx);
  }
  const exact = line.equal(needle, reverse, true);
  return exact >= 0 || match === 0 ? exact : line.nearest(needle, match === 1 ? 1 : -1, reverse);
}

/** The place of `needle` in a list sorted up (`direction` 1) or down (-1), or of the next one below or above it. */
function findByHalving(line: SearchedLine, needle: FormulaValue, match: number, direction: 1 | -1): number {
  const before = findApproximate(line, needle, direction);
  if (before >= 0 && compareValues(line.at(before), needle) === 0) {
    return before;
  }
  if (match === 0 || match === -direction) {
    return match === 0 ? -1 : before;
  }
  const after = line.nextOf(needle.type, before + 1);
  return after < line.length ? after : -1;
}

def({
  name: 'XLOOKUP',
  minArgs: 3,
  maxArgs: 6,
  signature: 'XLOOKUP(lookup, lookup_array, return_array, [if_not_found], [match_mode], [search_mode])',
  example: '=XLOOKUP(A1, B1:B10, C1:C10, "none")',
  category: 'lookup',
  perCell: (i) => i === 0,
  dynamic: true,
  call: (args, ctx) => {
    const needle = args[0].value();
    if (needle.type === 'error') {
      return needle;
    }
    const lookupGrid = scannedGrid(args[1]);
    if (!lookupGrid.ok) {
      return lookupGrid.error;
    }
    const returnGrid = scannedGrid(args[2]);
    if (!returnGrid.ok) {
      return returnGrid.error;
    }
    const line = onlyLineOf(lookupGrid.grid);
    if (!line) {
      return VALUE_ERR; // lookup_array must be a single row or column
    }
    const modes = searchModes(args, 4);
    if (!modes.ok) {
      return modes.error;
    }
    // The return array must line up with the lookup array along the search
    // axis; the other axis may be wider, which is what lets XLOOKUP return a
    // whole record as a spilled array.
    const along = line.vertical ? returnGrid.grid.rows : returnGrid.grid.cols;
    if (along !== line.length) {
      return VALUE_ERR;
    }
    const index = findInLine(line, needle, modes, ctx);
    if (typeof index !== 'number') {
      return index;
    }
    if (index < 0) {
      return args.length > 3 && !args[3].isOmitted() ? args[3].value() : NA_ERR;
    }
    if (returnGrid.grid.cols === 1 && line.vertical) {
      return cellIn(returnGrid.grid, index, 0);
    }
    const cells = line.vertical
      ? [returnGrid.grid.cells[index].slice()]
      : returnGrid.grid.cells.map((row) => [row[index]]);
    return gridOrScalar(makeGrid(cells));
  },
});

for (const name of ['VLOOKUP', 'HLOOKUP'] as const) {
  const vertical = name === 'VLOOKUP';
  def({
    name,
    minArgs: 3,
    maxArgs: 4,
    signature: `${name}(lookup, table, ${vertical ? 'col' : 'row'}_index, [range_lookup])`,
    example: vertical ? '=VLOOKUP(A1, B1:D10, 3, FALSE)' : '=HLOOKUP(A1, B1:J3, 2, FALSE)',
    category: 'lookup',
    perCell: (i) => i === 0 || i === 2,
    call: (args) => {
      const needle = wanted(args[0]);
      if (needle.type === 'error') {
        return needle;
      }
      const table = gridOf(args[1]);
      if (!table.ok) {
        return table.error;
      }
      const indexArg = numberOf(args[2]);
      if (!indexArg.ok) {
        return indexArg.error;
      }
      const { rows, cols, cells } = table.grid;
      const line = Math.trunc(indexArg.n);
      if (line < 1) {
        return VALUE_ERR;
      }
      if (line > (vertical ? cols : rows)) {
        return REF_ERR;
      }
      // Approximate is the default, matching conventional spreadsheets; `VLOOKUP(a,b,2,)` is exact.
      const approximateArg = optionalBoolean(args, 3, true, false);
      if (!approximateArg.ok) {
        return approximateArg.error;
      }
      const approximate = approximateArg.b;
      const first = lineOf(table.grid, vertical);
      const index = approximate ? findApproximate(first, needle, 1) : findExact(first, needle);
      if (index < 0) {
        return NA_ERR;
      }
      return vertical ? cells[index][line - 1] : cells[line - 1][index];
    },
  });
}

def({
  name: 'MATCH',
  minArgs: 2,
  maxArgs: 3,
  signature: 'MATCH(lookup, lookup_array, [match_type])',
  example: '=MATCH(A1, B1:B10, 0)',
  category: 'lookup',
  perCell: (i) => i === 0,
  call: (args) => {
    const needle = wanted(args[0]);
    if (needle.type === 'error') {
      return needle;
    }
    const g = scannedGrid(args[1]);
    if (!g.ok) {
      return g.error;
    }
    const line = onlyLineOf(g.grid);
    if (!line) {
      return VALUE_ERR;
    }
    const matchTypeArg = optionalNumber(args, 2, 1, 0);
    if (!matchTypeArg.ok) {
      return matchTypeArg.error;
    }
    const matchType = Math.trunc(matchTypeArg.n);
    if (matchType !== 0 && matchType !== 1 && matchType !== -1) {
      return VALUE_ERR;
    }
    const index =
      matchType === 0 ? findExact(line, needle) : findApproximate(line, needle, matchType === 1 ? 1 : -1);
    return index < 0 ? NA_ERR : numberValue(index + 1);
  },
});

def({
  name: 'XMATCH',
  minArgs: 2,
  maxArgs: 4,
  signature: 'XMATCH(lookup, lookup_array, [match_mode], [search_mode])',
  example: '=XMATCH(A1, B1:B10)',
  category: 'lookup',
  perCell: (i) => i === 0,
  call: (args, ctx) => {
    const needle = args[0].value();
    if (needle.type === 'error') {
      return needle;
    }
    const g = scannedGrid(args[1]);
    if (!g.ok) {
      return g.error;
    }
    const line = onlyLineOf(g.grid);
    if (!line) {
      return VALUE_ERR;
    }
    const modes = searchModes(args, 2);
    if (!modes.ok) {
      return modes.error;
    }
    const index = findInLine(line, needle, modes, ctx);
    if (typeof index !== 'number') {
      return index;
    }
    return index < 0 ? NA_ERR : numberValue(index + 1);
  },
});

def({
  name: 'LOOKUP',
  minArgs: 2,
  maxArgs: 3,
  signature: 'LOOKUP(lookup, lookup_vector, [result_vector])',
  example: '=LOOKUP(A1, B1:B10, C1:C10)',
  category: 'lookup',
  perCell: (i) => i === 0,
  call: (args) => {
    const needle = wanted(args[0]);
    if (needle.type === 'error') {
      return needle;
    }
    const searched = scannedGrid(args[1]);
    if (!searched.ok) {
      return searched.error;
    }
    const results = args.length > 2 && !args[2].isOmitted() ? scannedGrid(args[2]) : searched;
    if (!results.ok) {
      return results.error;
    }
    // A block is searched along its longer side, and gives its last row or
    // column when no other range is given for the results.
    const { rows, cols } = searched.grid;
    const across = cols > rows;
    const index = findApproximate(lineOf(searched.grid, !across), needle, 1);
    if (index < 0) {
      return NA_ERR;
    }
    if (results === searched) {
      return across ? cellIn(searched.grid, rows - 1, index) : cellIn(searched.grid, index, cols - 1);
    }
    const { grid } = results;
    const place = grid.cols === 1 ? [index, 0] : [0, index];
    return (grid.cols === 1 || grid.rows === 1) && index < grid.rows * grid.cols
      ? cellIn(grid, place[0], place[1])
      : NA_ERR;
  },
});

export const LOOKUP_FUNCTIONS: readonly FunctionDef[] = defs;
