// SPDX-License-Identifier: MIT
/** Which of two files is the earlier one, so it can stand on the left. */

export interface DatedFile {
  name: string;
  /** Milliseconds, or null when unknown. A browser that does not know it gives the present time. */
  lastModified: number | null;
}

/** What the order was decided by. */
export type OrderReason = 'copyNumber' | 'numberInName' | 'wordInName' | 'modified';

/** `report (2)`: the number a download or a copy gets. */
const COPY_NUMBER = / ?\((\d{1,6})\)$/;
const EARLIER_WORD = /旧|(^|[_\- ])(old|before|orig|original|backup|bak)([_\- .]|$)|変更前|修正前/i;
const LATER_WORD = /新|(^|[_\- ])(new|after|latest)([_\- .]|$)|変更後|修正後/i;

const stem = (name: string): string => name.replace(/\.[^.]*$/, '').normalize('NFKC');

/** Below zero when `a` is the earlier of the two; without a reason when nothing tells them apart. */
function difference(a: DatedFile, b: DatedFile): [number, OrderReason | null] {
  const left = stem(a.name);
  const right = stem(b.name);
  if (left !== right) {
    const copyOf = (name: string): number => Number(COPY_NUMBER.exec(name)?.[1] ?? 0);
    if (left.replace(COPY_NUMBER, '') === right.replace(COPY_NUMBER, '')) {
      return [copyOf(left) - copyOf(right), 'copyNumber'];
    }
    const shape = (name: string): string => name.replace(/\d+/g, '#');
    if (shape(left) === shape(right)) {
      const x = left.match(/\d+/g) ?? [];
      const y = right.match(/\d+/g) ?? [];
      const at = x.findIndex((digits, i) => Number(digits) !== Number(y[i]));
      if (at >= 0) {
        return [Number(x[at]) - Number(y[at]), 'numberInName'];
      }
    }
    const word = (name: string): number => (EARLIER_WORD.test(name) ? -1 : LATER_WORD.test(name) ? 1 : 0);
    if (word(left) !== word(right)) {
      return [word(left) - word(right), 'wordInName'];
    }
  }
  const apart = a.lastModified !== null && b.lastModified !== null ? a.lastModified - b.lastModified : 0;
  // Files copied together differ by less than this, in no order that means anything.
  return Math.abs(apart) > 2000 ? [apart, 'modified'] : [0, null];
}

/** Whether `b` comes before `a`, and what says so. */
export function decideOrder(a: DatedFile, b: DatedFile): { swap: boolean; reason: OrderReason | null } {
  const [by, reason] = difference(a, b);
  return { swap: by > 0, reason };
}
