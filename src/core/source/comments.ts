// SPDX-License-Identifier: MIT
/**
 * Edit > Lines > Toggle Comment: how each kind of code and settings file
 * writes a comment, and the changes that turn lines into comments and back.
 * Which comments are coloured is `code-syntax.ts`'s.
 */
import { codeLanguageOf } from './code-language';
import type { CodeLanguage } from './code-syntax';

/** A comment up to the end of its line. */
interface LineComment {
  readonly mark: string;
  /** The other ways the language starts one: they are taken off too. */
  readonly also?: RegExp;
}

/** A comment between two marks, over any number of lines. */
interface BlockComment {
  readonly open: string;
  readonly close: string;
}

export type CommentStyle = LineComment | BlockComment;

/** `insert` in place of the text from `from` to `to`. */
export interface TextChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

const HASH: CommentStyle = { mark: '#' };
const SLASHES: CommentStyle = { mark: '//' };

export const YAML_COMMENTS = HASH;
/** Markdown has none of its own; HTML's are not shown in it either. */
export const MARKDOWN_COMMENTS: CommentStyle = { open: '<!--', close: '-->' };

const STYLES: Readonly<Record<CodeLanguage, CommentStyle | null>> = {
  sql: { mark: '--' },
  log: null,
  ini: { mark: ';', also: /^#/ },
  toml: HASH,
  python: HASH,
  javascript: SLASHES,
  typescript: SLASHES,
  css: { open: '/*', close: '*/' },
  html: MARKDOWN_COMMENTS,
  bash: HASH,
  powershell: HASH,
  batch: { mark: 'REM', also: /^(?:rem(?=\s|$)|::)/i },
  vba: { mark: "'", also: /^rem(?=\s|$)/i },
  rust: SLASHES,
  go: SLASHES,
};

/** Settings files coloured as INI whose programs know no `;`. */
const HASH_SETTINGS = /\.(?:cfg|conf|properties|env)$/i;

/** How the code or settings file `name` writes a comment, or null when its kind has none. */
export function commentStyleOf(name: string): CommentStyle | null {
  if (HASH_SETTINGS.test(name)) {
    return { mark: '#', also: /^;/ };
  }
  const language = codeLanguageOf(name);
  return language && STYLES[language];
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * The changes that make `lines` (with `\n` between them) comments, or plain
 * lines again when every one of them is a comment. Blank lines stay as they
 * are, except one on its own.
 */
export function toggleComment(lines: readonly string[], style: CommentStyle): TextChange[] {
  return 'mark' in style ? toggleLineComments(lines, style) : toggleBlockComment(lines.join('\n'), style);
}

function toggleLineComments(lines: readonly string[], { mark, also }: LineComment): TextChange[] {
  const marked = (line: string): number => {
    const code = line.trimStart();
    // `REM` needs a space after it; the other marks are signs, which do not.
    const isMarked = code.startsWith(mark) && !(/\w$/.test(mark) && /^\w/.test(code.slice(mark.length)));
    return isMarked ? mark.length : (also?.exec(code)?.[0].length ?? 0);
  };
  const isBlank = (line: string): boolean => line.trim() === '';
  const written = lines.filter((line) => !isBlank(line));
  const removes = written.length > 0 && written.every((line) => marked(line) > 0);
  const column = Math.min(...(written.length > 0 ? written : lines).map(indentOf));
  const changes: TextChange[] = [];
  let at = 0;
  for (const line of lines) {
    if (removes && !isBlank(line)) {
      const from = indentOf(line);
      const to = from + marked(line);
      changes.push({ from: at + from, to: at + (line[to] === ' ' ? to + 1 : to), insert: '' });
    } else if (!removes && (!isBlank(line) || lines.length === 1)) {
      changes.push({ from: at + column, to: at + column, insert: `${mark} ` });
    }
    at += line.length + 1;
  }
  return changes;
}

function toggleBlockComment(text: string, { open, close }: BlockComment): TextChange[] {
  const from = indentOf(text);
  const to = Math.max(from, text.trimEnd().length);
  const start = from + open.length;
  const end = to - close.length;
  const isComment = start <= end && text.startsWith(open, from) && text.endsWith(close, to);
  // `/* a */ b /* c */` begins and ends like a comment and is not one.
  const inside = text.slice(start, end);
  const closes = inside.indexOf(close);
  const opens = inside.indexOf(open);
  if (!isComment || (closes >= 0 && (opens < 0 || closes < opens))) {
    return [
      { from, to: from, insert: `${open} ` },
      { from: to, to, insert: ` ${close}` },
    ];
  }
  const spaceAfterOpen = start < end && text[start] === ' ' ? 1 : 0;
  const spaceBeforeClose = end - 1 >= start + spaceAfterOpen && text[end - 1] === ' ' ? 1 : 0;
  return [
    { from, to: start + spaceAfterOpen, insert: '' },
    { from: end - spaceBeforeClose, to, insert: '' },
  ];
}
