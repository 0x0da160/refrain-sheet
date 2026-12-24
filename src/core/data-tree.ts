// SPDX-License-Identifier: MIT
/**
 * The structure of a JSON or YAML text as a tree, for the JSON and YAML
 * sheets' preview (`src/ui/data-tree-view.ts`): objects with their keys,
 * lists with their items, and each plain value as it is written in the text,
 * so a number keeps its digits (`1.0` stays `1.0`, a long integer is not
 * rounded). DOM-free; nothing is evaluated or fetched. A text with a syntax
 * error has no tree (null): the sheets show that error themselves.
 */
import { isAlias, isMap, isScalar, isSeq } from 'yaml';
import { duplicateYamlKey, readYaml } from './yaml-documents';

/**
 * One value: an object, a list, or a plain value with its text as written.
 * `anchor` is the name a YAML value is marked with (`&name`), which an
 * `alias` (`*name`) refers back to. `from` and `to` are where the value is
 * written in the text (UTF-16 offsets, `to` exclusive), so the preview can
 * take the reader to it and the editor can say where its caret is.
 */
export type DataNode = (
  | { readonly kind: 'object'; readonly entries: readonly DataEntry[] }
  | { readonly kind: 'array'; readonly items: readonly DataNode[] }
  | { readonly kind: 'string' | 'number' | 'boolean' | 'null' | 'alias'; readonly text: string }
) & { readonly anchor?: string; readonly from: number; readonly to: number };

/** One key of an object, where it is written, and its value. */
interface DataEntry {
  readonly key: string;
  readonly keyFrom: number;
  readonly keyTo: number;
  readonly value: DataNode;
}

/** A value with no place of its own in the text gets this one. */
type Span = { readonly from: number; readonly to: number };

/** Deeper than this is shown as no tree rather than risk the stack. */
const MAX_DEPTH = 200;

class TooDeep extends Error {}

const NUMBER_RE = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** `Omit` that keeps a union a union. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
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
    const from = this.at;
    const value = this.unplaced(depth);
    return { ...value, from, to: this.at } as DataNode;
  }

  /** The value at the reading point, before its place in the text is added. */
  private unplaced(depth: number): DistributiveOmit<DataNode, 'from' | 'to'> {
    const char = this.text[this.at];
    if (char === '{') {
      this.at += 1;
      const entries: DataEntry[] = [];
      this.space();
      while (this.text[this.at] !== '}') {
        this.space();
        const keyFrom = this.at;
        const key = this.string();
        const keyTo = this.at;
        this.space();
        this.at += 1; // the colon
        entries.push({ key, keyFrom, keyTo, value: this.value(depth + 1) });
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

/** Where a YAML node is written, or `fallback` when the parser kept no place for it. */
function spanOf(node: unknown, fallback: Span): Span {
  const range = (node as { range?: [number, number, number] | null } | null)?.range;
  return range ? { from: range[0], to: range[1] } : fallback;
}

function fromYaml(node: unknown, text: string, depth: number, fallback: Span): DataNode {
  if (depth > MAX_DEPTH) {
    throw new TooDeep();
  }
  const value = valueFromYaml(node, text, depth);
  const anchor = isMap(node) || isSeq(node) || isScalar(node) ? node.anchor : undefined;
  const placed = { ...value, ...spanOf(node, fallback) } as DataNode;
  return anchor ? { ...placed, anchor } : placed;
}

function valueFromYaml(
  node: unknown,
  text: string,
  depth: number,
): DistributiveOmit<DataNode, 'from' | 'to'> {
  if (isMap(node)) {
    return {
      kind: 'object',
      entries: node.items.map((pair) => {
        const key = spanOf(pair.key, { from: 0, to: 0 });
        return {
          key: isScalar(pair.key) ? String(pair.key.value) : String(pair.key),
          keyFrom: key.from,
          keyTo: key.to,
          // A key with nothing after it is placed at its key.
          value: fromYaml(pair.value, text, depth + 1, { from: key.to, to: key.to }),
        };
      }),
    };
  }
  if (isSeq(node)) {
    const at = spanOf(node, { from: 0, to: 0 });
    return {
      kind: 'array',
      items: node.items.map((item) => fromYaml(item, text, depth + 1, { from: at.from, to: at.from })),
    };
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
  const read = readYaml(text);
  if ('tooDeepAt' in read || read.errors.length > 0 || read.documents.some(duplicateYamlKey)) {
    return null;
  }
  try {
    return read.documents.map((doc) => {
      const at = doc.range ? doc.range[0] : 0;
      return fromYaml(doc.contents, text, 0, { from: at, to: at });
    });
  } catch {
    return null;
  }
}

/** One step of a path into a tree: an object's key, or a list's position (`index`). */
export interface DataPathStep {
  readonly key: string;
  readonly index: boolean;
}

/**
 * The path from `root` to the value written at `offset`: the deepest key or
 * value whose place in the text holds it (a caret just after a value still
 * counts as on it). Empty when the offset is on the root value itself, or
 * outside it.
 */
export function pathAt(root: DataNode, offset: number): DataPathStep[] {
  const path: DataPathStep[] = [];
  let node: DataNode = root;
  for (;;) {
    if (node.kind === 'object') {
      const entry = node.entries.find(
        (e) => (e.keyFrom <= offset && offset <= e.keyTo) || (e.value.from <= offset && offset <= e.value.to),
      );
      if (!entry) {
        return path;
      }
      path.push({ key: entry.key, index: false });
      if (entry.keyFrom <= offset && offset <= entry.keyTo) {
        return path;
      }
      node = entry.value;
    } else if (node.kind === 'array') {
      const at = node.items.findIndex((item) => item.from <= offset && offset <= item.to);
      if (at < 0) {
        return path;
      }
      path.push({ key: String(at), index: true });
      node = node.items[at];
    } else {
      return path;
    }
  }
}

/** The node a path leads to from `root`, and where its key is written when it has one; null when the path leads nowhere. */
export function nodeAtPath(
  root: DataNode,
  path: readonly DataPathStep[],
): { node: DataNode; keyFrom: number | null; keyTo: number | null } | null {
  let node = root;
  let keyFrom: number | null = null;
  let keyTo: number | null = null;
  for (const step of path) {
    if (node.kind === 'object' && !step.index) {
      const entry = node.entries.find((e) => e.key === step.key);
      if (!entry) {
        return null;
      }
      ({ keyFrom, keyTo } = entry);
      node = entry.value;
    } else if (node.kind === 'array' && step.index) {
      const item = node.items[Number(step.key)];
      if (!item) {
        return null;
      }
      keyFrom = null;
      keyTo = null;
      node = item;
    } else {
      return null;
    }
  }
  return { node, keyFrom, keyTo };
}

const PLAIN_KEY_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * A path written the way most tools take it: `owners[0].name`, with a key
 * that is not a plain word quoted (`["first name"]`). Empty for the root.
 */
export function formatDataPath(path: readonly DataPathStep[]): string {
  return path
    .map((step, i) => {
      if (step.index) {
        return `[${step.key}]`;
      }
      if (PLAIN_KEY_RE.test(step.key)) {
        return i === 0 ? step.key : `.${step.key}`;
      }
      return `[${JSON.stringify(step.key)}]`;
    })
    .join('');
}
