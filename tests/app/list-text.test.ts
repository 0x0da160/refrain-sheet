// SPDX-License-Identifier: MIT
/** Several names in one line, set apart as each language does it. */
import { afterEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale } from '../../src/app/i18n';
import { joinList, joinNames } from '../../src/app/list-text';

describe('a list in one line', () => {
  const locale = getLocale();
  afterEach(() => setLocale(locale));

  it.each([
    ['en', 'A1, B2', 'A1, B2, and 3 more', '"a.csv"', '"a.csv", "b, c.csv", and 1 more'],
    ['ja', 'A1、B2', 'A1、B2、ほか 3 件', '「a.csv」', '「a.csv」、「b, c.csv」、ほか 1 件'],
  ] as const)('%s: sets them apart, and says how many are not shown', (id, list, cut, name, names) => {
    setLocale(id);
    expect(joinList(['A1', 'B2'])).toBe(list);
    expect(joinList(['A1', 'B2'], 5)).toBe(cut);
    expect(joinNames(['a.csv'])).toBe(name);
    // A name may hold a comma itself.
    expect(joinNames(['a.csv', 'b, c.csv'], 3)).toBe(names);
  });
});
