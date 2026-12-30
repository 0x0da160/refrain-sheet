// SPDX-License-Identifier: MIT
/**
 * Syntax colours for code: SQL, scripts, settings files, markup and logs, in
 * the text worksheet's editor (`src/ui/source/line-reader.ts`) and, through
 * `syntax-highlight.ts`, in the Markdown preview's code blocks. Like
 * `data-syntax.ts` it reads one line at a time with a small state between
 * lines, never builds HTML and never refuses text.
 *
 * One scanner reads every language from its `CodeSpec`: how comments and
 * strings are written, and which words are its own. It is not a parser, so a
 * place where a language gives a sign a second meaning (a regular expression
 * in JavaScript) can be coloured wrongly, but only to the end of its line:
 * a string runs on to the next line only where the language lets it.
 * Settings files and markup, which are not made of words, have their own.
 */
import { START_STATE, type DataLineState, type DataLineTokens, type DataToken } from './data-syntax';

/** The languages a file can be in. */
export type CodeLanguage =
  | 'sql'
  | 'log'
  | 'ini'
  | 'toml'
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'css'
  | 'html'
  | 'bash'
  | 'powershell'
  | 'batch'
  | 'vba'
  | 'rust'
  | 'go';

type TokenKind = DataToken['kind'];

interface StringSpec {
  readonly open: string;
  readonly close: string;
  /** What takes the meaning from a closing sign: this character before it, or (`double`) the sign itself. */
  readonly escape: '\\' | '`' | 'double' | null;
  /** Whether it runs on over the end of a line. */
  readonly lines: boolean;
}

interface CodeSpec {
  /** What starts a comment to the end of the line, and where it may stand (anywhere unless said). */
  readonly comments: readonly { readonly mark: RegExp; readonly at?: (before: string) => boolean }[];
  readonly blocks: readonly (readonly [string, string])[];
  /** Longer opening signs first. */
  readonly strings: readonly StringSpec[];
  /** What is not a word, tried in this order at every place outside comments and strings. */
  readonly signs: readonly (readonly [RegExp, TokenKind])[];
  readonly words: ReadonlyMap<string, TokenKind>;
  readonly ignoreCase: boolean;
  readonly word: RegExp;
}

const WORD = /[\p{L}_$][\p{L}\p{M}\p{N}_$]*/uy;
const WORD_WITH_HYPHENS = /[\p{L}_-][\p{L}\p{M}\p{N}_-]*/uy;
const NUMBER = /0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

const words = (list: string, kind: TokenKind = 'keyword'): [string, TokenKind][] =>
  list
    .trim()
    .split(/\s+/)
    .map((word) => [word, kind]);

const string = (
  sign: string,
  escape: StringSpec['escape'] = '\\',
  lines = false,
  close = sign,
): StringSpec => ({ open: sign, close, escape, lines });

const spec = (parts: Partial<CodeSpec>): CodeSpec => ({
  comments: [],
  blocks: [],
  strings: [string('"'), string("'")],
  signs: [[NUMBER, 'number']],
  words: new Map(),
  ignoreCase: false,
  word: WORD,
  ...parts,
});

