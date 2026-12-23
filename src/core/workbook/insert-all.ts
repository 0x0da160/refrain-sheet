// SPDX-License-Identifier: MIT
/** How many arguments one call is given; the engines allow some more than 100,000. */
const MAX_ARGUMENTS = 50_000;

/** Insert `items` into `list` at `at`, however many there are. */
export function insertAll<T>(list: T[], at: number, items: readonly T[]): void {
  for (let from = 0; from < items.length; from += MAX_ARGUMENTS) {
    list.splice(at + from, 0, ...items.slice(from, from + MAX_ARGUMENTS));
  }
}
