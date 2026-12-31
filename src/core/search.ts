// SPDX-License-Identifier: MIT
import { getCsvEngine } from './csv/engine';
import { SafePattern, type PatternMatch } from './pattern';

export interface SearchQuery {
  text: string;
  matchCase: boolean;
  regex: boolean;
}

/**
 * A regular expression can take unreasonably long, so its length is limited,
 * and `SafePattern` limits the time one cell may take. How the cells of a
 * document are searched without holding up the page is in `search-run.ts`.
 */
export const MAX_PATTERN_LENGTH = 1024;

export type CompiledQuery =
  | { ok: true; kind: 'text'; needle: string; matchCase: boolean; needleBytes: Uint8Array }
  | { ok: true; kind: 'regex'; pattern: SafePattern }
  | { ok: false; error: string };

/**
 * Values at least this many characters use the WASM byte-level literal counter
 * (a single boundary crossing pays off); shorter cells stay in JS `indexOf` so
 * the marshalling cost never dominates. Only the case-sensitive literal path
 * qualifies — case folding and regex stay in JS for Unicode correctness.
 */
const LITERAL_WASM_THRESHOLD = 256;

export function compileQuery(query: SearchQuery): CompiledQuery {
  if (query.text.length === 0) {
    return { ok: false, error: 'empty' };
  }
  if (query.text.length > MAX_PATTERN_LENGTH) {
    return { ok: false, error: `pattern longer than ${MAX_PATTERN_LENGTH} characters` };
  }
  if (!query.regex) {
    return {
      ok: true,
      kind: 'text',
      needle: query.text,
      matchCase: query.matchCase,
      needleBytes: new TextEncoder().encode(query.text),
    };
  }
  try {
    return {
      ok: true,
      kind: 'regex',
      pattern: new SafePattern(query.text, { ignoreCase: !query.matchCase }),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Count matches of a compiled query inside one cell value. Throws `PatternTooSlow` when that takes too long. */
export function countMatchesInValue(value: string, query: CompiledQuery): number {
  if (!query.ok) {
    return 0;
  }
  if (query.kind === 'text') {
    // Long case-sensitive cells: byte-level count in WASM (parity-exact with
    // the JS indexOf loop, since substring occurrence counts are the same in
    // UTF-8 bytes and UTF-16 code units).
    if (query.matchCase && value.length >= LITERAL_WASM_THRESHOLD) {
      return getCsvEngine().countLiteral(new TextEncoder().encode(value), query.needleBytes);
    }
    const haystack = query.matchCase ? value : value.toLowerCase();
    const needle = query.matchCase ? query.needle : query.needle.toLowerCase();
    let count = 0;
    let from = 0;
    for (;;) {
      const idx = haystack.indexOf(needle, from);
      if (idx < 0) break;
      count += 1;
      from = idx + needle.length;
    }
    return count;
  }
  let count = 0;
  query.pattern.eachMatch(value, () => {
    count += 1;
  });
  return count;
}

/**
 * One occurrence of a query inside a cell value, as UTF-16 offsets into that
 * value. Regex mode keeps the match so a replacement can expand `$1`-style
 * references.
 */
export interface ValueMatch {
  start: number;
  end: number;
  /** The matched text, exactly as it appears in the value. */
  text: string;
  exec: PatternMatch | null;
}

/**
 * Every occurrence of a compiled query inside one cell value, in order. It
 * finds exactly what {@link countMatchesInValue} counts (empty regex matches
 * included), so `matchesInValue(v, q).length === countMatchesInValue(v, q)`,
 * and throws when that does.
 */
export function matchesInValue(value: string, query: CompiledQuery): ValueMatch[] {
  const found: ValueMatch[] = [];
  if (!query.ok) {
    return found;
  }
  if (query.kind === 'text') {
    const haystack = query.matchCase ? value : value.toLowerCase();
    const needle = query.matchCase ? query.needle : query.needle.toLowerCase();
    let from = 0;
    for (;;) {
      const idx = haystack.indexOf(needle, from);
      if (idx < 0) break;
      found.push({
        start: idx,
        end: idx + needle.length,
        text: value.slice(idx, idx + needle.length),
        exec: null,
      });
      from = idx + needle.length;
    }
    return found;
  }
  query.pattern.eachMatch(value, (m) => {
    found.push({ start: m.index, end: m.index + m[0].length, text: m[0], exec: m });
  });
  return found;
}

/**
 * What replaces one occurrence (from {@link matchesInValue}): the replacement,
 * expanded the same way {@link replaceAllInValue} expands it.
 */
export function replacementOf(match: ValueMatch, replacement: string): string {
  return match.exec ? expandTemplate(replacement, match.exec) : replacement;
}

/** The value with one occurrence (from {@link matchesInValue}) replaced. */
export function replaceMatchInValue(
  value: string,
  match: ValueMatch,
  query: CompiledQuery,
  replacement: string,
): string {
  return query.ok
    ? value.slice(0, match.start) + replacementOf(match, replacement) + value.slice(match.end)
    : value;
}

/** What is searched: the active worksheet only, or every worksheet in order. */
export type SearchScope = 'sheet' | 'workbook';

/**
 * Expand a replacement template against a regex match.
 * Supports `$$` (literal `$`), `$&` (whole match), `$1`–`$9`, and `${name}`.
 * References to groups that do not exist are kept literally.
 */
export function expandTemplate(template: string, match: PatternMatch): string {
  let out = '';
  for (let i = 0; i < template.length; i++) {
    const ch = template[i];
    if (ch !== '$' || i + 1 >= template.length) {
      out += ch;
      continue;
    }
    const next = template[i + 1];
    if (next === '$') {
      out += '$';
      i += 1;
    } else if (next === '&') {
      out += match[0];
      i += 1;
    } else if (next >= '1' && next <= '9') {
      const n = next.charCodeAt(0) - 0x30;
      if (n < match.length) {
        out += match[n] ?? '';
        i += 1;
      } else {
        out += ch;
      }
    } else if (next === '{') {
      const close = template.indexOf('}', i + 2);
      const name = close > i + 2 ? template.slice(i + 2, close) : null;
      if (name && match.groups && Object.prototype.hasOwnProperty.call(match.groups, name)) {
        out += match.groups[name] ?? '';
        i = close;
      } else {
        out += ch;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

export interface ReplaceValueResult {
  value: string;
  count: number;
}

/** Replace every match inside one cell value. Throws `PatternTooSlow` when finding them takes too long. */
export function replaceAllInValue(
  value: string,
  query: CompiledQuery,
  replacement: string,
): ReplaceValueResult {
  if (!query.ok) {
    return { value, count: 0 };
  }
  if (query.kind === 'text') {
    const haystack = query.matchCase ? value : value.toLowerCase();
    const needle = query.matchCase ? query.needle : query.needle.toLowerCase();
    let out = '';
    let from = 0;
    let count = 0;
    for (;;) {
      const idx = haystack.indexOf(needle, from);
      if (idx < 0) break;
      out += value.slice(from, idx) + replacement;
      from = idx + needle.length;
      count += 1;
    }
    out += value.slice(from);
    return { value: out, count };
  }
  let out = '';
  let last = 0;
  let count = 0;
  query.pattern.eachMatch(value, (m) => {
    out += value.slice(last, m.index) + expandTemplate(replacement, m);
    last = m.index + m[0].length;
    count += 1;
  });
  out += value.slice(last);
  return { value: out, count };
}
