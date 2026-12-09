// SPDX-License-Identifier: MIT
import { isMap, isScalar, parseAllDocuments, Scalar, visit, type Document } from 'yaml';

/**
 * Syntax checking for the JSON and YAML worksheets' source text: the first
 * syntax error and where it is, so the editor can show it as the user types.
 * DOM-free and side-effect free; nothing is evaluated or fetched (YAML is
 * parsed with the `yaml` package, JSON with `JSON.parse`).
 */

/** The first syntax error in a source text. `line`/`col` are 1-based; `offset` is a UTF-16 index into the text. */
export interface SourceProblem {
  readonly message: string;
  readonly line: number;
  readonly col: number;
  readonly offset: number;
  /** How many syntax errors were found in total (JSON reports at most one). */
  readonly count: number;
  /**
   * Set for the problems this module finds itself (rather than the parser),
   * so the UI can word them in the user's language; `message` stays an
   * English fallback.
   */
  readonly detail?:
    | { readonly kind: 'continuation'; readonly valueLine: number }
    | { readonly kind: 'unknownAlias'; readonly name: string }
    | {
        readonly kind: 'reason';
        readonly reason: SourceReason;
        readonly char?: string;
        readonly name?: string;
      };
}

/**
 * The kinds of error this module recognises in the parsers' (English, and
 * for JSON engine-specific) messages, so the UI can say each in the user's
 * language with what to do next (`sourceCheck.reason.<reason>`). An error it
 * does not recognise keeps the parser's message.
 */
export type SourceReason =
  | 'jsonCommaOrBrace'
  | 'jsonCommaOrBracket'
  | 'jsonTrailingComma'
  | 'jsonPropertyName'
  | 'jsonColon'
  | 'jsonUnterminatedString'
  | 'jsonUnexpectedEnd'
  | 'jsonControlCharacter'
  | 'jsonBadEscape'
  | 'jsonBadNumber'
  | 'jsonTrailingText'
  | 'jsonUnexpected'
  | 'yamlTabIndent'
  | 'yamlBadIndent'
  | 'yamlNestedMapping'
  | 'yamlCloseQuote'
  | 'yamlFlowEnd'
  | 'yamlKeyNeedsValue'
  | 'yamlUnexpected'
  | 'yamlReservedStart'
  | 'yamlMultilineKey'
  | 'yamlBlockInFlow'
  | 'yamlBadEscape'
  | 'duplicateKey';

/** 1-based line and column of `offset` in `text`. */
function lineColOf(text: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < clamped; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, col: clamped - lineStart + 1 };
}

/**
 * The first JSON syntax error in `text`, or null when it parses (or is blank:
 * a new, empty sheet has nothing to check yet).
 */
export function validateJson(text: string): SourceProblem | null {
  if (text.trim() === '') {
    return null;
  }
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    // V8 reports "… in JSON at position 7 (line 1 column 8)", Firefox "… at
    // line 1 column 8 of the JSON data"; others differ, and "Unexpected end
    // of JSON input" has no position at all (the error is at the end).
    const position = /at position (\d+)/.exec(raw);
    const lineCol = /at line (\d+) column (\d+)/.exec(raw);
    // Without a position in the message (V8's "Unexpected token", Safari),
    // find the error by reading the text the way JSON does.
    let offset = position
      ? Number(position[1])
      : lineCol
        ? offsetOfLineCol(text, Number(lineCol[1]), Number(lineCol[2]))
        : firstJsonErrorOffset(text);
    const message = raw
      .replace(/^JSON\.parse: /, '')
      .replace(/\s*in JSON at position \d+.*$/s, '')
      .replace(/\s*\(line \d+ column \d+\)$/, '')
      .replace(/\s*at line \d+ column \d+ of the JSON data$/, '');
    let reason = jsonReason(message);
    if (text.slice(offset).trim() === '' && reason !== 'jsonUnterminatedString') {
      // Nothing but space after the error: the text stops before its end.
      reason = 'jsonUnexpectedEnd';
      offset = text.length;
    }
    const previous = lastCodeBefore(text, offset);
    if ((reason === 'jsonPropertyName' || reason === 'jsonUnexpected') && /[}\]]/.test(text[offset] ?? '')) {
      // `{"a": 1,}` or `[1,]`: the extra comma is the mistake, so point at it.
      if (previous >= 0 && text[previous] === ',') {
        reason = 'jsonTrailingComma';
        offset = previous;
      }
    } else if ((reason === 'jsonCommaOrBrace' || reason === 'jsonCommaOrBracket') && previous >= 0) {
      // The comma goes just after the value before: put the caret there.
      offset = previous + 1;
    }
    const detail =
      reason === null
        ? undefined
        : {
            kind: 'reason' as const,
            reason,
            ...(reason === 'jsonUnexpected' ? { char: text[offset] ?? '' } : {}),
          };
    return { message, offset, count: 1, ...(detail ? { detail } : {}), ...lineColOf(text, offset) };
  }
}

