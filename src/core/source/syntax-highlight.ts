// SPDX-License-Identifier: MIT
/**
 * Colours for the fenced code blocks of the Markdown preview (#486). It never
 * produces an HTML string: it cuts the source into a flat list of
 * `{ type, text }` tokens, and the renderer (`src/ui/markdown/render.ts`) sets
 * each one's text as text, so code in a document is never read as markup.
 *
 * The languages are those of the text worksheet's editor (`code-syntax.ts`).
 * A block with no language, or one that is not known, is one plain token.
 */
import { tokenizeCodeLine } from './code-syntax';
import { START_STATE, type DataToken } from './data-syntax';

type CodeTokenType = 'keyword' | 'string' | 'comment' | 'number' | 'text';

export interface CodeToken {
  type: CodeTokenType;
  text: string;
}

/** The names a block may give its language. */
const LANGUAGES: ReadonlyMap<string, Parameters<typeof tokenizeCodeLine>[0]> = new Map([
  ...(['json', 'css', 'html', 'python', 'bash', 'sql', 'yaml', 'rust', 'go'] as const).map(
    (name) => [name, name] as const,
  ),
  ...(['ini', 'toml', 'log', 'powershell', 'batch', 'vba'] as const).map((name) => [name, name] as const),
  ...(['javascript', 'js', 'jsx', 'mjs', 'cjs'] as const).map((name) => [name, 'javascript'] as const),
  ...(['typescript', 'ts', 'tsx'] as const).map((name) => [name, 'typescript'] as const),
  ...(['sh', 'shell', 'zsh'] as const).map((name) => [name, 'bash'] as const),
  ...(['htm', 'xml'] as const).map((name) => [name, 'html'] as const),
  ...(['ps1', 'pwsh'] as const).map((name) => [name, 'powershell'] as const),
  ...(['bat', 'cmd'] as const).map((name) => [name, 'batch'] as const),
  ...(['vb', 'vbs', 'vbnet'] as const).map((name) => [name, 'vba'] as const),
  ['py', 'python'],
  ['yml', 'yaml'],
  ['rs', 'rust'],
  ['properties', 'ini'],
] as const);

/** What each kind of token is drawn as; a kind not here is plain text. */
const TYPES: Partial<Record<DataToken['kind'], CodeTokenType>> = {
  keyword: 'keyword',
  key: 'keyword',
  literal: 'keyword',
  string: 'string',
  comment: 'comment',
  number: 'number',
};

/** Tokenize fenced code block text for highlighting. An unrecognized `lang` yields one plain `text` token. */
export function tokenizeCode(code: string, lang: string | null): CodeToken[] {
  const language = LANGUAGES.get((lang ?? '').trim().toLowerCase());
  const tokens: CodeToken[] = [];
  /** `joins`: the piece goes on with the token before it. */
  const add = (type: CodeTokenType, text: string, joins: boolean): void => {
    const last = tokens[tokens.length - 1];
    if (joins && last?.type === type) {
      last.text += text;
    } else if (text !== '') {
      tokens.push({ type, text });
    }
  };
  if (language === undefined) {
    add('text', code, false);
    return tokens;
  }
  let state = START_STATE;
  code.split('\n').forEach((line, index) => {
    const open = state !== START_STATE;
    if (index > 0) {
      add(open ? (tokens[tokens.length - 1]?.type ?? 'text') : 'text', '\n', true);
    }
    const read = tokenizeCodeLine(language, line, state);
    let at = 0;
    for (const { kind, from, to } of read.tokens) {
      add('text', line.slice(at, from), true);
      const type = TYPES[kind] ?? 'text';
      add(type, line.slice(from, to), type === 'text' || (open && from === 0));
      at = to;
    }
    add('text', line.slice(at), true);
    state = read.state;
  });
  return tokens;
}
