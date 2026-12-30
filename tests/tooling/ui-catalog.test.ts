// SPDX-License-Identifier: MIT
// The screen catalog (scripts/ui-check/catalog.mjs) pairs the images of two
// runs by name, so its state list and naming must stay sound: unique,
// kebab-case ids in known groups, a matrix that honours each state's sizes,
// and options that refuse what they cannot do instead of capturing nothing.
import { describe, expect, it } from 'vitest';
import {
  captureName,
  expandMatrix,
  lintStates,
  LOCALES,
  LOOKS,
  parseArgs,
  selectStates,
  SIZES,
} from '../../scripts/ui-check/catalog-matrix.mjs';
import { DOCS, GROUPS, STATES } from '../../scripts/ui-check/catalog-states.mjs';

describe('screen catalog states', () => {
  it('are sound: unique kebab-case ids, known groups, documents and sizes', () => {
    expect(lintStates(STATES, { groups: GROUPS, docs: DOCS })).toEqual([]);
  });

  it('cover every group and about ninety screens', () => {
    for (const group of GROUPS) {
      expect(STATES.some((state) => state.group === group)).toBe(true);
    }
    expect(STATES.length).toBeGreaterThanOrEqual(85);
  });

  it('flag a broken entry', () => {
    const broken = [
      { id: 'Bad_Id', group: 'menus', doc: 'rsf', title: 'x' },
      { id: 'dup', group: 'nowhere', doc: 'rsf', title: 'x' },
      { id: 'dup', group: 'menus', doc: 'pdf', title: '', sizes: ['watch'] },
    ];
    expect(lintStates(broken, { groups: GROUPS, docs: DOCS })).toEqual([
      'Bad_Id: id is not kebab-case',
      'dup: unknown group "nowhere"',
      'dup: duplicate id',
      'dup: unknown document "pdf"',
      'dup: no title',
      'dup: unknown size "watch"',
    ]);
  });
});

describe('screen catalog matrix', () => {
  it('captures four sizes, two languages and three looks by default', () => {
    const options = parseArgs([]);
    expect(Object.keys(SIZES)).toEqual(expect.arrayContaining(options.sizes));
    expect(options.locales).toEqual(Object.keys(LOCALES));
    expect(Object.keys(LOOKS)).toEqual(expect.arrayContaining(options.looks));
    expect(options.sizes).toEqual(['desktop', 'laptop', 'tablet', 'phone']);
    expect(options.looks).toEqual(['light', 'dark', 'hybrid']);
  });

  it('names a capture by state, size, language and look', () => {
    expect(captureName('menu-file', 'phone', 'ja', 'dark')).toBe('menu-file--phone-ja-dark');
  });

  it('leaves out the sizes a state does not apply to', () => {
    const states = [
      { id: 'a', group: 'menus', doc: 'rsf', title: 'a' },
      { id: 'b', group: 'menus', doc: 'rsf', title: 'b', sizes: ['phone'] },
    ];
    const names = expandMatrix(states, {
      sizes: ['desktop', 'phone'],
      locales: ['en'],
      looks: ['light'],
    }).map((capture) => capture.name);
    expect(names).toEqual(['a--desktop-en-light', 'a--phone-en-light', 'b--phone-en-light']);
  });

  it('takes the states of a phone at the other sizes of phone too', () => {
    const { sizes } = parseArgs(['--size', 'phone-narrow,phone-low']);
    const states = [
      { id: 'a', group: 'menus', doc: 'rsf', title: 'a', sizes: ['phone'] },
      { id: 'b', group: 'menus', doc: 'rsf', title: 'b', sizes: ['desktop', 'tablet'] },
    ];
    const captures = expandMatrix(states, { sizes, locales: ['en'], looks: ['light'] });
    expect(captures.map(({ state, size }) => `${state.id} ${size}`)).toEqual([
      'a phone-narrow',
      'a phone-low',
    ]);
  });

  it('selects states by id, group or prefix, and refuses a pattern that matches nothing', () => {
    expect(selectStates(STATES, ['home']).map((s) => s.id)).toEqual(['home']);
    expect(selectStates(STATES, ['menus']).every((s) => s.group === 'menus')).toBe(true);
    expect(selectStates(STATES, ['ctx-*']).length).toBe(7);
    expect(selectStates(STATES, [])).toBe(STATES);
    expect(() => selectStates(STATES, ['no-such-state'])).toThrow(/matches no state/);
  });
});

describe('screen catalog options', () => {
  it('reads lists and values', () => {
    const options = parseArgs([
      '--state',
      'home,menu-*',
      '--size',
      'phone',
      '--look',
      'dark,hybrid',
      '--jobs',
      '2',
    ]);
    expect(options.states).toEqual(['home', 'menu-*']);
    expect(options.sizes).toEqual(['phone']);
    expect(options.looks).toEqual(['dark', 'hybrid']);
    expect(options.jobs).toBe(2);
  });

  it('refuses unknown values, a missing value and an unsafe label', () => {
    expect(() => parseArgs(['--size', 'watch'])).toThrow(/unknown value "watch"/);
    expect(() => parseArgs(['--label'])).toThrow(/missing value/);
    expect(() => parseArgs(['--label', '../x'])).toThrow(/letters, digits/);
    expect(() => parseArgs(['--jobs', '0'])).toThrow(/whole number/);
    expect(() => parseArgs(['--bogus', '1'])).toThrow(/unknown option/);
  });

  it('needs a run to compare with, other than itself', () => {
    expect(() => parseArgs(['--compare-only'])).toThrow(/needs --compare/);
    expect(() => parseArgs(['--label', 'x', '--compare', 'x'])).toThrow(/same run/);
    expect(parseArgs(['--label', 'after', '--compare', 'before']).compare).toBe('before');
  });
});