const JSON_NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const JSON_ESCAPES = '"\\/bfnrt';

/** Where a JSON string opening at `from` ends (past its closing quote), or `{ error }` at its first fault. */
function jsonStringEnd(text: string, from: number): { end: number } | { error: number } {
  let i = from + 1;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      return { end: i + 1 };
    }
    if (char < ' ') {
      return { error: i };
    }
    if (char === '\\') {
      const next = text[i + 1];
      if (next === 'u') {
        if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
          return { error: i };
        }
        i += 6;
        continue;
      }
      if (next === undefined || !JSON_ESCAPES.includes(next)) {
        return { error: i };
      }
      i += 2;
      continue;
    }
    i += 1;
  }
  return { error: text.length };
}

/**
 * The offset of the first thing in `text` that is not JSON, read the way
 * `JSON.parse` reads it (iteratively, so deep nesting cannot overflow the
 * stack); the text's length when it ends too soon.
 */
function firstJsonErrorOffset(text: string): number {
  type Want = 'value' | 'valueOrClose' | 'key' | 'keyOrClose' | 'colon' | 'commaOrClose' | 'end';
  const stack: string[] = [];
  let want: Want = 'value';
  let i = 0;
  const afterValue = (): void => {
    want = stack.length > 0 ? 'commaOrClose' : 'end';
  };
  for (;;) {
    while (i < text.length && ' \t\n\r'.includes(text[i])) {
      i += 1;
    }
    if (i >= text.length) {
      return text.length;
    }
    const char = text[i];
    const top = stack[stack.length - 1];
    // Read through a cast: `afterValue` changes `want` where the compiler cannot see it.
    const state = want as Want;
    if (state === 'end') {
      return i;
    }
    if (state === 'colon') {
      if (char !== ':') {
        return i;
      }
      i += 1;
      want = 'value';
      continue;
    }
    if (state === 'commaOrClose') {
      if (char === ',') {
        i += 1;
        want = top === '{' ? 'key' : 'value';
      } else if ((char === '}' && top === '{') || (char === ']' && top === '[')) {
        i += 1;
        stack.pop();
        afterValue();
      } else {
        return i;
      }
      continue;
    }
    if ((state === 'keyOrClose' && char === '}') || (state === 'valueOrClose' && char === ']')) {
      i += 1;
      stack.pop();
      afterValue();
      continue;
    }
    if (state === 'key' || state === 'keyOrClose') {
      if (char !== '"') {
        return i;
      }
      const string = jsonStringEnd(text, i);
      if ('error' in string) {
        return string.error;
      }
      i = string.end;
      want = 'colon';
      continue;
    }
    // A value.
    if (char === '{' || char === '[') {
      stack.push(char);
      i += 1;
      want = char === '{' ? 'keyOrClose' : 'valueOrClose';
      continue;
    }
    if (char === '"') {
      const string = jsonStringEnd(text, i);
      if ('error' in string) {
        return string.error;
      }
      i = string.end;
      afterValue();
      continue;
    }
    const word = ['true', 'false', 'null'].find((literal) => text.startsWith(literal, i));
    if (word) {
      i += word.length;
      afterValue();
      continue;
    }
    JSON_NUMBER_RE.lastIndex = i;
    const number = JSON_NUMBER_RE.exec(text);
    if (!number) {
      return i;
    }
    i += number[0].length;
    afterValue();
  }
}

