// SPDX-License-Identifier: MIT
/**
 * A row or a column that lookups search, with what was found out about it so
 * far. A lookup filled down a table searches the same cells in every row, and
 * going through all of them each time takes the square of the rows.
 */
import { ColumnGrid, columnOf, valueIn } from '../column-grid';
import {
  type ColumnData,
  compareValues,
  foldCase,
  type FormulaValue,
  KIND_BOOLEAN,
  KIND_ERROR,
  KIND_NUMBER,
  KIND_STRING,
  type ValueGrid,
} from '../value';

type Type = FormulaValue['type'];

function typeOf(kind: number): Type {
  switch (kind) {
    case KIND_NUMBER:
      return 'number';
    case KIND_STRING:
      return 'string';
    case KIND_BOOLEAN:
      return 'boolean';
    case KIND_ERROR:
      return 'error';
    default:
      return 'empty';
  }
}

/** The values of one type in order, equal ones by their place. */
interface Ordered {
  readonly places: readonly number[];
  readonly values: readonly FormulaValue[];
}

/** What equal values have in common (see `valuesEqual`), or null for an error, which equals nothing. */
function keyOf(value: FormulaValue): number | string | boolean | null {
  switch (value.type) {
    case 'number':
    case 'boolean':
      return value.value;
    case 'string':
      return foldCase(value.value);
    case 'empty':
      return '';
    case 'error':
      return null;
  }
}

export class SearchedLine {
  readonly length: number;
  /** The place of each value, by its key: four of them, of the first or the last of equal ones, with blanks or without. */
  private readonly places: Array<Map<number | string | boolean, number> | undefined> = [];
  private readonly following = new Map<Type, Int32Array>();
  private readonly ordered = new Map<Type, Ordered>();
  private searched = false;

  constructor(
    grid: ValueGrid,
    readonly vertical: boolean,
    private readonly column: ColumnData | null,
  ) {
    this.length = vertical ? grid.rows : grid.cols;
    if (column) {
      this.at = (place) => valueIn(column, place);
    } else {
      const { cells } = grid;
      this.at = vertical ? (place) => cells[place][0] : (place) => cells[0][place];
    }
  }

  readonly at: (place: number) => FormulaValue;

  private typeAt(place: number): Type {
    const { column } = this;
    return column ? typeOf(column.kinds[column.offset + place]) : this.at(place).type;
  }

  /**
   * The first place, or with `last` the last, of a value equal to `needle`,
   * or -1. An error equals nothing, and an empty cell is only found with
   * `blanks`.
   */
  equal(needle: FormulaValue, last: boolean, blanks: boolean): number {
    const key = keyOf(needle);
    if (key === null) {
      return -1;
    }
    // An array made for one search is not worth an index.
    if (!this.searched) {
      this.searched = true;
      return this.scan(last, (place) => this.keyAt(place, blanks) === key);
    }
    const which = Number(last) * 2 + Number(blanks);
    let places = this.places[which];
    if (!places) {
      places = new Map();
      for (let place = 0; place < this.length; place++) {
        const known = this.keyAt(place, blanks);
        if (known !== null && (last || !places.has(known))) {
          places.set(known, place);
        }
      }
      this.places[which] = places;
    }
    return places.get(key) ?? -1;
  }

  /** The first place for which `test` holds, or with `last` the last; -1 when there is none. */
  scan(last: boolean, test: (place: number) => boolean): number {
    const step = last ? -1 : 1;
    for (let place = last ? this.length - 1 : 0; place >= 0 && place < this.length; place += step) {
      if (test(place)) {
        return place;
      }
    }
    return -1;
  }

  private keyAt(place: number, blanks: boolean): number | string | boolean | null {
    const { column } = this;
    if (column && column.kinds[column.offset + place] === KIND_NUMBER) {
      return column.nums[column.offset + place];
    }
    const value = this.at(place);
    return value.type === 'empty' && !blanks ? null : keyOf(value);
  }

  /** The first place from `from` on that holds a value of `type`, or the length when none does. */
  nextOf(type: Type, from: number): number {
    const { length } = this;
    if (from >= length || this.typeAt(from) === type) {
      return from;
    }
    let following = this.following.get(type);
    if (!following) {
      following = new Int32Array(length + 1);
      following[length] = length;
      for (let place = length - 1; place >= 0; place--) {
        following[place] = this.typeAt(place) === type ? place : following[place + 1];
      }
      this.following.set(type, following);
    }
    return following[from];
  }

  /**
   * The place of the value closest to `needle` among those of its type above
   * it (`direction` 1) or below it (-1), in any order; -1 when there is none.
   * Of equal ones the first is taken, or the last with `last`.
   */
  nearest(needle: FormulaValue, direction: 1 | -1, last: boolean): number {
    const { places, values } = this.inOrder(needle.type);
    /** How many of the values come before `value`, or with `orEqual` are equal to it. */
    const before = (value: FormulaValue, orEqual: boolean): number => {
      let [low, high] = [0, values.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        const order = compareValues(values[middle], value);
        if (order < 0 || (orEqual && order === 0)) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      return low;
    };
    // Next to the needle is the first of its equals above, and the last of them below.
    const at = direction === 1 ? before(needle, true) : before(needle, false) - 1;
    if (at < 0 || at >= values.length) {
      return -1;
    }
    if (direction === 1) {
      return places[last ? before(values[at], true) - 1 : at];
    }
    return places[last ? at : before(values[at], false)];
  }

  private inOrder(type: Type): Ordered {
    let ordered = this.ordered.get(type);
    if (!ordered) {
      const found: Array<{ place: number; value: FormulaValue }> = [];
      for (let place = 0; place < this.length; place++) {
        if (this.typeAt(place) === type) {
          found.push({ place, value: this.at(place) });
        }
      }
      found.sort((a, b) => compareValues(a.value, b.value) || a.place - b.place);
      ordered = { places: found.map(({ place }) => place), values: found.map(({ value }) => value) };
      this.ordered.set(type, ordered);
    }
    return ordered;
  }
}

/**
 * The lines read so far, by the grid they are of. A range is another grid
 * once one of its cells may have changed (see `range-grid.ts`), so nothing
 * here has to be taken back.
 */
const columns = new WeakMap<ValueGrid, SearchedLine>();
const rows = new WeakMap<ValueGrid, SearchedLine>();

/** The first column of a grid, or its first row. */
export function lineOf(grid: ValueGrid, vertical: boolean): SearchedLine {
  const known = vertical ? columns : rows;
  let line = known.get(grid);
  if (!line) {
    const column = vertical ? columnOf(grid) : null;
    line = new SearchedLine(grid, vertical, column);
    // A column without notes has a cell in it that is still being worked out.
    if (!column || column.notes || grid instanceof ColumnGrid) {
      known.set(grid, line);
    }
  }
  return line;
}

/** A grid that is a single row or column as a line; null for any other. */
export function onlyLineOf(grid: ValueGrid): SearchedLine | null {
  return grid.cols === 1 || grid.rows === 1 ? lineOf(grid, grid.cols === 1) : null;
}
