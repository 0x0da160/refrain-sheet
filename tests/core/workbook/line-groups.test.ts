// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  groupList,
  groupsEqual,
  groupsWith,
  isDeepest,
  levelAt,
  type LineGroups,
  MAX_GROUP_LEVEL,
  moveGroups,
  NO_GROUPS,
  regrouped,
  shiftGroupsForDelete,
  shiftGroupsForInsert,
  tidyGroups,
  withFolded,
} from '../../../src/core/workbook/line-groups';

/** `"1-9 >2-4"`: the groups by level, a folded one with `*`. */
const groups = (...levels: string[]): LineGroups =>
  tidyGroups({
    buttonBefore: false,
    levels: levels.map((text) => {
      const spans = text.split(' ').map((part) => {
        const [from, to] = part.replace('*', '').split('-').map(Number);
        return { from, to: to ?? from, isFolded: part.endsWith('*') };
      });
      const lines = spans.map(({ from, to }) => ({ from, to }));
      return { lines, folded: lines.filter((_, i) => spans[i].isFolded) };
    }),
  });

const said = (own: LineGroups): string[] =>
  own.levels.map((_, i) =>
    groupList(own)
      .filter(({ level }) => level === i + 1)
      .map(({ from, to, folded }) => `${from === to ? from : `${from}-${to}`}${folded ? '*' : ''}`)
      .join(' '),
  );

const spans = (text: string): { from: number; to: number }[] =>
  text === ''
    ? []
    : text.split(' ').map((part) => {
        const [from, to] = part.split('-').map(Number);
        return { from, to: to ?? from };
      });

const shown = (list: readonly { from: number; to: number }[]): string =>
  list.map(({ from, to }) => (from === to ? String(from) : `${from}-${to}`)).join(' ');

describe('groups of lines', () => {
  it('are kept inside the ones around them and inside the worksheet', () => {
    expect(said(groups('1-9', '3-12'))).toEqual(['1-9', '3-9']);
    expect(said(tidyGroups(groups('1-9 12-20', '3-4 13-20'), 15))).toEqual(['1-9 12-14', '3-4 13-14']);
    expect(said(groups('1-3 4-6'))).toEqual(['1-6']);
    expect(said(groups('1-3', '5-6', '5'))).toEqual(['1-3']);
    expect(tidyGroups({ levels: [], buttonBefore: false })).toBe(NO_GROUPS);
    expect(tidyGroups({ levels: [], buttonBefore: true }).buttonBefore).toBe(true);
  });

  it('are listed by their first line, the outer ones first', () => {
    const own = groups('1-9 12-14', '1-4* 6-8');
    expect(groupList(own).map(({ from, level }) => `${from}/${level}`)).toEqual([
      '1/1',
      '1/2',
      '6/2',
      '12/1',
    ]);
    expect([0, 1, 5, 6, 9, 10, 13].map((line) => levelAt(own, line))).toEqual([0, 2, 1, 2, 1, 0, 1]);
  });

  it('tell whether they are the same', () => {
    expect(groupsEqual(groups('1-9', '2-4'), groups('1-9', '2-4'))).toBe(true);
    expect(groupsEqual(groups('1-9', '2-4'), groups('1-9', '2-4*'))).toBe(false);
    expect(groupsEqual(groups('1-9'), { ...groups('1-9'), buttonBefore: true })).toBe(false);
  });
});

