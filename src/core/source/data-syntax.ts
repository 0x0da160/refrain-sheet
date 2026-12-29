// SPDX-License-Identifier: MIT
/**
 * Syntax colours for the JSON and YAML worksheets' editor
 * (`src/ui/source/code-layer.ts`): each line of the text split into tokens —
 * keys, strings, numbers, literals (true, false, null), punctuation,
 * comments, YAML anchors, aliases and tags, and document markers — so the
 * editor can colour them. DOM-free and side-effect free; it never builds
 * HTML: a token is a kind and a span of offsets into its line, and the UI
 * sets the text with `textContent`.
 *
 * It reads one line at a time and carries a small state from line to line
 * (a YAML block scalar, a quoted string or a flow collection that runs on),
 * so an edit re-reads only the lines from the edit down to the first line
 * whose state did not change. It is a highlighter, not a parser: it never
 * refuses text, and text with a syntax error is still coloured as well as it
 * reads; the syntax check (`validation.ts`) says what is wrong.
 */

/** The languages the editor colours. */
export type DataLanguage = 'json' | 'yaml';

/**
 * What a token is; the editor gives each kind a colour (design system:
 * `--syntax-*`). The last three are only in code (`code-syntax.ts`).
 */
type DataTokenKind =
  | 'key'
  | 'string'
  | 'number'
  | 'literal'
  | 'punct'
  | 'comment'
  | 'anchor'
  | 'tag'
  | 'marker'
  | 'plain'
  | 'keyword'
  | 'variable'
  | 'alert';

/** One token: a kind and its span in its line (`from` inclusive, `to` exclusive). */
export interface DataToken {
  readonly kind: DataTokenKind;
  readonly from: number;
  readonly to: number;
}

/**
 * What one line leaves open for the next, as a short string so two states
 * compare with `===`. Empty when nothing is open (always so for JSON).
 */
export type DataLineState = string;

/** The state before the first line. */
export const START_STATE: DataLineState = '';

/** One line's tokens and the state it leaves for the next line. */
export interface DataLineTokens {
  readonly tokens: readonly DataToken[];
  readonly state: DataLineState;
}

/** Tokens of one line of text, given the state the previous line left. */
export function tokenizeDataLine(language: DataLanguage, line: string, state: DataLineState): DataLineTokens {
  return language === 'json' ? { tokens: jsonLine(line), state: START_STATE } : yamlLine(line, state);
}

/** Every line's tokens, top to bottom (lines split at `\n`; a `\r` before it is whitespace). */
export function tokenizeData(language: DataLanguage, text: string): DataToken[][] {
  let state = START_STATE;
  return text.split('\n').map((line) => {
    const result = tokenizeDataLine(language, line, state);
    state = result.state;
    return [...result.tokens];
  });
}

const JSON_NUMBER_RE = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD_RE = /[A-Za-z_][A-Za-z0-9_]*/y;
const JSON_LITERALS = new Set(['true', 'false', 'null']);

function isSpace(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\r';
}

/** The end of a string that opens at `from` (`quote` there), or the line's end when it does not close. */
function stringEnd(line: string, from: number, quote: string): { end: number; closed: boolean } {
  let i = from + 1;
  while (i < line.length) {
    const char = line[i];
    if (quote === '"' && char === '\\') {
      i += 2;
      continue;
    }
    if (char === quote) {
      // A doubled single quote is an escaped one in YAML.
      if (quote === "'" && line[i + 1] === "'") {
        i += 2;
        continue;
      }
      return { end: i + 1, closed: true };
    }
    i += 1;
  }
  return { end: line.length, closed: false };
}

function skipSpaces(line: string, from: number): number {
  let i = from;
  while (isSpace(line[i])) {
    i += 1;
  }
  return i;
}

function jsonLine(line: string): DataToken[] {
  const tokens: DataToken[] = [];
  let i = 0;
  while (i < line.length) {
    i = skipSpaces(line, i);
    if (i >= line.length) {
      break;
    }
    const char = line[i];
    if ('{}[],:'.includes(char)) {
      tokens.push({ kind: 'punct', from: i, to: i + 1 });
      i += 1;
      continue;
    }
    if (char === '"') {
      const { end } = stringEnd(line, i, '"');
      const isKey = line[skipSpaces(line, end)] === ':';
      tokens.push({ kind: isKey ? 'key' : 'string', from: i, to: end });
      i = end;
      continue;
    }
    JSON_NUMBER_RE.lastIndex = i;
    const number = JSON_NUMBER_RE.exec(line);
    if (number) {
      tokens.push({ kind: 'number', from: i, to: i + number[0].length });
      i += number[0].length;
      continue;
    }
    WORD_RE.lastIndex = i;
    const word = WORD_RE.exec(line);
    if (word) {
      const end = i + word[0].length;
      tokens.push({ kind: JSON_LITERALS.has(word[0]) ? 'literal' : 'plain', from: i, to: end });
      i = end;
      continue;
    }
    // Anything else is not JSON: one character, left uncoloured.
    tokens.push({ kind: 'plain', from: i, to: i + 1 });
    i += 1;
  }
  return tokens;
}

