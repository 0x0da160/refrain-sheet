// SPDX-License-Identifier: MIT
/** XPath 1.0 expressions as trees (https://www.w3.org/TR/1999/REC-xpath-19991116/). */

const AXES = [
  'ancestor',
  'ancestor-or-self',
  'attribute',
  'child',
  'descendant',
  'descendant-or-self',
  'following',
  'following-sibling',
  'parent',
  'preceding',
  'preceding-sibling',
  'self',
] as const;
export type Axis = (typeof AXES)[number];

/** Which nodes of an axis a step takes: those of a name (`*` for any), or of a kind. */
export type NodeTest =
  | { readonly kind: 'name'; readonly prefix: string | null; readonly local: string }
  | { readonly kind: 'node' | 'text' | 'comment' }
  | { readonly kind: 'instruction'; readonly target: string | null };

export interface Step {
  readonly axis: Axis;
  readonly test: NodeTest;
  readonly predicates: readonly Expression[];
}

export type Operator =
  'or' | 'and' | '=' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | 'div' | 'mod' | '|';

export type Expression =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'negative'; readonly of: Expression }
  | {
      readonly kind: 'binary';
      readonly operator: Operator;
      readonly left: Expression;
      readonly right: Expression;
    }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly Expression[] }
  /** Steps from the root, from the node at hand (`from` null), or from the nodes another expression gives. */
  | {
      readonly kind: 'path';
      readonly from: Expression | 'root' | null;
      readonly predicates: readonly Expression[];
      readonly steps: readonly Step[];
    };

/** Expressions inside one another that are followed: each level takes calls of its own. */
const MAX_DEPTH = 100;
/** Most words and marks of one expression, which can stand for as many operators one after the other. */
const MAX_TOKENS = 2_000;

interface Token {
  readonly kind: 'number' | 'text' | 'name' | 'mark';
  readonly text: string;
}

const NAME = String.raw`[\p{L}_][\p{L}\p{N}\p{M}._\u00b7-]*`;
const TOKEN = new RegExp(
  String.raw`\s*(?:(\d+(?:\.\d*)?|\.\d+)|"([^"]*)"|'([^']*)'|(${NAME}(?::(?:${NAME}|\*))?)|(\.\.|::|//|!=|<=|>=|[()[\].@,/|+\-=<>*]))`,
  'uy',
);

/** Thrown inside this module for a text that is no expression. */
class NotXPath extends Error {}

function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const end = text.trimEnd().length;
  while (at < end) {
    TOKEN.lastIndex = at;
    const found = TOKEN.exec(text);
    if (!found || tokens.length >= MAX_TOKENS) {
      throw new NotXPath();
    }
    at = TOKEN.lastIndex;
    const [, number, double, single, name, mark] = found;
    if (number !== undefined) tokens.push({ kind: 'number', text: number });
    else if (name !== undefined) tokens.push({ kind: 'name', text: name });
    else if (mark !== undefined) tokens.push({ kind: 'mark', text: mark });
    else tokens.push({ kind: 'text', text: double ?? single });
  }
  return tokens;
}

/** The operators from the weakest to the strongest. */
const LEVELS: ReadonlyArray<readonly Operator[]> = [
  ['or'],
  ['and'],
  ['=', '!='],
  ['<', '<=', '>', '>='],
  ['+', '-'],
  ['*', 'div', 'mod'],
];

const SELF_OR_BELOW: Step = { axis: 'descendant-or-self', test: { kind: 'node' }, predicates: [] };
const NODE_TYPES = new Set(['node', 'text', 'comment', 'processing-instruction']);

class Parser {
  private at = 0;
  private depth = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  whole(): Expression {
    const read = this.expression();
    if (this.at < this.tokens.length) {
      throw new NotXPath();
    }
    return read;
  }

  private is(text: string, ahead = 0): boolean {
    const token = this.tokens[this.at + ahead];
    return token?.kind === 'mark' && token.text === text;
  }

  private take(text: string): boolean {
    const found = this.is(text);
    if (found) this.at += 1;
    return found;
  }

  private need(text: string): void {
    if (!this.take(text)) {
      throw new NotXPath();
    }
  }

