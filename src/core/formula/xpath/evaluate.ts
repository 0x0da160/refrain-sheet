// SPDX-License-Identifier: MIT
/** What an XPath 1.0 expression finds in a document. */
import type { XmlDocument, XmlNode } from './document';
import type { Axis, Expression, NodeTest, Operator, Step } from './parser';

/** Nodes in document order, or a value. */
type Result = readonly XmlNode[] | number | string | boolean;

/** Thrown for an expression that asks for what there is not: a function, a prefix, or nodes where there is a value. */
class NoResult extends Error {}
/** Thrown for one that goes through the document too many times. */
class TooLong extends Error {}

/** Nodes that one expression may visit: about a second. */
const MAX_VISITS = 10_000_000;
/** Letters of a text that take as long as one node. */
const LETTERS_PER_VISIT = 8;

interface Context {
  readonly node: XmlNode;
  /** The place among the nodes that a predicate is asked of, from 1, and their number. */
  readonly position: number;
  readonly size: number;
}

const isNodes = (result: Result): result is readonly XmlNode[] => typeof result === 'object';

/** The axes that are gone through from the end of the document: their first node is the nearest. */
const BACKWARDS: ReadonlySet<Axis> = new Set<Axis>([
  'ancestor',
  'ancestor-or-self',
  'preceding',
  'preceding-sibling',
]);

/** A text as a number: digits with a sign and a decimal point, and nothing else. */
const numberIn = (text: string): number =>
  /^[ \t\r\n]*-?(?:\d+(?:\.\d*)?|\.\d+)[ \t\r\n]*$/.test(text) ? Number(text) : NaN;

const inOrder = (nodes: Iterable<XmlNode>): XmlNode[] => [...nodes].sort((a, b) => a.order - b.order);

const collapsed = (text: string): string => text.replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, '');

export class Evaluation {
  private visits = 0;
  private readonly texts: Array<string | undefined> = [];

  constructor(private readonly document: XmlDocument) {}

  /**
   * The nodes that `expression` finds, `'none'` when it is no question for
   * nodes or asks for what there is not, and `'too-long'` when it takes too
   * much work.
   */
  find(expression: Expression): readonly XmlNode[] | 'none' | 'too-long' {
    try {
      const result = this.of(expression, { node: this.document.nodes[0], position: 1, size: 1 });
      return isNodes(result) ? result : 'none';
    } catch (error) {
      if (error instanceof NoResult || error instanceof TooLong) {
        return error instanceof TooLong ? 'too-long' : 'none';
      }
      throw error;
    }
  }

  /** What a node says: its own text, or every text inside it. */
  textOf(node: XmlNode): string {
    if (node.kind !== 'element' && node.kind !== 'root') {
      return node.data;
    }
    let text = this.texts[node.order];
    if (text === undefined) {
      text = '';
      this.visit(node.last - node.order);
      for (let at = node.order + 1; at <= node.last; at++) {
        const inside = this.document.nodes[at];
        if (inside.kind === 'text') text += inside.data;
      }
      this.texts[node.order] = text;
    }
    return text;
  }

  private visit(count: number): void {
    this.visits += count;
    if (this.visits > MAX_VISITS) {
      throw new TooLong();
    }
  }

  private of(expression: Expression, context: Context): Result {
    this.visit(1);
    switch (expression.kind) {
      case 'number':
      case 'text':
        return expression.value;
      case 'negative':
        return -this.number(this.of(expression.of, context));
      case 'binary':
        return this.binary(expression.operator, expression.left, expression.right, context);
      case 'call':
        return this.call(expression.name, expression.args, context);
      case 'path': {
        const { from, predicates, steps } = expression;
        const start =
          from === null
            ? [context.node]
            : from === 'root'
              ? [this.document.nodes[0]]
              : this.nodes(this.of(from, context));
        return steps.reduce<readonly XmlNode[]>(
          (nodes, step) => this.step(nodes, step),
          predicates.reduce<readonly XmlNode[]>((nodes, own) => this.kept(nodes, own), start),
        );
      }
    }
  }

  // ----- Paths -----