/* ---------------------------------------------------------------------------
   YAML
   ------------------------------------------------------------------------ */

/** The YAML state, unpacked: an open block scalar, quoted string, or flow collections. */
interface YamlState {
  /** Lines indented past this column are a block scalar's text (-2: none; -1: a top-level one). */
  block: number;
  /** An open quoted string's quote. */
  quote: '"' | "'" | null;
  /** How many flow collections (`[`, `{`) are open. */
  flow: number;
}

function readYamlState(state: DataLineState): YamlState {
  const parsed: YamlState = { block: -2, quote: null, flow: 0 };
  for (const part of state.split(';')) {
    const value = part.slice(1);
    if (part.startsWith('b')) {
      parsed.block = Number(value);
    } else if (part.startsWith('q')) {
      parsed.quote = value === "'" ? "'" : '"';
    } else if (part.startsWith('f')) {
      parsed.flow = Number(value);
    }
  }
  return parsed;
}

function writeYamlState(state: YamlState): DataLineState {
  const parts: string[] = [];
  if (state.block !== -2) {
    parts.push(`b${state.block}`);
  }
  if (state.quote) {
    parts.push(`q${state.quote}`);
  }
  if (state.flow > 0) {
    parts.push(`f${state.flow}`);
  }
  return parts.join(';');
}

