// SPDX-License-Identifier: MIT
/**
 * Lookup and reference functions and their exact/approximate matchers.
 */
import { compileWildcard, matchWildcard, unescapeWildcard } from '../criteria';
import {
  compareValues,
  equalityKey,
  type FormulaValue,
  makeGrid,
  numberValue,
  textValue,
  type ValueGrid,
  valuesEqual,
} from '../value';
import {
  gridOf,
  gridOrScalar,
  NA_ERR,
  numberOf,
  optionalBoolean,
  optionalNumber,
  REF_ERR,
  VALUE_ERR,
  vectorOf,
} from './helpers';
import { type FnArg, functionGroup, type FunctionDef } from './contract';

const { defs, def } = functionGroup();

// ---------------------------------------------------------------------------
// Lookup helpers
// ---------------------------------------------------------------------------

/**
 * Find `needle` in `hay` using exact matching. `wildcards` enables `*` / `?`
 * against text values. Returns the 0-based index or -1.
 */
function findExact(
  hay: readonly FormulaValue[],
  needle: FormulaValue,
  wildcards: boolean,
  reverse: boolean,
): number {
  const pattern = wildcards && needle.type === 'string' ? compileWildcard(needle.value) : null;
  const literal =
    wildcards && needle.type === 'string' && pattern === null
      ? textValue(unescapeWildcard(needle.value))
      : needle;
  const test = (v: FormulaValue): boolean => {
    if (pattern) {
      return v.type === 'string' && matchWildcard(pattern, v.value);
    }
    return valuesEqual(v, literal);
  };
  if (reverse) {
    for (let i = hay.length - 1; i >= 0; i--) {
      if (test(hay[i])) {
        return i;
      }
    }
    return -1;
  }
  for (let i = 0; i < hay.length; i++) {
    if (test(hay[i])) {
      return i;
    }
  }
  return -1;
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
function findApproximate(hay: readonly FormulaValue[], needle: FormulaValue, direction: 1 | -1): number {
  let best = -1;
  let low = 0;
  let high = hay.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    let at = middle;
    while (at <= high && hay[at].type !== needle.type) {
      at++;
    }
    if (at <= high && compareValues(hay[at], needle) * direction <= 0) {
      best = at;
      low = at + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

/**
 * True when `needle` would take `findExact`'s wildcard path (a string
 * containing `*`, `?`, or `~`). VLOOKUP and MATCH always search with
 * `wildcards: true`, but a needle without those characters is an ordinary
 * exact match under the hood (see `findExact`'s `pattern`/`literal` split) —
 * `findExactIndexed` below only handles that ordinary case; a genuine
 * wildcard search still needs `findExact`'s linear scan.
 */
function isWildcardNeedle(needle: FormulaValue): boolean {
  return needle.type === 'string' && compileWildcard(needle.value) !== null;
}

/**
 * Cached exact-match index for VLOOKUP/MATCH/XLOOKUP's non-wildcard search
 * path, keyed by the shared {@link ValueGrid} that `rangeGridCaches` in
 * `evaluator.ts` already hands out for a given range while its cells hold
 * what the grid read. Building the index costs one pass over the
 * lookup column; every subsequent formula cell that searches the *same*
 * range then does an O(1)-average map lookup instead of its own O(n) linear
 * scan. A `WeakMap` keyed on the grid drops the index for free once a
 * mutation retires that grid (the workbook retires a range's grid when a
 * change can have touched one of its cells — see `dropCachedRanges` and
 * `RecalcEngine`), so no explicit invalidation is
 * needed. This is what fixes the "VLOOKUP table shared by 2,000 formula
 * cells" cost measured in `bench/perf.bench.ts`.
 */
const exactIndexCache = new WeakMap<ValueGrid, Map<string, Map<string, number[]>>>();

/**
 * The cached index for one (grid, selector) pair, building it on first use.
 * `selector` distinguishes the different vectors a grid can be searched
 * along (e.g. VLOOKUP's first column vs. a MATCH/XLOOKUP vector), since one
 * grid object can back more than one kind of search. Indices are grouped by
 * {@link equalityKey} — the same equivalence classes `valuesEqual` uses
 * elsewhere (UNIQUE, MODE.SNGL) — so a bucket holds every position, in scan
 * order, that a linear `valuesEqual` scan would call a match; entries with no
 * key (errors) are skipped, matching `valuesEqual`'s "error never matches"
 * rule. Only XLOOKUP and XMATCH (`blanks`) find an empty cell.
 */
function exactIndexFor(
  grid: ValueGrid,
  selector: string,
  count: number,
  at: (i: number) => FormulaValue,
  blanks: boolean,
): Map<string, number[]> {
  let bySelector = exactIndexCache.get(grid);
  if (!bySelector) {
    bySelector = new Map();
    exactIndexCache.set(grid, bySelector);
  }
  let index = bySelector.get(selector);
  if (!index) {
    index = new Map();
    for (let i = 0; i < count; i++) {
      const value = at(i);
      const key = value.type === 'empty' && !blanks ? null : equalityKey(value);
      if (key === null) {
        continue;
      }
      const bucket = index.get(key);
      if (bucket) {
        bucket.push(i);
      } else {
        index.set(key, [i]);
      }
    }
    bySelector.set(selector, index);
  }
  return index;
}

/**
 * Indexed equivalent of `findExact(hay, needle, false, reverse)`: forward
 * returns the first match, `reverse` the last — exactly `findExact`'s
 * contract, just without rescanning `hay` on every call. Only valid for a
 * non-wildcard needle; callers must route a wildcard needle to `findExact`
 * instead (see `isWildcardNeedle`).
 */
function findExactIndexed(
  grid: ValueGrid,
  selector: string,
  count: number,
  at: (i: number) => FormulaValue,
  needle: FormulaValue,
  reverse: boolean,
  blanks = false,
): number {
  const key = equalityKey(needle);
  if (key === null) {
    return -1;
  }
  const bucket = exactIndexFor(grid, selector, count, at, blanks).get(key);
  if (!bucket || bucket.length === 0) {
    return -1;
  }
  return reverse ? bucket[bucket.length - 1] : bucket[0];
}

// ----- Priority B: lookup and reference -----

/** What an older lookup function looks for: an empty cell stands for 0. */
function wanted(arg: FnArg): FormulaValue {
  const needle = arg.value();
  return needle.type === 'empty' ? numberValue(0) : needle;
}

/**
 * How `XLOOKUP` and `XMATCH` compare (0 exact, 2 wildcards, -1 or 1 the next
 * below or above) and search: from the start (1) or the end (-1), or by
 * halving a list sorted up (2) or down (-2).
 */
interface SearchModes {
  readonly match: number;
  readonly search: number;
}

/** The match mode at `index` of `args` and the search mode after it. There is no halving with wildcards. */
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
  return [-1, 0, 1, 2].includes(matchMode) &&
    [-2, -1, 1, 2].includes(searchMode) &&
    !(matchMode === 2 && Math.abs(searchMode) === 2)
    ? { ok: true, match: matchMode, search: searchMode }
    : { ok: false, error: VALUE_ERR };
}

/** The 0-based place of `needle` in one row or column, or -1. */
function findInVector(
  grid: ValueGrid,
  { values, vertical }: { values: readonly FormulaValue[]; vertical: boolean },
  needle: FormulaValue,
  { match, search }: SearchModes,
): number {
  if (Math.abs(search) === 2) {
    return findByHalving(values, needle, match, search === 2 ? 1 : -1);
  }
  const reverse = search === -1;
  if (match === 2) {
    // Wildcard mode still needs `findExact`'s linear scan; the plain exact
    // one never compiles a wildcard pattern, so it always qualifies for the
    // cached index (see `findExactIndexed`).
    return findExact(values, needle, true, reverse);
  }
  const selector = vertical ? 'xlookup:col0' : 'xlookup:row0';
  const exact = findExactIndexed(grid, selector, values.length, (i) => values[i], needle, reverse, true);
  return exact >= 0 || match === 0 ? exact : findNearest(values, needle, match === 1 ? 1 : -1, reverse);
}

/** The place of `needle` in a list sorted up (`direction` 1) or down (-1), or of the next one below or above it. */
function findByHalving(
  values: readonly FormulaValue[],
  needle: FormulaValue,
  match: number,
  direction: 1 | -1,
): number {
  const before = findApproximate(values, needle, direction);
  if (before >= 0 && compareValues(values[before], needle) === 0) {
    return before;
  }
  if (match === 0 || match === -direction) {
    return match === 0 ? -1 : before;
  }
  const after = values.findIndex((value, i) => i > before && value.type === needle.type);
  return after;
}

/**
 * The place of the value closest to `needle` among those above it
 * (`direction` 1) or below it (-1), in any order; -1 when there is none. Of
 * equal ones the first is taken, or the last with `reverse`.
 */
function findNearest(
  values: readonly FormulaValue[],
  needle: FormulaValue,
  direction: 1 | -1,
  reverse: boolean,
): number {
  let best = -1;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v.type !== needle.type || compareValues(v, needle) * direction <= 0) {
      continue;
    }
    const closer = best === -1 ? -1 : compareValues(v, values[best]) * direction;
    if (closer < 0 || (closer === 0 && reverse)) {
      best = i;
    }
  }
  return best;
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
  call: (args) => {
    const needle = args[0].value();
    if (needle.type === 'error') {
      return needle;
    }
    const lookupGrid = gridOf(args[1]);
    if (!lookupGrid.ok) {
      return lookupGrid.error;
    }
    const returnGrid = gridOf(args[2]);
    if (!returnGrid.ok) {
      return returnGrid.error;
    }
    const vector = vectorOf(lookupGrid.grid);
    if (!vector) {
      return VALUE_ERR; // lookup_array must be a single row or column
    }
    const modes = searchModes(args, 4);
    if (!modes.ok) {
      return modes.error;
    }
    // The return array must line up with the lookup array along the search
    // axis; the other axis may be wider, which is what lets XLOOKUP return a
    // whole record as a spilled array.
    const along = vector.vertical ? returnGrid.grid.rows : returnGrid.grid.cols;
    if (along !== vector.values.length) {
      return VALUE_ERR;
    }
    const index = findInVector(lookupGrid.grid, vector, needle, modes);
    if (index < 0) {
      return args.length > 3 && !args[3].isOmitted() ? args[3].value() : NA_ERR;
    }
    const cells = vector.vertical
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
      const count = vertical ? rows : cols;
      const first = (i: number): FormulaValue => (vertical ? cells[i][0] : cells[0][i]);
      // The exact, non-wildcard case (the common one — approximate defaults to
      // true, but FALSE range_lookup is the idiomatic exact-match call) never
      // needs a copy of the first column or row at all: the cached index reads
      // the table's grid directly, so a table shared by many lookups builds
      // its index once instead of paying a copy *and* a scan per cell.
      let index: number;
      if (approximate || isWildcardNeedle(needle)) {
        const searched = Array.from({ length: count }, (_v, i) => first(i));
        index = approximate ? findApproximate(searched, needle, 1) : findExact(searched, needle, true, false);
      } else {
        index = findExactIndexed(
          table.grid,
          vertical ? 'vlookup:col0' : 'hlookup:row0',
          count,
          first,
          needle,
          false,
        );
      }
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
    const g = gridOf(args[1]);
    if (!g.ok) {
      return g.error;
    }
    const vector = vectorOf(g.grid);
    if (!vector) {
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
      matchType !== 0
        ? findApproximate(vector.values, needle, matchType === 1 ? 1 : -1)
        : isWildcardNeedle(needle)
          ? findExact(vector.values, needle, true, false)
          : findExactIndexed(
              g.grid,
              vector.vertical ? 'match:col0' : 'match:row0',
              vector.values.length,
              (i) => vector.values[i],
              needle,
              false,
            );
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
  call: (args) => {
    const needle = args[0].value();
    if (needle.type === 'error') {
      return needle;
    }
    const g = gridOf(args[1]);
    if (!g.ok) {
      return g.error;
    }
    const vector = vectorOf(g.grid);
    if (!vector) {
      return VALUE_ERR;
    }
    const modes = searchModes(args, 2);
    if (!modes.ok) {
      return modes.error;
    }
    const index = findInVector(g.grid, vector, needle, modes);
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
    const searched = gridOf(args[1]);
    if (!searched.ok) {
      return searched.error;
    }
    const results = args.length > 2 && !args[2].isOmitted() ? gridOf(args[2]) : searched;
    if (!results.ok) {
      return results.error;
    }
    // A block is searched along its longer side, and gives its last row or
    // column when no other range is given for the results.
    const { rows, cols, cells } = searched.grid;
    const across = cols > rows;
    const keys = across ? cells[0] : cells.map((line) => line[0]);
    const index = findApproximate(keys, needle, 1);
    if (index < 0) {
      return NA_ERR;
    }
    if (results === searched) {
      return across ? cells[rows - 1][index] : cells[index][cols - 1];
    }
    const vector = vectorOf(results.grid);
    return vector ? (vector.values[index] ?? NA_ERR) : NA_ERR;
  },
});

export const LOOKUP_FUNCTIONS: readonly FunctionDef[] = defs;