  private step(from: readonly XmlNode[], { axis, test, predicates }: Step): readonly XmlNode[] {
    const isBackwards = BACKWARDS.has(axis);
    const found = from.map((node) => {
      const all: XmlNode[] = [];
      this.walk(node, axis, (own) => {
        if (this.passes(own, test, axis)) all.push(own);
      });
      return predicates.reduce<readonly XmlNode[]>((nodes, own) => this.kept(nodes, own), all);
    });
    if (found.length === 1) {
      return isBackwards ? [...found[0]].reverse() : found[0];
    }
    return inOrder(new Set(found.flat()));
  }

  private kept(nodes: readonly XmlNode[], predicate: Expression): readonly XmlNode[] {
    return nodes.filter((node, i) => {
      const result = this.of(predicate, { node, position: i + 1, size: nodes.length });
      return typeof result === 'number' ? result === i + 1 : this.boolean(result);
    });
  }

  private walk(node: XmlNode, axis: Axis, take: (node: XmlNode) => void): void {
    const { nodes } = this.document;
    const isInside = axis !== 'attribute';
    /** Nodes `from` up to `to`, those inside one another too. */
    const all = (from: number, to: number): void => {
      this.visit(Math.max(0, to - from + 1));
      for (let at = from; at <= to; at++) {
        if (nodes[at].kind !== 'attribute' || !isInside) take(nodes[at]);
      }
    };
    switch (axis) {
      case 'self':
        take(node);
        break;
      case 'parent':
        if (node.parent) take(node.parent);
        break;
      case 'ancestor-or-self':
      case 'ancestor':
        for (let own = axis === 'ancestor' ? node.parent : node; own; own = own.parent) {
          this.visit(1);
          take(own);
        }
        break;
      case 'attribute':
        for (let at = node.order + 1; nodes[at]?.kind === 'attribute' && nodes[at].parent === node; at++) {
          this.visit(1);
          take(nodes[at]);
        }
        break;
      case 'child':
        this.children(node, node.order + 1, take);
        break;
      case 'descendant-or-self':
        take(node);
        all(node.order + 1, node.last);
        break;
      case 'descendant':
        all(node.order + 1, node.last);
        break;
      case 'following':
        all(node.last + 1, nodes.length - 1);
        break;
      case 'following-sibling':
        if (node.parent && node.kind !== 'attribute') {
          this.children(node.parent, node.last + 1, take);
        }
        break;
      case 'preceding':
        this.visit(node.order);
        for (let at = node.order - 1; at > 0; at--) {
          // Those it is inside of end after it.
          if (nodes[at].kind !== 'attribute' && nodes[at].last < node.order) take(nodes[at]);
        }
        break;
      case 'preceding-sibling':
        if (node.parent && node.kind !== 'attribute') {
          const before: XmlNode[] = [];
          this.children(node.parent, node.parent.order + 1, (own) => {
            if (own.order < node.order) before.push(own);
          });
          before.reverse().forEach(take);
        }
        break;
    }
  }

  /** The children of `parent` from the node at `from` on. */
  private children(parent: XmlNode, from: number, take: (node: XmlNode) => void): void {
    const { nodes } = this.document;
    for (let at = from; at <= parent.last; at = nodes[at].last + 1) {
      this.visit(1);
      if (nodes[at].kind !== 'attribute') take(nodes[at]);
    }
  }

  private passes(node: XmlNode, test: NodeTest, axis: Axis): boolean {
    switch (test.kind) {
      case 'node':
        return true;
      case 'text':
      case 'comment':
        return node.kind === test.kind;
      case 'instruction':
        return node.kind === 'instruction' && (test.target === null || test.target === node.name);
      case 'name': {
        if (node.kind !== (axis === 'attribute' ? 'attribute' : 'element')) {
          return false;
        }
        const { prefix, local } = test;
        if (prefix === null && local === '*') {
          return true;
        }
        const space = prefix === null ? '' : this.document.spaces.get(prefix);
        if (space === undefined) {
          throw new NoResult();
        }
        return node.space === space && (local === '*' || node.local === local);
      }
    }
  }

  // ----- Values -----

  private nodes(result: Result): readonly XmlNode[] {
    if (!isNodes(result)) {
      throw new NoResult();
    }
    return result;
  }

  private text(result: Result): string {
    if (isNodes(result)) {
      return result.length === 0 ? '' : this.textOf(result[0]);
    }
    return Object.is(result, -0) ? '0' : String(result);
  }