/** The offset of a 1-based line and column. */
function offsetOfLineCol(text: string, line: number, col: number): number {
  let offset = 0;
  for (let l = 1; l < line; l += 1) {
    const next = text.indexOf('\n', offset);
    if (next < 0) {
      return text.length;
    }
    offset = next + 1;
  }
  return Math.min(text.length, offset + col - 1);
}

/** The offset of the last character before `offset` that is not whitespace, or -1. */
function lastCodeBefore(text: string, offset: number): number {
  let i = Math.min(offset, text.length) - 1;
  while (i >= 0 && /\s/.test(text[i])) {
    i -= 1;
  }
  return i;
}

/** What kind of JSON error a message describes (V8's and Firefox's wordings), or null. */
function jsonReason(message: string): SourceReason | null {
  const m = message.toLowerCase();
  const rules: Array<[RegExp, SourceReason]> = [
    [/expected ',' or '}' after property value/, 'jsonCommaOrBrace'],
    [/expected ',' or '\]' after array element/, 'jsonCommaOrBracket'],
    [
      /expected double-quoted property name|expected property name or '}'|property names must be double-quoted/,
      'jsonPropertyName',
    ],
    [/expected ':' after property name|when ':' was expected/, 'jsonColon'],
    [/unterminated string/, 'jsonUnterminatedString'],
    [/unexpected end of (json input|data)/, 'jsonUnexpectedEnd'],
    [/bad control character/, 'jsonControlCharacter'],
    [/bad (escaped character|unicode escape|escape)/, 'jsonBadEscape'],
    [
      /no number after minus sign|exponent part is missing|unterminated fractional number|missing digits|no digits after/,
      'jsonBadNumber',
    ],
    [/unexpected non-whitespace character after json/, 'jsonTrailingText'],
    [/unexpected (token|character|string|number)/, 'jsonUnexpected'],
  ];
  return rules.find(([pattern]) => pattern.test(m))?.[1] ?? null;
}

/** What kind of YAML error a parser error is, by its code and message; null when not one of the common ones. */
function yamlReason(
  code: string,
  message: string,
  at: string,
): { reason: SourceReason; char?: string } | null {
  switch (code) {
    case 'TAB_AS_INDENT':
      return { reason: 'yamlTabIndent' };
    case 'BLOCK_AS_IMPLICIT_KEY':
      // "A block sequence may not be used as an implicit map key" is a list
      // item indented less than the ones before it.
      return { reason: /block sequence/i.test(message) ? 'yamlBadIndent' : 'yamlNestedMapping' };
    case 'UNEXPECTED_TOKEN':
      return { reason: 'yamlUnexpected' };
    case 'MULTILINE_IMPLICIT_KEY':
      return { reason: 'yamlMultilineKey' };
    case 'BLOCK_IN_FLOW':
      return { reason: 'yamlBlockInFlow' };
    case 'BAD_DQ_ESCAPE':
      return { reason: 'yamlBadEscape' };
    case 'BAD_SCALAR_START': {
      return { reason: 'yamlReservedStart', char: /reserved character (\S)/.exec(message)?.[1] ?? at };
    }
    case 'MISSING_CHAR':
    case 'BAD_INDENT': {
      const quote = /closing (["'])quote/.exec(message)?.[1];
      if (quote) {
        return { reason: 'yamlCloseQuote', char: quote };
      }
      const end = /end with an? ([}\]])/.exec(message)?.[1];
      if (end) {
        return { reason: 'yamlFlowEnd', char: end };
      }
      if (/followed by map values/.test(message)) {
        return { reason: 'yamlKeyNeedsValue' };
      }
      return code === 'BAD_INDENT' ? { reason: 'yamlBadIndent' } : null;
    }
    default:
      return null;
  }
}

/**
 * The first duplicate scalar key in any mapping of `doc`, as an error. The
 * `yaml` package's own `uniqueKeys` check compares every key with every
 * earlier one, which takes seconds on a sheet of tens of thousands of lines;
 * a set per mapping gives the same answer for plain keys in linear time.
 */
function firstDuplicateKey(doc: Document): { offset: number; name: string } | null {
  let found: { offset: number; name: string } | null = null;
  visit(doc, {
    Map(_, map) {
      if (!isMap(map)) {
        return undefined;
      }
      const seen = new Set<string>();
      for (const pair of map.items) {
        if (!isScalar(pair.key)) {
          continue;
        }
        const key = `${typeof pair.key.value}:${String(pair.key.value)}`;
        if (seen.has(key)) {
          found = { offset: pair.key.range?.[0] ?? 0, name: String(pair.key.value) };
          return visit.BREAK;
        }
        seen.add(key);
      }
      return undefined;
    },
  });
  return found;
}