const C_COMMENTS = { comments: [{ mark: /\/\//y }], blocks: [['/*', '*/']] } as const;

const JAVASCRIPT_WORDS = `
  as async await break case catch class const continue debugger default delete do else enum export extends false
  finally for from function if implements import in instanceof interface let namespace new null of private
  protected public readonly return static super switch this throw true try type typeof undefined var void while
  with yield`;

const JAVASCRIPT = spec({
  ...C_COMMENTS,
  strings: [string('"'), string("'"), string('`', '\\', true)],
  words: new Map(words(JAVASCRIPT_WORDS)),
});

/** A `#` inside a word or an expansion (`a#b`, `$#`, `${x#y}`) starts no comment. */
const afterSpace = (before: string): boolean => /(?:^|[\s;(){}&|])$/.test(before);
const REM = /rem(?![\p{L}\p{N}_])/iuy;
/** Where a command starts in a batch file: at the line's start, or after `&`, `|`, `(` or `@`. */
const atCommand = (before: string): boolean => /(?:^|[&|(@])\s*$/.test(before);
const atLineStart = (before: string): boolean => before.trim() === '';

/** The languages, and the two whose code blocks the Markdown preview colours this way too. */
const SPECS: Readonly<Record<CodeLanguage | 'json' | 'yaml', CodeSpec>> = {
  javascript: JAVASCRIPT,
  typescript: JAVASCRIPT,
  json: spec({ words: new Map(words('true false null')) }),
  yaml: spec({ comments: [{ mark: /#/y, at: afterSpace }] }),
  css: spec({
    blocks: C_COMMENTS.blocks,
    signs: [
      [/@[\p{L}-]+/uy, 'keyword'],
      [/[\p{L}-]+(?=\s*:\s)/uy, 'key'],
      [NUMBER, 'number'],
    ],
    word: WORD_WITH_HYPHENS,
  }),
  html: spec({}), // `markupLine` reads it.
  ini: spec({}), // `settingsLine` reads it.
  // `settingsLine` reads the start of its lines.
  toml: spec({
    comments: [{ mark: /#/y }],
    strings: [string('"""', '\\', true), string("'''", null, true), string('"'), string("'", null)],
    signs: [[/[+-]?\d[\w.:+-]*/y, 'number']],
    words: new Map(words('true false', 'literal')),
  }),
  python: spec({
    comments: [{ mark: /#/y }],
    strings: [string('"""', '\\', true), string("'''", '\\', true), string('"'), string("'")],
    words: new Map(
      words(`
        and as assert async await break class continue def del elif else except False finally for from global if
        import in is lambda None nonlocal not or pass raise return True try while with yield`),
    ),
  }),
  bash: spec({
    comments: [{ mark: /#/y, at: afterSpace }],
    strings: [string('"', '\\', true), string("'", null, true)],
    signs: [
      [/\$(?:\{[^}]*\}|\w+|[@*#?$!-])/y, 'variable'],
      [NUMBER, 'number'],
    ],
    words: new Map(
      words(
        'case do done echo elif else esac exit export fi for function if in local return set shift then until while',
      ),
    ),
    word: WORD_WITH_HYPHENS,
  }),
  sql: spec({
    comments: [{ mark: /--/y }],
    blocks: [['/*', '*/']],
    strings: [string("'", 'double', true), string('"', 'double'), string('`', 'double')],
    words: new Map(
      words(`
        add all alter and any as asc begin between by case cast check column commit constraint create cross
        database declare default delete desc distinct drop else end except exec execute exists false fetch first
        for foreign from full function grant group having if in index inner insert intersect into is join key left
        like limit loop merge minus natural next not null offset on only or order outer over partition primary
        procedure recursive references replace return returns revoke right rollback row rows select set some table
        temporary then top transaction trigger true truncate union unique update using values view when where while
        with
        bigint boolean char date datetime decimal double float int integer numeric nvarchar real smallint text
        time timestamp varchar`),
    ),
    ignoreCase: true,
  }),
  powershell: spec({
    comments: [{ mark: /#/y, at: afterSpace }],
    blocks: [['<#', '#>']],
    strings: [
      string('@"', null, true, '"@'),
      string("@'", null, true, "'@"),
      string('"', '`', true),
      string("'", 'double', true),
    ],
    signs: [
      [/\$(?:\{[^}]*\}|[\p{L}\p{N}_?$^][\p{L}\p{N}_]*(?::[\p{L}\p{N}_]+)?)/uy, 'variable'],
      [
        /-[ci]?(?:eq|ne|gt|ge|lt|le|(?:not)?(?:like|match|contains|in)|replace|split|join|and|or|xor|not|is|isnot|as|f)(?![\w-])/iy,
        'keyword',
      ],
      // A parameter's name is no keyword: `-Filter`.
      [/-\p{L}[\p{L}\p{N}]*/uy, 'plain'],
      [NUMBER, 'number'],
    ],
    words: new Map(
      words(`
        begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach
        function if in param process return switch throw trap try until using while`),
    ),
    ignoreCase: true,
    // A command's name is one word, hyphens and all: the `in` of `Sort-In` is none.
    word: /[\p{L}_][\p{L}\p{N}_-]*/uy,
  }),
  batch: spec({
    comments: [
      { mark: REM, at: atCommand },
      { mark: /::/y, at: atLineStart },
    ],
    strings: [string('"', null)],
    signs: [
      [/%%~?[a-zA-Z]+|%~?[a-zA-Z]*[0-9*]|%[^%\s][^%]*%|![^!\s]+!/y, 'variable'],
      [NUMBER, 'number'],
    ],
    words: new Map(
      words(`
        call cd copy defined del do echo else endlocal equ errorlevel exist exit for geq goto gtr if in leq lss md
        mkdir move neq not off on pause popd pushd rd ren rmdir set setlocal shift start xcopy`),
    ),
    ignoreCase: true,
  }),
  vba: spec({
    comments: [{ mark: /'/y }, { mark: REM, at: (before) => /(?:^|:)\s*$/.test(before) }],
    strings: [string('"', 'double')],
    signs: [
      [/&[hH][0-9a-fA-F]+&?/y, 'number'],
      [NUMBER, 'number'],
    ],
    words: new Map(
      words(`
        and as boolean byref byte byval call case class const currency date declare dim do double each else elseif
        empty end enum erase error event exit explicit false for friend function get gosub goto if implements in
        integer is let like long loop me mod new next not nothing null object on option optional or paramarray
        preserve private property public raiseevent redim resume return select set single static step stop string
        sub then to true type until variant wend while with withevents xor`),
    ),
    ignoreCase: true,
  }),
  rust: spec({
    ...C_COMMENTS,
    strings: [string('"', '\\', true)],
    signs: [
      [/'(?:\\[^']+|[^\\'])'/uy, 'string'],
      [/'\w+/y, 'variable'],
      [NUMBER, 'number'],
    ],
    words: new Map(
      words(`
        as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod
        move mut pub ref return self Self static struct super trait true type unsafe use where while`),
    ),
  }),
  go: spec({
    ...C_COMMENTS,
    strings: [string('"'), string("'"), string('`', null, true)],
    words: new Map(
      words(`
        break case chan const continue default defer else fallthrough false for func go goto if import interface
        map nil package range return select struct switch true type var`),
    ),
  }),
  // A log is prose: an apostrophe opens nothing, and only the levels worth finding stand out.
  log: spec({
    strings: [],
    signs: [],
    words: new Map([
      ...words('critical error fatal severe エラー', 'alert'),
      ...words('warn warning 警告', 'number'),
    ]),
    ignoreCase: true,
  }),
};

/** Tokens of one line of text in `language`, given the state the previous line left. */
export function tokenizeCodeLine(
  language: CodeLanguage | 'json' | 'yaml',
  line: string,
  state: DataLineState,
): DataLineTokens {
  const tokens: DataToken[] = [];
  const read =
    language === 'html' ? markupLine : language === 'ini' || language === 'toml' ? settingsLine : codeLine;
  const left = read(line, state, tokens, language);
  return { tokens, state: left };
}

/** Adds the tokens of a line, read on from `from`, and returns the state it leaves. */
type Reader = (
  line: string,
  state: DataLineState,
  tokens: DataToken[],
  language: CodeLanguage | 'json' | 'yaml',
  from?: number,
) => DataLineState;

/** The end of a match of the sticky `pattern` at `at`, or -1. */
function matchEnd(pattern: RegExp, line: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(line) ? pattern.lastIndex : -1;
}

/** Where the string that is open at `from` ends, after its closing sign; -1 when not on this line. */
function stringEnd({ close, escape }: StringSpec, line: string, from: number): number {
  for (let i = from; i < line.length; i += 1) {
    if (escape !== null && escape !== 'double' && line[i] === escape) {
      i += 1;
    } else if (line.startsWith(close, i)) {
      if (escape === 'double' && line.startsWith(close, i + close.length)) {
        i += close.length;
      } else {
        return i + close.length;
      }
    }
  }
  return -1;
}

/**
 * A line of a language with a `CodeSpec`. The state is what is open at its end:
 * `c0`, the first of the block comments, or `s1`, the second of the strings.
 */
const codeLine: Reader = (line, state, tokens, language, from = 0) => {
  const { blocks, strings, comments, signs, word, words: own, ignoreCase } = SPECS[language];
  const compared = ignoreCase ? line.toLowerCase() : line;
  /** Reads what is open from `at`, opened at `start`; the place after it, or -1 when the line ends inside. */
  const readOpen = (open: DataLineState, start: number, at: number): number => {
    const index = Number(open.slice(1));
    const comment = open.startsWith('c');
    const close = comment ? line.indexOf(blocks[index][1], at) : stringEnd(strings[index], line, at);
    const end = comment && close >= 0 ? close + blocks[index][1].length : close;
    tokens.push({ kind: comment ? 'comment' : 'string', from: start, to: end < 0 ? line.length : end });
    return end;
  };

  let i = from;
  if (state !== START_STATE) {
    i = readOpen(state, 0, 0);
    if (i < 0) {
      return state;
    }
  }
  scan: while (i < line.length) {
    if (comments.some(({ mark, at }) => matchEnd(mark, line, i) > i && (at?.(line.slice(0, i)) ?? true))) {
      tokens.push({ kind: 'comment', from: i, to: line.length });
      return START_STATE;
    }
    for (let k = 0; k < blocks.length; k += 1) {
      if (line.startsWith(blocks[k][0], i)) {
        const end = readOpen(`c${k}`, i, i + blocks[k][0].length);
        if (end < 0) {
          return `c${k}`;
        }
        i = end;
        continue scan;
      }
    }
    for (let k = 0; k < strings.length; k += 1) {
      if (line.startsWith(strings[k].open, i)) {
        const end = readOpen(`s${k}`, i, i + strings[k].open.length);
        if (end < 0) {
          return strings[k].lines ? `s${k}` : START_STATE;
        }
        i = end;
        continue scan;
      }
    }
    for (const [pattern, kind] of signs) {
      const end = matchEnd(pattern, line, i);
      if (end > i) {
        tokens.push({ kind, from: i, to: end });
        i = end;
        continue scan;
      }
    }
    const end = matchEnd(word, line, i);
    if (end > i) {
      const kind = own.get(compared.slice(i, end));
      if (kind !== undefined) {
        tokens.push({ kind, from: i, to: end });
      }
      i = end;
    } else {
      i += 1;
    }
  }
  return START_STATE;
};

/**
 * A line of a settings file: a section, or a key and its value. In an INI
 * file a `#` or `;` after a value belongs to it, so only TOML's values are
 * read as code.
 */
const settingsLine: Reader = (line, state, tokens, language) => {
  const toml = language === 'toml';
  if (state !== START_STATE) {
    return codeLine(line, state, tokens, language);
  }
  const start = line.length - line.trimStart().length;
  if (!toml && /[#;!]/.test(line[start] ?? '')) {
    tokens.push({ kind: 'comment', from: start, to: line.length });
    return START_STATE;
  }
  const section = matchEnd(toml ? /\[\[?[^[\],]+\]\]?(?=\s*(?:#|$))/y : /\[.*\]/y, line, start);
  const key = section > 0 ? -1 : matchEnd(/(?:"[^"]*"|[^=:"#]*[^=:"#\s])(?=\s*(?:=|:\s))/y, line, start);
  const end = Math.max(section, key, 0);
  if (end > 0) {
    tokens.push({ kind: section > 0 ? 'keyword' : 'key', from: start, to: end });
  }
  if (toml) {
    return codeLine(line, state, tokens, language, end);
  }
  settingsValue(line, end + (/^\s*[=:]?\s*/.exec(line.slice(end))?.[0].length ?? 0), tokens);
  return START_STATE;
};

/** An INI file's value is all one: a quoted string, a number, a yes or no, or text. */
function settingsValue(line: string, from: number, tokens: DataToken[]): void {
  const value = line.slice(from).trimEnd();
  const kind = /^(?:"[^"]*"|'[^']*')$/.test(value)
    ? 'string'
    : /^[+-]?\d+(?:\.\d+)?$/.test(value)
      ? 'number'
      : /^(?:true|false|yes|no|on|off)$/i.test(value)
        ? 'literal'
        : null;
  if (kind !== null) {
    tokens.push({ kind, from, to: from + value.length });
  }
}

/** A line of markup while it is read: what has been read is up to `at`. */
interface MarkupScan {
  readonly line: string;
  readonly tokens: DataToken[];
  at: number;
  /** What is open: a comment (`c`), a CDATA section (`d`), a tag (`t`), a quoted value in one (`t"`, `t'`), or nothing. */
  open: string;
  /** The element whose content is another language, left plain, once the tag that opens it closes. */
  foreign: string;
}

const FOREIGN = /^(?:script|style)$/i;

/** Reads up to `to` (the line's end when it is -1) as one token, or with no colour for a `kind` of null. */
function take(scan: MarkupScan, kind: TokenKind | null, to: number): void {
  const end = to < 0 ? scan.line.length : to;
  if (kind !== null && end > scan.at) {
    scan.tokens.push({ kind, from: scan.at, to: end });
  }
  scan.at = end;
}

/** Reads on from `from` to the end of `close`, after which `next` is open. */
function takeOpen(scan: MarkupScan, kind: TokenKind, close: string, from: number, next: string): void {
  const end = scan.line.indexOf(close, from);
  take(scan, kind, end < 0 ? -1 : end + close.length);
  if (end >= 0) {
    scan.open = next;
  }
}

/** The next piece of a tag: a name, a value or its end. */
function tagPiece(scan: MarkupScan): void {
  const { line, at } = scan;
  const char = line[at];
  const name = matchEnd(/[^\s"'=<>/?]+/y, line, at);
  if (char === '>') {
    if (line[at - 1] === '/') {
      scan.foreign = '';
    }
    take(scan, 'punct', at + 1);
    scan.open = '';
  } else if (char === '"' || char === "'") {
    scan.open = `t${char}`;
    takeOpen(scan, 'string', char, at + 1, 't');
  } else {
    take(scan, name > at ? 'variable' : null, Math.max(name, at + 1));
  }
}

/** The next piece outside a tag. */
function contentPiece(scan: MarkupScan): void {
  const { line, at, foreign } = scan;
  if (foreign !== '') {
    const end = line.toLowerCase().indexOf(`</${foreign.toLowerCase()}`, at);
    take(scan, null, end);
    scan.foreign = end < 0 ? foreign : '';
  } else if (line.startsWith('<!--', at)) {
    scan.open = 'c';
    takeOpen(scan, 'comment', '-->', at + 4, '');
  } else if (line.startsWith('<![CDATA[', at)) {
    take(scan, 'punct', at + 9);
    scan.open = 'd';
  } else {
    const mark = matchEnd(/<[/?!]?(?=\p{L})/uy, line, at);
    const entity = matchEnd(/&#?\w+;/y, line, at);
    if (mark > at) {
      take(scan, 'punct', mark);
      take(scan, 'keyword', matchEnd(/[^\s"'=<>/?]+/y, line, mark));
      const name = line.slice(mark, scan.at);
      scan.foreign = mark === at + 1 && FOREIGN.test(name) ? name : '';
      scan.open = 't';
    } else {
      take(scan, entity > at ? 'literal' : null, Math.max(entity, at + 1));
    }
  }
}

/** A line of HTML or XML. The state is what is open at its end, and after a `:` the foreign element, as in `t:script`. */
const markupLine: Reader = (line, state, tokens) => {
  const [open, foreign = ''] = state.split(':');
  const scan: MarkupScan = { line, tokens, at: 0, open, foreign };
  while (scan.at < line.length) {
    if (scan.open === 'c') {
      takeOpen(scan, 'comment', '-->', scan.at, '');
    } else if (scan.open === 'd') {
      const end = line.indexOf(']]>', scan.at);
      take(scan, null, end);
      takeOpen(scan, 'punct', ']]>', scan.at, '');
    } else if (scan.open.length > 1) {
      takeOpen(scan, 'string', scan.open[1], scan.at, 't');
    } else if (scan.open === 't') {
      tagPiece(scan);
    } else {
      contentPiece(scan);
    }
  }
  return scan.foreign === '' ? scan.open : `${scan.open}:${scan.foreign}`;
};
