// SPDX-License-Identifier: MIT
/**
 * The one place that parses YAML text: the documents in it and its syntax
 * errors, read with the `yaml` package. DOM-free; nothing is evaluated or
 * fetched.
 *
 * It differs from the package's own `parseAllDocuments` where that one is not
 * safe on any text at all:
 *
 * - The package reads nested collections with recursive functions, so a few
 *   kilobytes of `[[[[…` or `- - - …` exhaust the stack. The nesting is
 *   counted while the text is read, and a text nested deeper than
 *   {@link MAX_YAML_DEPTH} is given up on before anything recurses.
 * - Its "pretty" errors copy the whole line once for every error on it. The
 *   errors here carry only what they say and where they are.
 * - Its check for duplicate keys compares every key with every earlier one.
 *   {@link duplicateYamlKey} gives the same answer with a set per mapping.
 */
import { Composer, isMap, isScalar, Lexer, Parser, visit, type CST, type Document } from 'yaml';

/** The deepest nesting of lists and mappings that is read; real files stay far below it. */
const MAX_YAML_DEPTH = 500;

/** One syntax error: the package's code and message, and where it is (a UTF-16 offset). */
interface YamlSyntaxError {
  readonly code: string;
  readonly message: string;
  readonly offset: number;
}

export type YamlRead =
  /** Every `---` document (none for an empty text), and the errors found in them, in order. */
  | { readonly documents: readonly Document[]; readonly errors: readonly YamlSyntaxError[] }
  /** The text nests deeper than {@link MAX_YAML_DEPTH}; `tooDeepAt` is where it passes it. */
  | { readonly tooDeepAt: number };

class TooDeep extends Error {
  constructor(readonly offset: number) {
    super('YAML nested too deeply');
  }
}

/** The parser's tokens for `text`, thrown out as soon as the open collections are too many. */
function* boundedTokens(text: string): Generator<CST.Token, void> {
  const parser = new Parser();
  for (const lexeme of new Lexer().lex(text)) {
    yield* parser.next(lexeme);
    if (parser.stack.length > MAX_YAML_DEPTH) {
      throw new TooDeep(Math.min(parser.offset, text.length));
    }
  }
  yield* parser.end();
}

/** Parse every document in `text`. `options` are the parser's. */
export function readYaml(text: string, options: { intAsBigInt?: boolean } = {}): YamlRead {
  try {
    const documents = Array.from(
      new Composer({ ...options, uniqueKeys: false }).compose(boundedTokens(text)),
    );
    const errors = documents.flatMap((doc) =>
      doc.errors.map(({ code, message, pos }) => ({ code, message, offset: pos[0] })),
    );
    return { documents, errors };
  } catch (error) {
    if (error instanceof TooDeep) {
      return { tooDeepAt: error.offset };
    }
    throw error;
  }
}

/** The first duplicate plain key in any mapping of `doc`, or null. */
export function duplicateYamlKey(doc: Document): { offset: number; name: string } | null {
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
