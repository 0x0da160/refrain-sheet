// SPDX-License-Identifier: MIT
/**
 * The structure of a JSON or YAML text as a tree, for the JSON and YAML
 * sheets' preview (`src/ui/data-tree-view.ts`): objects with their keys,
 * lists with their items, and each plain value as it is written in the text,
 * so a number keeps its digits (`1.0` stays `1.0`, a long integer is not
 * rounded). DOM-free; nothing is evaluated or fetched. A text with a syntax
 * error has no tree (null): the sheets show that error themselves.
 */
import { isAlias, isMap, isScalar, isSeq, parseAllDocuments } from 'yaml';

/**
 * One value: an object, a list, or a plain value with its text as written.
 * `anchor` is the name a YAML value is marked with (`&name`), which an
 * `alias` (`*name`) refers back to.
 */
export type DataNode = (
  | { readonly kind: 'object'; readonly entries: readonly DataEntry[] }
  | { readonly kind: 'array'; readonly items: readonly DataNode[] }
  | { readonly kind: 'string' | 'number' | 'boolean' | 'null' | 'alias'; readonly text: string }
) & { readonly anchor?: string };

/** One key of an object and its value. */
interface DataEntry {
  readonly key: string;
  readonly value: DataNode;
}

/** Deeper than this is shown as no tree rather than risk the stack. */
const MAX_DEPTH = 200;

class TooDeep extends Error {}

const NUMBER_RE = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WHITESPACE_RE = /[ \t\n\r]*/y;

/** Reads a JSON text already known to be valid, keeping each number's digits. */
class JsonReader {
  private at = 0;

  constructor(private readonly text: string) {}

  read(): DataNode {
    const node = this.value(0);
    this.space();
    return node;
  }

  private space(): void {
    WHITESPACE_RE.lastIndex = this.at;
    WHITESPACE_RE.exec(this.text);
    this.at = WHITESPACE_RE.lastIndex;
  }

  private string(): string {
    const start = this.at;
    let end = start + 1;
    while (this.text[end] !== '"') {
      end += this.text[end] === '\\' ? 2 : 1;
    }
    this.at = end + 1;
    return JSON.parse(this.text.slice(start, end + 1)) as string;
  }

  private value(depth: number): DataNode {
    if (depth > MAX_DEPTH) {
      throw new TooDeep();
    }
    this.space();
    const char = this.text[this.at];
    if (char === '{') {
      this.at += 1;
      const entries: DataEntry[] = [];
      this.space();
      while (this.text[this.at] !== '}') {
        this.space();
        const key = this.string();
        this.space();
        this.at += 1; // the colon
        entries.push({ key, value: this.value(depth + 1) });
        this.space();
        if (this.text[this.at] === ',') {
          this.at += 1;
        }
      }
      this.at += 1;
      return { kind: 'object', entries };
    }
    if (char === '[') {
      this.at += 1;
      const items: DataNode[] = [];
      this.space();
      while (this.text[this.at] !== ']') {
        items.push(this.value(depth + 1));
        this.space();
        if (this.text[this.at] === ',') {
          this.at += 1;
        }
      }
      this.at += 1;
      return { kind: 'array', items };
    }
    if (char === '"') {
      return { kind: 'string', text: this.string() };
    }
    for (const [word, kind] of [
      ['true', 'boolean'],
      ['false', 'boolean'],
      ['null', 'null'],
    ] as const) {
      if (this.text.startsWith(word, this.at)) {
        this.at += word.length;
        return { kind, text: word };
      }
    }
    NUMBER_RE.lastIndex = this.at;
    const number = NUMBER_RE.exec(this.text)?.[0] ?? '';
    this.at += number.length;
    return { kind: 'number', text: number };
  }
}

/** The tree of a JSON text; null when it is blank, has a syntax error, or nests too deep. */
export function jsonTree(text: string): DataNode | null {
  if (text.trim() === '') {
    return null;
  }
  try {
    JSON.parse(text);
    return new JsonReader(text).read();
  } catch {
    return null;
  }
}

/** A YAML node's text as written, when the parser kept where it was. */
function sourceOf(node: { range?: [number, number, number] | null }, text: string): string | null {
  return node.range ? text.slice(node.range[0], node.range[1]) : null;
}

function fromYaml(node: unknown, text: string, depth: number): DataNode {
  if (depth > MAX_DEPTH) {
    throw new TooDeep();
  }
  const value = valueFromYaml(node, text, depth);
  const anchor = isMap(node) || isSeq(node) || isScalar(node) ? node.anchor : undefined;
  return anchor ? { ...value, anchor } : value;
}

function valueFromYaml(node: unknown, text: string, depth: number): DataNode {
  if (isMap(node)) {
    return {
      kind: 'object',
      entries: node.items.map((pair) => ({
        key: isScalar(pair.key) ? String(pair.key.value) : String(pair.key),
        value: fromYaml(pair.value, text, depth + 1),
      })),
    };
  }
  if (isSeq(node)) {
    return { kind: 'array', items: node.items.map((item) => fromYaml(item, text, depth + 1)) };
  }
  if (isAlias(node)) {
    return { kind: 'alias', text: `*${node.source}` };
  }
  if (isScalar(node)) {
    const { value } = node;
    if (typeof value === 'number' || typeof value === 'bigint') {
      return { kind: 'number', text: sourceOf(node, text) ?? String(value) };
    }
    if (typeof value === 'boolean') {
      return { kind: 'boolean', text: sourceOf(node, text) ?? String(value) };
    }
    if (value === null || value === undefined) {
      return { kind: 'null', text: sourceOf(node, text) || 'null' };
    }
    return { kind: 'string', text: String(value) };
  }
  // A key with nothing after it.
  return { kind: 'null', text: 'null' };
}

/**
 * The tree of each document in a YAML text (one per `---` document); an
 * empty list for a blank text, and null when it has a syntax error (a
 * duplicate key counts) or nests too deep.
 */
export function yamlTree(text: string): DataNode[] | null {
  if (text.trim() === '') {
    return [];
  }
  const docs = parseAllDocuments(text);
  if (!Array.isArray(docs) || docs.some((doc) => doc.errors.length > 0)) {
    return null;
  }
  try {
    return docs.map((doc) => fromYaml(doc.contents, text, 0));
  } catch {
    return null;
  }
}
