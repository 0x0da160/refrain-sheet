// SPDX-License-Identifier: MIT
/**
 * Regular expressions as the functions of a formula take them (the PCRE2
 * dialect), written the way `RegExp` reads them. What the two write
 * differently is replaced; what `RegExp` has no counterpart for (atomic
 * groups, possessive repeats, recursion) gives null, as a mistake does, so a
 * pattern never quietly means something else.
 */

interface TranslatedPattern {
  readonly source: string;
  readonly ignoreCase: boolean;
  /** `^` and `$` are the start and the end of each line. */
  readonly eachLine: boolean;
}

/** `[:alpha:]` and the others, as they stand inside a class. */
const NAMED_CLASSES: Readonly<Record<string, string>> = {
  alnum: 'A-Za-z0-9',
  alpha: 'A-Za-z',
  ascii: '\\x00-\\x7f',
  blank: ' \\t',
  cntrl: '\\x00-\\x1f\\x7f',
  digit: '0-9',
  graph: '\\x21-\\x7e',
  lower: 'a-z',
  print: '\\x20-\\x7e',
  punct: '!-\\/:-@\\[-`{-~',
  space: '\\s',
  upper: 'A-Z',
  word: '\\w',
  xdigit: 'A-Fa-f0-9',
};
const ACROSS = '\\t \\xa0\\u1680\\u180e\\u2000-\\u200a\\u202f\\u205f\\u3000';
const DOWN = '\\n\\x0b\\f\\r\\x85\\u2028\\u2029';
/** Escapes of one character that mean several, by their letter: what they match, and whether it is the rest. */
const SETS: Readonly<Record<string, readonly [chars: string, isRest: boolean]>> = {
  h: [ACROSS, false],
  H: [ACROSS, true],
  v: [DOWN, false],
  V: [DOWN, true],
  N: ['\\n', true],
};
/** Escapes that `RegExp` reads the same way; those of characters that are no letter all are. */
const SAME = new Set('bBdDfnrsStwWxc'.split(''));
const OTHER_ESCAPES: Readonly<Record<string, string>> = { a: '\\x07', e: '\\x1b' };
/** Escapes that stand for a place or for several characters, so never in a class. */
const OUTSIDE_CLASS: Readonly<Record<string, string>> = {
  A: '(?<![^])',
  Z: '(?=\\n?(?![^]))',
  z: '(?![^])',
  R: `(?:\\r\\n|[${DOWN}])`,
};
const REPEAT = /[*+?]|\{\d+(?:,\d*)?\}/y;

/** `source` for `RegExp`, or null when it is no such pattern or has none there. */
export function translatePattern(source: string): TranslatedPattern | null {
  const settings = /^(?:\(\?[ims]+\))*/.exec(source)![0];
  const reader = new Translator(source, settings.length, settings.includes('s'));
  const translated = reader.translate();
  return translated === null
    ? null
    : { source: translated, ignoreCase: settings.includes('i'), eachLine: settings.includes('m') };
}

class Translator {
  constructor(
    private readonly source: string,
    private at: number,
    private readonly dotAll: boolean,
  ) {}

  translate(): string | null {
    const { source } = this;
    let out = '';
    while (this.at < source.length) {
      const piece = this.piece();
      if (piece === null) {
        return null;
      }
      out += piece;
    }
    return this.refersToNothing(out) ? null : out;
  }

  /** The next part, which `at` is moved past. */
  private piece(): string | null {
    const { source, at } = this;
    switch (source[at]) {
      case '\\':
        return this.escape(false);
      case '[':
        return this.class();
      case '(':
        return this.open();
      case '.':
        this.at += 1;
        return this.dotAll ? '[^]' : '[^\\n]';
      default: {
        const repeat = this.take(REPEAT);
        if (repeat !== null) {
          // `a++` takes all it can and gives nothing back.
          return source[this.at] === '+' ? null : repeat + (this.take(/\?/y) ?? '');
        }
        this.at += 1;
        return source[at];
      }
    }
  }