describe('making and undoing groups', () => {
  const change = (own: LineGroups, range: string, by: 1 | -1, hidden = ''): string[] => {
    const after = regrouped({ groups: own, hidden: spans(hidden) }, spans(range)[0], by);
    return [...said(after.groups), `hidden ${shown(after.hidden)}`];
  };

  it('puts a group inside the ones its lines are in, and around the ones they hold', () => {
    expect(change(NO_GROUPS, '2-4', 1)).toEqual(['2-4', 'hidden ']);
    expect(change(groups('1-9'), '2-4', 1)).toEqual(['1-9', '2-4', 'hidden ']);
    expect(change(groups('2-4'), '1-9', 1)).toEqual(['1-9', '2-4', 'hidden ']);
    expect(change(groups('2-5'), '4-8', 1)).toEqual(['2-8', '4-5', 'hidden ']);
  });

  it('takes lines out of their innermost group', () => {
    expect(change(groups('1-9', '2-4'), '1-9', -1)).toEqual(['2-4', 'hidden ']);
    expect(change(groups('1-9', '2-4'), '2-4', -1)).toEqual(['1-9', 'hidden ']);
    expect(change(groups('1-9'), '4-5', -1)).toEqual(['1-3 6-9', 'hidden ']);
    expect(change(groups('1-9'), '1-9', -1)).toEqual(['hidden ']);
  });

  it('keeps a folded group folded, and shows the lines that are in none any more', () => {
    expect(change(groups('2-4*'), '1-9', 1, '2-4')).toEqual(['1-9', '2-4*', 'hidden 2-4']);
    expect(change(groups('2-4*'), '2-4', -1, '2-4 7')).toEqual(['hidden 7']);
    expect(change(groups('1-9*', '2-4*'), '1-9', -1, '1-9')).toEqual(['2-4*', 'hidden 2-4']);
  });

  it('knows when no more groups fit into one another', () => {
    let own: LineGroups = NO_GROUPS;
    for (let i = 0; i < MAX_GROUP_LEVEL; i++) {
      expect(isDeepest(own, { from: 3, to: 5 })).toBe(false);
      own = regrouped({ groups: own, hidden: [] }, { from: 3, to: 5 }, 1).groups;
    }
    expect(own.levels).toHaveLength(MAX_GROUP_LEVEL);
    expect(isDeepest(own, { from: 5, to: 9 })).toBe(true);
    expect(isDeepest(own, { from: 6, to: 9 })).toBe(false);
  });
});

describe('folding groups', () => {
  const at = (own: LineGroups, from: number, level: number) =>
    groupList(own).filter((group) => group.from === from && group.level === level);
  const fold = (own: LineGroups, hidden: string, from: number, level: number, folds: boolean): string[] => {
    const after = withFolded({ groups: own, hidden: spans(hidden) }, at(own, from, level), folds);
    return [...said(after.groups), `hidden ${shown(after.hidden)}`];
  };

  it('hides their lines, and shows them again but for groups inside that stay folded', () => {
    expect(fold(groups('1-9', '2-4 6-7'), '', 2, 2, true)).toEqual(['1-9', '2-4* 6-7', 'hidden 2-4']);
    expect(fold(groups('1-9', '2-4* 6-7'), '2-4', 1, 1, true)).toEqual(['1-9*', '2-4* 6-7', 'hidden 1-9']);
    expect(fold(groups('1-9*', '2-4* 6-7'), '1-9', 1, 1, false)).toEqual(['1-9', '2-4* 6-7', 'hidden 2-4']);
    expect(fold(groups('1-9', '2-4*'), '2-4 20', 2, 2, false)).toEqual(['1-9', '2-4', 'hidden 20']);
  });

  it('follows lines that were hidden or shown in another way', () => {
    const own = groups('1-9', '2-4* 6-7');
    expect(said(groupsWith(own, spans('6-7')))).toEqual(['1-9', '2-4 6-7*']);
    expect(said(groupsWith(own, spans('1-9')))).toEqual(['1-9*', '2-4* 6-7']);
    // Opened by showing its lines, the group stays open when the one around it is folded and opened.
    const folded = withFolded({ groups: own, hidden: [] }, at(own, 1, 1), true);
    expect(shown(withFolded(folded, at(folded.groups, 1, 1), false).hidden)).toBe('');
  });
});

describe('moving groups with their lines', () => {
  const own = groups('2-9', '4-6*');

  it('takes lines in when they are inserted in the middle, and not at an end', () => {
    expect(said(shiftGroupsForInsert(own, 5, 2))).toEqual(['2-11', '4-8*']);
    expect(said(shiftGroupsForInsert(own, 4, 2))).toEqual(['2-11', '6-8*']);
    expect(said(shiftGroupsForInsert(own, 2, 1))).toEqual(['3-10', '5-7*']);
    expect(said(shiftGroupsForInsert(own, 10, 1))).toEqual(['2-9', '4-6*']);
  });

  it('shrinks and drops them when lines are deleted', () => {
    expect(said(shiftGroupsForDelete(own, 3, 2))).toEqual(['2-7', '3-4*']);
    expect(said(shiftGroupsForDelete(own, 4, 3))).toEqual(['2-6']);
    expect(shiftGroupsForDelete(own, 0, 12)).toBe(NO_GROUPS);
  });

  it('leaves moved lines in as many groups as they were in', () => {
    expect(said(moveGroups(own, 4, 3, 12))).toEqual(['2-6 9-11', '9-11*']);
    expect(said(moveGroups(own, 0, 1, 6))).toEqual(['1-4 6-9', '3-4* 6*']);
    expect(moveGroups(NO_GROUPS, 0, 1, 6)).toBe(NO_GROUPS);
  });
});
