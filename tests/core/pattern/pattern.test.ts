// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { PatternTooSlow, SafePattern, type PatternMatch } from '../../../src/core/pattern';
import { PatternCost } from '../../../src/core/pattern/cost';
import { parsePattern } from '../../../src/core/pattern/parse';
import { compileProgram } from '../../../src/core/pattern/program';
import { PatternRun } from '../../../src/core/pattern/run';

interface Found {
  index: number;
  texts: Array<string | undefined>;
  groups: Record<string, string | undefined> | null;
}

function plain(match: PatternMatch): Found {
  return { index: match.index, texts: [...match], groups: match.groups ? { ...match.groups } : null };
}

function native(source: string, ignoreCase: boolean, text: string): Found[] {
  return [...text.matchAll(new RegExp(source, ignoreCase ? 'gi' : 'g'))].map((match) => plain(match));
}

/** The matches `PatternRun` finds, whether or not `RegExp` would be asked for this text. */
function own(source: string, ignoreCase: boolean, text: string): Found[] {
  const parsed = parsePattern(source, ignoreCase ? 'i' : '');
  const program = parsed && compileProgram(parsed);
  if (!program) {
    throw new Error(`not read: ${source}`);
  }
  const run = new PatternRun(program, text);
  const found: Found[] = [];
  for (let match = run.next(0); match;) {
    found.push(plain(match));
    const from = match.index + Math.max(1, match[0].length);
    match = from <= text.length ? run.next(from) : null;
  }
  return found;
}

/** Patterns made at random from every part a pattern can have, the same ones each time. */
class RandomPatterns {
  constructor(private seed: number) {}

  private groups = 0;

  below(n: number): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff;
    return (this.seed >>> 8) % n;
  }

  pick<T>(from: readonly T[]): T {
    return from[this.below(from.length)];
  }

  pattern(): string {
    this.groups = 0;
    return this.choice(3);
  }

  text(): string {
    const chars = this.pick([
      ['a', 'b', 'A'],
      ['a', 'B', '1', '_', ' ', '\n', 'é', 'É', 'ß', 'ſ', '\u212a'],
    ]);
    return Array.from({ length: this.below(9) }, () => this.pick(chars)).join('');
  }

  private choice(depth: number): string {
    const options = this.below(10) < 7 ? 1 : 2 + this.below(2);
    return Array.from({ length: options }, () => this.sequence(depth)).join('|');
  }

  private sequence(depth: number): string {
    const quantifiers = ['*', '+', '?', '*?', '+?', '??', '{2}', '{1,2}', '{0,2}?', '{2,}', '{0}', '{0,3}'];
    return Array.from(
      { length: this.below(4) },
      () => this.atom(depth) + (this.below(100) < 45 ? this.pick(quantifiers) : ''),
    ).join('');
  }

  private atom(depth: number): string {
    const kind = this.below(100);
    if (depth > 0 && kind < 50) {
      const open = this.pick([
        '(',
        '(',
        '(',
        '(?:',
        `(?<n${depth}${this.groups}>`,
        '(?=',
        '(?!',
        '(?<=',
        '(?<!',
      ]);
      if (open === '(' || open.startsWith('(?<n')) {
        this.groups += 1;
      }
      return `${open}${this.choice(depth - 1)})`;
    }
    if (kind < 56) {
      return this.pick(['^', '$', '\\b', '\\B']);
    }
    if (kind < 60) {
      return `\\${1 + this.below(this.groups + 1)}`;
    }
    if (kind < 70) {
      const classes = ['.', '\\w', '\\d', '\\s', '\\W', '[ab]', '[^a]', '[a-cA]', '[^\\w]', '[]', '[^]'];
      const escapes = ['\\n', '\\x61', '\\u0062', '\\cA', '\\c', '\\0', '{', '}', ']', 'a{,2}', '\\k'];
      return this.pick([...classes, ...escapes]);
    }
    return this.pick(['a', 'b', 'c', 'A', 'B', '1', '_', ' ', '\n', 'é', 'ß', 's', 'k']);
  }
}

