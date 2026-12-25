// SPDX-License-Identifier: MIT

/** How many numbers of a list in order are below `n`, or with `orEqual` not above it. */
export function countBelow(ordered: ArrayLike<number>, n: number, orEqual: boolean): number {
  let [low, high] = [0, ordered.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ordered[middle] < n || (orEqual && ordered[middle] === n)) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