  private number(result: Result): number {
    return typeof result === 'number' || typeof result === 'boolean'
      ? Number(result)
      : numberIn(this.text(result));
  }

  private boolean(result: Result): boolean {
    return isNodes(result) ? result.length > 0 : Boolean(result);
  }

  private binary(operator: Operator, left: Expression, right: Expression, context: Context): Result {
    const first = this.of(left, context);
    if (operator === 'or' || operator === 'and') {
      const isTrue = this.boolean(first);
      return isTrue === (operator === 'or') ? isTrue : this.boolean(this.of(right, context));
    }
    const second = this.of(right, context);
    switch (operator) {
      case '|':
        return inOrder(new Set([...this.nodes(first), ...this.nodes(second)]));
      case '=':
      case '!=':
        return this.equal(first, second, operator === '=');
      case '<':
        return this.isBelow(first, second, false);
      case '<=':
        return this.isBelow(first, second, true);
      case '>':
        return this.isBelow(second, first, false);
      case '>=':
        return this.isBelow(second, first, true);
      default:
        return calculated(operator, this.number(first), this.number(second));
    }
  }

  /** Whether one of the nodes is equal (or, with `wanted` false, not equal) to the other side or to one of its nodes. */
  private equal(a: Result, b: Result, wanted: boolean): boolean {
    if (isNodes(a) && isNodes(b)) {
      this.visit(a.length + b.length);
      const [left, right] = [a, b].map((nodes) => new Set(nodes.map((node) => this.textOf(node))));
      return wanted
        ? [...left].some((text) => right.has(text))
        : left.size > 0 && right.size > 0 && (left.size > 1 || right.size > 1 || !right.has([...left][0]));
    }
    const [nodes, value] = isNodes(a) ? [a, b] : [b, a];
    if (typeof value === 'boolean' || typeof nodes === 'boolean') {
      return (this.boolean(a) === this.boolean(b)) === wanted;
    }
    if (!isNodes(nodes)) {
      const isSame =
        typeof a === 'number' || typeof b === 'number'
          ? this.number(a) === this.number(b)
          : this.text(a) === this.text(b);
      return isSame === wanted;
    }
    this.visit(nodes.length);
    return nodes.some((node) => {
      const text = this.textOf(node);
      return (typeof value === 'number' ? numberIn(text) === value : text === value) === wanted;
    });
  }

  /** Whether a number of `a` is less than one of `b`, or with `orEqual` no more. */
  private isBelow(a: Result, b: Result, orEqual: boolean): boolean {
    const numbers = (side: Result, other: Result): number[] => {
      if (!isNodes(side) || typeof other === 'boolean') {
        return [Number(isNodes(side) ? this.boolean(side) : this.number(side))];
      }
      this.visit(side.length);
      return side.map((node) => numberIn(this.textOf(node)));
    };
    const least = numbers(a, b).reduce((low, n) => (n < low ? n : low), Infinity);
    const most = numbers(b, a).reduce((high, n) => (n > high ? n : high), -Infinity);
    return least < most || (orEqual && least === most);
  }

  // ----- Functions -----

  private call(name: string, args: readonly Expression[], context: Context): Result {
    const work = FUNCTIONS.get(name);
    if (!work || args.length < work.least || args.length > work.most) {
      throw new NoResult();
    }
    const values = args.map((own) => this.of(own, context));
    const { node } = context;
    const textAt = (i: number): string => {
      const text = i < values.length ? this.text(values[i]) : this.textOf(node);
      this.visit(Math.trunc(text.length / LETTERS_PER_VISIT));
      return text;
    };
    return work.of({
      context,
      values,
      nodes: (i) => (i < values.length ? this.nodes(values[i]) : [node]),
      text: textAt,
      number: (i) => (i < values.length ? this.number(values[i]) : numberIn(this.textOf(node))),
      boolean: (i) => this.boolean(values[i]),
      textOf: (own) => this.textOf(own),
      attributes: (own) => {
        const all: XmlNode[] = [];
        this.walk(own, 'attribute', (attribute) => all.push(attribute));
        return all;
      },
    });
  }
}

function calculated(operator: '+' | '-' | '*' | 'div' | 'mod', a: number, b: number): number {
  switch (operator) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case 'div':
      return a / b;
    case 'mod':
      return a % b;
  }
}