/** Plain scalars YAML 1.2 reads as true, false or null (the core schema). */
const YAML_LITERALS = new Set([
  'true',
  'True',
  'TRUE',
  'false',
  'False',
  'FALSE',
  'null',
  'Null',
  'NULL',
  '~',
]);
/** Plain scalars YAML 1.2 reads as numbers: integers, octal, hex, floats, infinities and not-a-number. */
const YAML_NUMBER_RE =
  /^(?:[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;

function plainKind(text: string): DataTokenKind {
  if (YAML_LITERALS.has(text)) {
    return 'literal';
  }
  return YAML_NUMBER_RE.test(text) ? 'number' : 'string';
}

/** Whether a `:` at `at` separates a key from its value: followed by a space, the line's end, or (in a flow) a flow indicator. */
function isMappingColon(line: string, at: number, flow: number): boolean {
  const next = line[at + 1];
  return next === undefined || isSpace(next) || (flow > 0 && ',]}'.includes(next));
}

/** Where a plain scalar from `from` ends (before trailing spaces). */
function plainEnd(line: string, from: number, flow: number): number {
  let i = from;
  let end = from;
  while (i < line.length) {
    const char = line[i];
    if (char === '#' && isSpace(line[i - 1])) {
      break;
    }
    if (char === ':' && isMappingColon(line, i, flow)) {
      break;
    }
    if (flow > 0 && ',[]{}'.includes(char)) {
      break;
    }
    i += 1;
    if (!isSpace(char)) {
      end = i;
    }
  }
  return end;
}

/** What a YAML line's scan carries from one token to the next. */
interface YamlScan {
  readonly line: string;
  readonly state: YamlState;
  readonly tokens: DataToken[];
  /** Where the last key or sequence entry on this line starts: a block scalar after it is indented past this. */
  parent: number;
  /** Only indicators so far on this line (so a `-` here is a sequence entry). */
  atStart: boolean;
}

/**
 * The part of a line that the line above decides: a block scalar's text, the
 * rest of a quoted string, or a document marker or directive. Where the
 * line's own tokens start, or null when the whole line is done.
 */
function yamlLineStart(line: string, state: YamlState, tokens: DataToken[], indent: number): number | null {
  // A block scalar's text runs on while lines are blank or indented past its parent.
  if (state.block !== -2) {
    if (indent >= line.length) {
      return null;
    }
    if (indent > state.block) {
      tokens.push({ kind: 'string', from: indent, to: line.length });
      return null;
    }
    state.block = -2;
  }
  // A quoted string left open by the line above.
  if (state.quote) {
    const { end, closed } = stringEnd(line, -1, state.quote);
    tokens.push({ kind: 'string', from: 0, to: end });
    if (!closed) {
      return null;
    }
    state.quote = null;
    return end;
  }
  if (state.flow === 0 && /^(?:---|\.\.\.)(?=\s|$)/.test(line)) {
    tokens.push({ kind: 'marker', from: 0, to: 3 });
    return 3;
  }
  if (state.flow === 0 && line.startsWith('%')) {
    tokens.push({ kind: 'marker', from: 0, to: line.length });
    return null;
  }
  return 0;
}

/**
 * A comment, an indicator (`- ? : [ ] { } ,`) or a block scalar's header
 * (`|`, `>-`) at `i`: where the next token starts, or null when there is
 * none of these at `i`.
 */
function yamlIndicator(scan: YamlScan, i: number): number | null {
  const { line, state, tokens } = scan;
  const char = line[i];
  const next = line[i + 1];
  if (char === '#' && (i === 0 || isSpace(line[i - 1]))) {
    tokens.push({ kind: 'comment', from: i, to: line.length });
    return line.length;
  }
  if (
    state.flow === 0 &&
    (char === '-' || char === '?') &&
    (next === undefined || isSpace(next)) &&
    scan.atStart
  ) {
    tokens.push({ kind: 'punct', from: i, to: i + 1 });
    scan.parent = i;
    return i + 1;
  }
  if (char === ':' && isMappingColon(line, i, state.flow)) {
    tokens.push({ kind: 'punct', from: i, to: i + 1 });
    scan.atStart = false;
    return i + 1;
  }
  if (char === '[' || char === '{') {
    state.flow += 1;
    tokens.push({ kind: 'punct', from: i, to: i + 1 });
    scan.atStart = false;
    return i + 1;
  }
  if (char === ']' || char === '}' || (char === ',' && state.flow > 0)) {
    if (char !== ',') {
      state.flow = Math.max(0, state.flow - 1);
    }
    tokens.push({ kind: 'punct', from: i, to: i + 1 });
    return i + 1;
  }
  if ((char === '|' || char === '>') && state.flow === 0) {
    let end = i + 1;
    while (end < line.length && /[-+0-9]/.test(line[end])) {
      end += 1;
    }
    tokens.push({ kind: 'punct', from: i, to: end });
    state.block = scan.parent;
    return end;
  }
  return null;
}

/**
 * An anchor, alias or tag, a quoted string, or a plain scalar at `i` (a key
 * when a mapping colon follows it): where the next token starts.
 */
function yamlScalar(scan: YamlScan, i: number): number {
  const { line, state, tokens } = scan;
  const char = line[i];
  if (char === '&' || char === '*' || char === '!') {
    let end = i + 1;
    while (end < line.length && !isSpace(line[end]) && !(state.flow > 0 && ',[]{}'.includes(line[end]))) {
      end += 1;
    }
    tokens.push({ kind: char === '!' ? 'tag' : 'anchor', from: i, to: end });
    scan.atStart = false;
    return end;
  }
  const quoted = char === '"' || char === "'";
  const { end, closed } = quoted
    ? stringEnd(line, i, char)
    : { end: Math.max(i + 1, plainEnd(line, i, state.flow)), closed: true };
  const after = skipSpaces(line, end);
  const isKey = closed && line[after] === ':' && isMappingColon(line, after, state.flow);
  const kind: DataTokenKind = isKey ? 'key' : quoted ? 'string' : plainKind(line.slice(i, end));
  tokens.push({ kind, from: i, to: end });
  if (isKey) {
    scan.parent = i;
  }
  scan.atStart = false;
  if (!closed) {
    state.quote = char === "'" ? "'" : '"';
    return line.length;
  }
  return end;
}

function yamlLine(line: string, before: DataLineState): DataLineTokens {
  const state = readYamlState(before);
  const tokens: DataToken[] = [];
  const indent = skipSpaces(line, 0);
  const start = yamlLineStart(line, state, tokens, indent);
  if (start === null) {
    return { tokens, state: writeYamlState(state) };
  }
  const scan: YamlScan = {
    line,
    state,
    tokens,
    parent: start === 3 && tokens[0]?.kind === 'marker' ? -1 : indent,
    atStart: true,
  };
  let i = start;
  while (i < line.length) {
    i = skipSpaces(line, i);
    if (i < line.length) {
      i = yamlIndicator(scan, i) ?? yamlScalar(scan, i);
    }
  }
  return { tokens, state: writeYamlState(state) };
}

/* ---------------------------------------------------------------------------
   Brackets
   ------------------------------------------------------------------------ */

/** A bracket the tokenizer found, by its offset in the whole text. */
export interface DataBracket {
  readonly offset: number;
  readonly char: '{' | '}' | '[' | ']';
}

const PARTNER: Record<DataBracket['char'], DataBracket['char']> = { '{': '}', '}': '{', '[': ']', ']': '[' };

/**
 * The bracket beside the caret and its partner, as offsets: the bracket just
 * after the caret first, then the one just before it. `brackets` are every
 * bracket the tokens hold, in order (a bracket inside a string or comment is
 * not one). Null when the caret is beside no bracket, or its partner is
 * missing or of the other kind.
 */
export function matchBracket(
  brackets: readonly DataBracket[],
  caret: number,
): { readonly at: number; readonly partner: number } | null {
  let index = brackets.findIndex((bracket) => bracket.offset === caret);
  if (index < 0) {
    index = brackets.findIndex((bracket) => bracket.offset === caret - 1);
  }
  if (index < 0) {
    return null;
  }
  const { char, offset } = brackets[index];
  const opens = char === '{' || char === '[';
  const step = opens ? 1 : -1;
  let depth = 0;
  for (let i = index + step; i >= 0 && i < brackets.length; i += step) {
    const other = brackets[i];
    const otherOpens = other.char === '{' || other.char === '[';
    if (otherOpens === opens) {
      depth += 1;
      continue;
    }
    if (depth > 0) {
      depth -= 1;
      continue;
    }
    return other.char === PARTNER[char] ? { at: offset, partner: other.offset } : null;
  }
  return null;
}