/**
 * Does a continuation line of a multi-line plain value look like it was
 * meant to be its own entry? YAML folds a more-indented line into the value
 * above it, so `- item` or `key: value` indented one step too far, or a stray
 * bracket, parses "successfully" as part of that value. Real prose rarely
 * starts a wrapped line with those, so they are reported as likely mistakes.
 */
function looksLikeMisplacedEntry(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    trimmed === '-' ||
    trimmed.startsWith('- ') ||
    /^[{}[\],]/.test(trimmed) ||
    /^[^\s#'"{}[\],&*!|>%@`-][^#]*?:(\s|$)/.test(trimmed)
  );
}

/** Problems the parser accepts but a person almost never means (see {@link validateYaml}). */
function firstLikelyMistake(text: string, doc: Document): SourceProblem | null {
  let found: SourceProblem | null = null;
  visit(doc, {
    Scalar(_, node) {
      if (node.type !== Scalar.PLAIN || !node.range) {
        return undefined;
      }
      const [start, end] = node.range;
      const source = text.slice(start, end);
      const firstBreak = source.indexOf('\n');
      if (firstBreak === -1) {
        return undefined;
      }
      let lineStart = start + firstBreak + 1;
      for (const line of source.slice(firstBreak + 1).split('\n')) {
        if (looksLikeMisplacedEntry(line)) {
          const offset = lineStart + (line.length - line.trimStart().length);
          const valueLine = lineColOf(text, start).line;
          found = {
            message: `This line is read as part of the value on line ${valueLine}; check its indentation`,
            offset,
            count: 1,
            detail: { kind: 'continuation', valueLine },
            ...lineColOf(text, offset),
          };
          return visit.BREAK;
        }
        lineStart += line.length + 1;
      }
      return undefined;
    },
    Alias(_, alias) {
      if (alias.resolve(doc) !== undefined) {
        return undefined;
      }
      const offset = alias.range?.[0] ?? 0;
      found = {
        message: `Unknown alias *${alias.source}: no anchor &${alias.source} before it`,
        offset,
        count: 1,
        detail: { kind: 'unknownAlias', name: alias.source },
        ...lineColOf(text, offset),
      };
      return visit.BREAK;
    },
  });
  return found;
}

/**
 * The first YAML syntax error in `text` (across every `---` document), or
 * null when it parses or is blank. Duplicate keys, tab indentation and
 * aliases with no anchor count as errors, and so does a line that YAML folds
 * into the value above it but that looks like its own entry (a `- item` or
 * `key: value` indented too far) — valid YAML, but almost always a mistake,
 * and otherwise the check would say "no errors" for text that is plainly not
 * what was meant.
 */
export function validateYaml(text: string): SourceProblem | null {
  if (text.trim() === '') {
    return null;
  }
  const docs = parseAllDocuments(text, { uniqueKeys: false });
  const errors = docs.flatMap((doc) => doc.errors);
  const first = errors[0];
  if (first) {
    const offset = first.pos[0];
    // The package appends " at line L, column C:" and a code frame; the
    // editor shows the position itself.
    const message = first.message.split('\n')[0].replace(/\s*at line \d+, column \d+:?$/, '');
    const known = yamlReason(first.code, message, text[offset] ?? '');
    return {
      message,
      offset,
      count: errors.length,
      ...(known ? { detail: { kind: 'reason' as const, ...known } } : {}),
      ...lineColOf(text, offset),
    };
  }
  for (const doc of docs) {
    const duplicate = firstDuplicateKey(doc);
    if (duplicate) {
      return {
        message: 'Map keys must be unique',
        offset: duplicate.offset,
        count: 1,
        detail: { kind: 'reason', reason: 'duplicateKey', name: duplicate.name },
        ...lineColOf(text, duplicate.offset),
      };
    }
    const mistake = firstLikelyMistake(text, doc);
    if (mistake) {
      return mistake;
    }
  }
  return null;
}
