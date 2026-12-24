// SPDX-License-Identifier: MIT
/**
 * `SORT` takes its order as TRUE or FALSE, or as 1 or -1. An `.xlsx` file has
 * the second way only: FALSE is an error there. The app also takes more than
 * one column to sort by, which the format has no place for: its fourth
 * argument means something else, and a fifth makes a reader refuse the file.
 */
import { type Token, tokenize } from '../../formula/tokenizer';

/** What {@link sortOrderToFile} puts around an order that may be TRUE or FALSE when it is worked out. */
const [BEFORE, AFTER] = ['IF((', ')*1>0,1,-1)'];
/** `)`, `*`, `1`, `>`, `0`, `,`, `1`, `,`, `-`, `1` and `)`. */
const AFTER_TOKENS = 11;
/** An order that is written as a file has it. */
const AS_IN_FILE = /^(-?1|\{-?1([,;]-?1)*\})$/;

/** The third argument of one `SORT`, as tokens `from` up to `to`. */
interface Order {
  from: number;
  to: number;
}

/** `src` (with its `=`) with every order the way a file has it, or null when a `SORT` has no such form. */
export function sortOrderToFile(src: string): string | null {
  return rewrite(
    src,
    (args) => args > 3,
    (tokens, { from, to }) => {
      const text = textOf(tokens, from, to);
      if (text === 'TRUE' || text === 'FALSE') {
        return [[from, to, text === 'TRUE' ? '1' : '-1']];
      }
      const chooses =
        text.startsWith('IF(') && text.endsWith(',1,-1)') && closes(tokens, from + 1) === to - 1;
      if (chooses || AS_IN_FILE.test(text)) {
        return [];
      }
      return [
        [from, from, BEFORE],
        [to, to, AFTER],
      ];
    },
  );
}

/**
 * `src` (with its `=`) without what {@link sortOrderToFile} puts around an
 * order, or null when a `SORT` puts columns in order. More than four arguments
 * are the app's own way, which files written by its older versions have.
 */
export function sortOrderFromFile(src: string): string | null {
  return rewrite(
    src,
    (args) => args === 4,
    (tokens, { from, to }) => {
      const text = textOf(tokens, from, to);
      const end = to - AFTER_TOKENS;
      if (!text.startsWith(BEFORE) || !text.endsWith(AFTER) || closes(tokens, from + 2) !== end) {
        return [];
      }
      return [
        [from, from + 3, ''],
        [end, to, ''],
      ];
    },
  );
}

function textOf(tokens: readonly Token[], from: number, to: number): string {
  const texts = tokens.slice(from, to).map((token) => token.text.toUpperCase());
  return texts.join('');
}

/** Tokens `from` up to `to` replaced by a text; an empty span inserts it. */
type Edit = [from: number, to: number, text: string];

function rewrite(
  src: string,
  hasNoForm: (args: number) => boolean,
  order: (tokens: readonly Token[], order: Order) => Edit[],
): string | null {
  if (!/\bSORT\(/i.test(src)) {
    return src;
  }
  const tokens = tokenize(src);
  const edits: Edit[] = [];
  for (let i = 0; i + 1 < tokens.length; i++) {
    if (tokens[i].text.toUpperCase() === 'SORT' && tokens[i + 1].type === 'lparen') {
      const args = argumentsAt(tokens, i + 1);
      if (args === null || hasNoForm(args.length)) {
        return null;
      }
      if (args.length === 3 && args[2].to > args[2].from) {
        edits.push(...order(tokens, args[2]));
      }
    }
  }
  edits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let out = '';
  let at = 0;
  for (const [from, to, text] of edits) {
    const { start } = tokens[from];
    out += src.slice(at, start) + text;
    at = from === to ? start : tokens[to - 1].end;
  }
  return out + src.slice(at);
}

/** The arguments of the call whose bracket opens at token `open`, or null when it does not close. */
function argumentsAt(tokens: readonly Token[], open: number): Order[] | null {
  const args: Order[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open; i < tokens.length; i++) {
    const { type } = tokens[i];
    if (type === 'lparen' || type === 'lbrace') {
      depth += 1;
    } else if (type === 'rparen' || type === 'rbrace') {
      depth -= 1;
    }
    if (depth === 0 || (depth === 1 && type === 'comma')) {
      args.push({ from, to: i });
      from = i + 1;
    }
    if (depth === 0) {
      return args;
    }
  }
  return null;
}

/** The token that closes the bracket opened at token `open`, or -1. */
function closes(tokens: readonly Token[], open: number): number {
  const args = argumentsAt(tokens, open);
  return args ? args[args.length - 1].to : -1;
}