/** The arguments of a call. Where a function can do without its first one, that is the node at hand. */
interface Given {
  readonly context: Context;
  readonly values: readonly Result[];
  nodes(i: number): readonly XmlNode[];
  text(i: number): string;
  number(i: number): number;
  boolean(i: number): boolean;
  textOf(node: XmlNode): string;
  attributes(node: XmlNode): readonly XmlNode[];
}

interface XPathFunction {
  readonly least: number;
  readonly most: number;
  of(given: Given): Result;
}

const fn = (least: number, most: number, of: XPathFunction['of']): XPathFunction => ({ least, most, of });

/** Halves are rounded up, also below 0. */
const rounded = (value: number): number => Math.floor(value + 0.5);

function substring({ values, text, number }: Given): string {
  const letters = [...text(0)];
  const from = rounded(number(1));
  const to = values.length > 2 ? from + rounded(number(2)) : Infinity;
  return letters.filter((_letter, i) => i + 1 >= from && i + 1 < to).join('');
}

function translated({ text }: Given): string {
  const [from, to] = [[...text(1)], [...text(2)]];
  const letters = new Map<string, string>();
  from.forEach((letter, i) => {
    if (!letters.has(letter)) letters.set(letter, to[i] ?? '');
  });
  return [...text(0)].map((letter) => letters.get(letter) ?? letter).join('');
}

/** Whether the text at hand is said to be in the language asked for, or in a kind of it. */
function hasLanguage({ context, text, attributes }: Given): boolean {
  const wanted = text(0).toLowerCase();
  for (let node: XmlNode | null = context.node; node; node = node.parent) {
    const own = attributes(node).find(({ name }) => name === 'xml:lang');
    if (own) {
      const language = own.data.toLowerCase();
      return language === wanted || language.startsWith(`${wanted}-`);
    }
  }
  return false;
}

const FUNCTIONS: ReadonlyMap<string, XPathFunction> = new Map([
  ['last', fn(0, 0, ({ context }) => context.size)],
  ['position', fn(0, 0, ({ context }) => context.position)],
  ['count', fn(1, 1, ({ nodes }) => nodes(0).length)],
  ['local-name', fn(0, 1, ({ nodes }) => nodes(0)[0]?.local ?? '')],
  ['namespace-uri', fn(0, 1, ({ nodes }) => nodes(0)[0]?.space ?? '')],
  ['name', fn(0, 1, ({ nodes }) => nodes(0)[0]?.name ?? '')],
  ['string', fn(0, 1, ({ text }) => text(0))],
  ['concat', fn(2, Infinity, ({ values, text }) => values.map((_value, i) => text(i)).join(''))],
  ['starts-with', fn(2, 2, ({ text }) => text(0).startsWith(text(1)))],
  ['contains', fn(2, 2, ({ text }) => text(0).includes(text(1)))],
  ['substring-before', fn(2, 2, ({ text }) => text(0).slice(0, Math.max(0, text(0).indexOf(text(1)))))],
  [
    'substring-after',
    fn(2, 2, ({ text }) => {
      const at = text(0).indexOf(text(1));
      return at < 0 ? '' : text(0).slice(at + text(1).length);
    }),
  ],
  ['substring', fn(2, 3, substring)],
  ['string-length', fn(0, 1, ({ text }) => [...text(0)].length)],
  ['normalize-space', fn(0, 1, ({ text }) => collapsed(text(0)))],
  ['translate', fn(3, 3, translated)],
  ['boolean', fn(1, 1, ({ boolean }) => boolean(0))],
  ['not', fn(1, 1, ({ boolean }) => !boolean(0))],
  ['true', fn(0, 0, () => true)],
  ['false', fn(0, 0, () => false)],
  ['lang', fn(1, 1, hasLanguage)],
  ['number', fn(0, 1, ({ number }) => number(0))],
  [
    'sum',
    fn(1, 1, ({ nodes, textOf }) => nodes(0).reduce((total, node) => total + numberIn(textOf(node)), 0)),
  ],
  ['floor', fn(1, 1, ({ number }) => Math.floor(number(0)))],
  ['ceiling', fn(1, 1, ({ number }) => Math.ceil(number(0)))],
  ['round', fn(1, 1, ({ number }) => rounded(number(0)))],
]);