  private expression(): Expression {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) {
      throw new NotXPath();
    }
    const read = this.level(0);
    this.depth -= 1;
    return read;
  }

  private level(level: number): Expression {
    if (level === LEVELS.length) {
      return this.signed();
    }
    let left = this.level(level + 1);
    for (;;) {
      // Where an operator can stand, a name or a star is one.
      const token = this.tokens[this.at];
      const operator = LEVELS[level].find((own) => own === token?.text);
      if (!operator || token.kind === 'text') {
        return left;
      }
      this.at += 1;
      left = { kind: 'binary', operator, left, right: this.level(level + 1) };
    }
  }

  private signed(): Expression {
    let isNegative = false;
    let isSigned = false;
    while (this.take('-')) {
      isNegative = !isNegative;
      isSigned = true;
    }
    let read = this.path();
    while (this.take('|')) {
      read = { kind: 'binary', operator: '|', left: read, right: this.path() };
    }
    if (!isSigned) {
      return read;
    }
    const negative: Expression = { kind: 'negative', of: read };
    return isNegative ? negative : { kind: 'negative', of: negative };
  }

  private path(): Expression {
    if (this.is('/') || this.is('//')) {
      const steps = this.take('//') ? [SELF_OR_BELOW, ...this.steps()] : this.afterRoot();
      return { kind: 'path', from: 'root', predicates: [], steps };
    }
    const primary = this.primary();
    if (!primary) {
      return { kind: 'path', from: null, predicates: [], steps: this.steps() };
    }
    const predicates = this.predicates();
    const steps = this.is('/') || this.is('//') ? this.further() : [];
    return predicates.length + steps.length === 0
      ? primary
      : { kind: 'path', from: primary, predicates, steps };
  }

  /** The steps after `/`, which stands for the root when there are none. */
  private afterRoot(): Step[] {
    this.need('/');
    const token = this.tokens[this.at];
    const isStep = token?.kind === 'name' || ['.', '..', '@', '*'].some((mark) => this.is(mark));
    return isStep ? this.steps() : [];
  }

  private steps(): Step[] {
    return [this.step(), ...this.further()];
  }

  private further(): Step[] {
    const steps: Step[] = [];
    for (;;) {
      if (this.take('//')) steps.push(SELF_OR_BELOW);
      else if (!this.take('/')) return steps;
      steps.push(this.step());
    }
  }

  /** A number, a text, a call or an expression in parentheses; null when a step stands here. */
  private primary(): Expression | null {
    const token = this.tokens[this.at];
    if (token?.kind === 'number' || token?.kind === 'text') {
      this.at += 1;
      return token.kind === 'number'
        ? { kind: 'number', value: Number(token.text) }
        : { kind: 'text', value: token.text };
    }
    if (this.take('(')) {
      const read = this.expression();
      this.need(')');
      return read;
    }
    if (token?.kind !== 'name' || !this.is('(', 1) || NODE_TYPES.has(token.text)) {
      return null;
    }
    this.at += 2;
    const args: Expression[] = [];
    if (!this.take(')')) {
      do args.push(this.expression());
      while (this.take(','));
      this.need(')');
    }
    return { kind: 'call', name: token.text, args };
  }

  private predicates(): Expression[] {
    const read: Expression[] = [];
    while (this.take('[')) {
      read.push(this.expression());
      this.need(']');
    }
    return read;
  }

  private step(): Step {
    if (this.take('.')) {
      return { axis: 'self', test: { kind: 'node' }, predicates: [] };
    }
    if (this.take('..')) {
      return { axis: 'parent', test: { kind: 'node' }, predicates: [] };
    }
    let axis: Axis = 'child';
    if (this.take('@')) {
      axis = 'attribute';
    } else if (this.is('::', 1)) {
      const named = AXES.find((own) => own === this.tokens[this.at].text);
      if (!named) {
        throw new NotXPath();
      }
      axis = named;
      this.at += 2;
    }
    return { axis, test: this.test(), predicates: this.predicates() };
  }

  private test(): NodeTest {
    if (this.take('*')) {
      return { kind: 'name', prefix: null, local: '*' };
    }
    const token = this.tokens[this.at];
    if (token?.kind !== 'name') {
      throw new NotXPath();
    }
    this.at += 1;
    if (NODE_TYPES.has(token.text) && this.take('(')) {
      const target = this.tokens[this.at]?.kind === 'text' ? this.tokens[this.at++].text : null;
      this.need(')');
      if (token.text === 'processing-instruction') {
        return { kind: 'instruction', target };
      }
      if (target !== null) {
        throw new NotXPath();
      }
      return { kind: token.text as 'node' | 'text' | 'comment' };
    }
    const colon = token.text.indexOf(':');
    return colon < 0
      ? { kind: 'name', prefix: null, local: token.text }
      : { kind: 'name', prefix: token.text.slice(0, colon), local: token.text.slice(colon + 1) };
  }
}

/** `text` as an expression, or null when it is none. */
export function readXPath(text: string): Expression | null {
  try {
    return new Parser(tokensOf(text)).whole();
  } catch (error) {
    if (error instanceof NotXPath) {
      return null;
    }
    throw error;
  }
}