describe('PatternRun', () => {
  it('finds what RegExp finds, with the same groups, for patterns of every kind', () => {
    const random = new RandomPatterns(20261222);
    let compared = 0;
    for (let i = 0; i < 20_000; i++) {
      const source = random.pattern();
      const ignoreCase = random.below(3) === 0;
      try {
        new RegExp(source);
      } catch {
        continue; // such as `^*`
      }
      for (let n = 0; n < 2; n++) {
        const text = random.text();
        const want = native(source, ignoreCase, text);
        const got = own(source, ignoreCase, text);
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          expect({ source, ignoreCase, text, found: got }).toEqual({ source, ignoreCase, text, found: want });
        }
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(20_000);
  });

  it.each<[string, string]>([
    ['(?<year>\\d{4})-(?<month>\\d\\d)', 'from 2026-12 to 2027-01'],
    ['(?<=(\\d+)(\\d+))x', '1234x'], // a look-behind reads from its end: the second group is the greedy one
    ['(z)((a+)?(b+)?(c))*', 'zaacbbbcac'], // groups start over in each repeat
    ['(?:a*?)*b', 'aaab'],
    ['(?=(a+))a*b\\1', 'baaabac'],
    ['(.*?)a(?!(a+)b\\2c)\\2(.*)', 'baaabaac'],
    ['[\\]a-]+|[^]]', 'a-]b]'],
    ['\\ud83d\\ude00|.', '😀!'],
    ['\\08|\\18|\\8', '\u00008 \u00018 8'],
    ['\\u{2}', 'uuu'],
    ['(?:)', 'ab'],
  ])('finds what RegExp finds for %s', (source, text) => {
    expect(own(source, false, text)).toEqual(native(source, false, text));
  });

  it('counts the steps, so a pattern with no bound ends too', () => {
    expect(() => own('(a+)+\\1b', false, 'a'.repeat(3000))).toThrow(PatternTooSlow);
  });
});

describe('PatternCost', () => {
  const bound = (source: string, length: number): number =>
    new PatternCost(parsePattern(source, '')!.root).bound(length);

  it('is never below the steps of trying every way', () => {
    const random = new RandomPatterns(7);
    for (let i = 0; i < 5_000; i++) {
      const source = random.pattern();
      try {
        new RegExp(source);
      } catch {
        continue;
      }
      const parsed = parsePattern(source, '')!;
      // Without the memo, a run tries every way, as `RegExp` does.
      const program = { ...compileProgram(parsed)!, memoSize: 0 };
      const text = 'ab'.repeat(random.below(8)) + random.pick(['', '!', 'b']);
      const run = new PatternRun(program, text);
      run.next(0);
      const steps = (run as unknown as { work: number }).work;
      const limit = new PatternCost(parsed.root).bound(text.length);
      if (Math.log2(steps) > limit + 1) {
        expect({ source, text, steps }).toEqual({ source, text, steps: `at most 2^${limit}` });
      }
    }
  });

  it('is small for ordinary patterns and grows out of hand for nested repeats', () => {
    expect(bound('^(?:[A-Z]{2}-\\d{4})$', 100_000)).toBeLessThan(20);
    expect(bound('\\d+-\\d+', 500)).toBeLessThan(20);
    expect(bound('foo', 100_000)).toBeLessThan(20);
    expect(bound('(?:\\d{3},)*\\d+', 100)).toBeLessThan(20);
    expect(bound('(a+)+$', 40)).toBeGreaterThan(40);
    expect(bound('(a|a)*b', 60)).toBeGreaterThan(60);
    expect(bound('^(\\w+\\s?)*$', 60)).toBeGreaterThan(60);
  });
});

describe('SafePattern', () => {
  const texts = (source: string, text: string, ignoreCase = false): string[] => {
    const found: string[] = [];
    new SafePattern(source, { ignoreCase }).eachMatch(text, (match) => found.push(match[0]));
    return found;
  };

  it('finds matches in short and long texts alike', () => {
    expect(texts('\\w+@\\w+', 'a@b, c@d')).toEqual(['a@b', 'c@d']);
    expect(texts('\\w+@\\w+', `${'x '.repeat(50_000)}a@b`)).toEqual(['a@b']);
    expect(texts('É+', 'éÉ e', true)).toEqual(['éÉ']);
    expect(texts('', 'ab')).toEqual(['', '', '']);
  });

  it.each(['(a+)+$', '(a|a)*b', '(a|aa)+$', '(.*)*x', '.*.*.*x', '(?:a?){50}a{50}b', '(?:(?:a*)*)*b'])(
    'answers at once for %s',
    (source) => {
      const started = performance.now();
      expect(new SafePattern(source).test(`${'a'.repeat(20_000)}!`)).toBe(false);
      expect(performance.now() - started).toBeLessThan(2_000);
    },
  );

  it('gives up on a pattern that would take too long, instead of freezing', () => {
    const started = performance.now();
    expect(() => new SafePattern('(a+)+\\1b').test('a'.repeat(3000))).toThrow(PatternTooSlow);
    expect(() => new SafePattern('((a{1,100}){1,100}){1,100}b').test('a'.repeat(3000))).toThrow(
      PatternTooSlow,
    );
    expect(performance.now() - started).toBeLessThan(4_000);
  });

  it('says up to which length a text takes no time: the shorter, the more ways the pattern can be tried', () => {
    const quick = (source: string): number => new SafePattern(source).quickLength;
    expect(quick('foo')).toBeGreaterThan(200);
    expect(quick('a+b')).toBeGreaterThan(20);
    expect(quick('a+b')).toBeLessThan(quick('foo'));
    expect(quick('(a+)+b')).toBeLessThan(10);
    // So many ways that even an empty text may take a while.
    expect(quick('(?:(?:|a){9}){9}')).toBe(-1);
  });

  it('refuses what RegExp refuses', () => {
    expect(() => new SafePattern('(')).toThrow(SyntaxError);
  });
});