  private open(): string | null {
    const comment = this.take(/\(\?#[^)]*\)/y);
    if (comment !== null) {
      return '(?:)';
    }
    const named = this.take(/\(\?(?:P?<(?![=!])[A-Za-z_]\w*>|'[A-Za-z_]\w*')/y);
    if (named !== null) {
      return `(?<${/\w+(?=[>'])/.exec(named)![0]}>`;
    }
    const again = this.take(/\(\?P=\w+\)/y);
    if (again !== null) {
      return `\\k<${again.slice(4, -1)}>`;
    }
    if (this.source[this.at + 1] === '*') {
      return null;
    }
    return this.take(/\((?!\?)|\(\?(?:<?[=!]|[im]*(?:-[im]+)?:)/y);
  }

  /** A class. The first `]` in it stands for itself. */
  private class(): string | null {
    const { source } = this;
    let out = this.take(/\[\^?/y)!;
    for (let isFirst = true; ; isFirst = false) {
      const char = source[this.at];
      if (char === undefined) {
        return null;
      }
      if (char === ']' && !isFirst) {
        this.at += 1;
        return `${out}]`;
      }
      if (char === '\\') {
        const escaped = this.escape(true);
        if (escaped === null) {
          return null;
        }
        out += escaped;
        continue;
      }
      const name = this.take(/\[:\^?[a-z]+:\]/y);
      if (name !== null) {
        const chars = NAMED_CLASSES[name.slice(2, -2)];
        if (chars === undefined) {
          return null;
        }
        out += chars;
        continue;
      }
      this.at += 1;
      out += char === ']' || char === '[' ? `\\${char}` : char;
    }
  }

  private escape(isInClass: boolean): string | null {
    const { source } = this;
    const quoted = this.take(/\\Q[^]*?(?:\\E|$)/y);
    if (quoted !== null) {
      return quoted
        .slice(2)
        .replace(/\\E$/, '')
        .replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
    }
    const property = this.take(/\\[pP](?:[A-Z]|\{\^?[A-Za-z_]+\})/y);
    if (property !== null) {
      return propertyChars(property, isInClass);
    }
    const code = this.take(/\\x\{[0-9A-Fa-f]{1,6}\}/y);
    if (code !== null) {
      const value = parseInt(code.slice(3, -1), 16);
      const units = value > 0x10ffff ? '' : unitsOf(String.fromCodePoint(value));
      return units.length > 6 && !isInClass ? `(?:${units})` : units.length === 6 ? units : null;
    }
    const again = isInClass ? null : this.take(/\\(?:k(?:\{\w+\}|'\w+'|<\w+>)|g(?:\{\w+\}|\d+))/y);
    if (again !== null) {
      const name = /\w+/.exec(again.slice(2))![0];
      return /^\d+$/.test(name) ? `(?:\\${name})` : `\\k<${name}>`;
    }
    const next = source[this.at + 1];
    if (next === undefined) {
      return null;
    }
    this.at += 2;
    const set = SETS[next];
    if (set) {
      return isInClass ? (set[1] ? null : set[0]) : `[${set[1] ? '^' : ''}${set[0]}]`;
    }
    if (SAME.has(next) && !(isInClass && next === 'B')) {
      return `\\${next}`;
    }
    const other = OTHER_ESCAPES[next] ?? (isInClass ? undefined : OUTSIDE_CLASS[next]);
    return other ?? (/[A-Za-z]/.test(next) ? null : `\\${next}`);
  }

  /** Whether it goes back to a group it does not have, which `RegExp` takes for a character. */
  private refersToNothing(translated: string): boolean {
    const plain = translated.replace(/\\[^1-9]|\[(?:\\[^]|[^\]\\])*\]/g, '');
    const groups = plain.match(/\((?!\?(?!<[A-Za-z_]))/g)?.length ?? 0;
    return [...plain.matchAll(/\\(\d+)/g)].some(([, group]) => Number(group) > groups);
  }

  private take(sticky: RegExp): string | null {
    sticky.lastIndex = this.at;
    const found = sticky.exec(this.source)?.[0] ?? null;
    this.at += found?.length ?? 0;
    return found;
  }
}

const unitsOf = (text: string): string =>
  text
    .split('')
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .join('');

const SURROGATES = [0xd800, 0xdfff] as const;
/** The characters of each property asked for, as a class has them. */
const properties = new Map<string, string | null>();

/**
 * `\p{Han}` and the like by the characters that have the property: `RegExp`
 * knows properties only when it reads whole characters, and the matching here
 * goes by code units (see `./parse.ts`). Characters beyond the first 65,536 are left out.
 */
function propertyChars(escape: string, isInClass: boolean): string | null {
  const [, isUpper, isRest, name] = /^\\(?:(P)|p)\{?(\^)?(\w+)/.exec(escape)!;
  let chars = properties.get(name);
  if (chars === undefined) {
    chars = charsWith(name);
    properties.set(name, chars);
  }
  const isNegated = (isUpper !== undefined) !== (isRest !== undefined);
  return chars === null || (isNegated && isInClass)
    ? null
    : isInClass
      ? chars
      : `[${isNegated ? '^' : ''}${chars}]`;
}

function charsWith(name: string): string | null {
  const test = [`\\p{${name}}`, `\\p{Script=${name}}`]
    .map((source) => {
      try {
        return new RegExp(source, 'u');
      } catch {
        return null; // the other one, or neither
      }
    })
    .find((pattern) => pattern !== null);
  if (!test) {
    return null;
  }
  let out = '';
  let start = -1;
  for (let code = 0; code <= 0x10000; code++) {
    const isSurrogate = code >= SURROGATES[0] && code <= SURROGATES[1];
    const has = code < 0x10000 && !isSurrogate && test.test(String.fromCharCode(code));
    if (has && start < 0) {
      start = code;
    } else if (!has && start >= 0) {
      const [first, last] = [start, code - 1].map((at) => unitsOf(String.fromCharCode(at)));
      out += start === code - 1 ? first : `${first}-${last}`;
      start = -1;
    }
  }
  return out === '' ? null : out;
}
