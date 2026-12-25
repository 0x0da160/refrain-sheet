// SPDX-License-Identifier: MIT
/**
 * Changes to the text of a part that leave the rest of it as the file has it:
 * an element is taken apart into its tag and its children as they are
 * written, one of them is replaced, and it is put together again. Names are
 * compared without their prefix, and what is added gets the part's own.
 */
import { attrs, XmlScanner } from './xml';

/** A stretch of a part's text and what stands there instead. */
export interface Splice {
  from: number;
  to: number;
  text: string;
}

/** An element where it stands in a part. */
export interface ElementSpan {
  /** The name without its prefix. */
  name: string;
  from: number;
  to: number;
}

export interface RawChild {
  name: string;
  xml: string;
}

export interface RawElement {
  /** The start tag, as of an element with content. */
  tag: string;
  children: RawChild[];
}

/** A start tag with `name` set to `value`, or without it when that is undefined. */
export function withAttr(tag: string, name: string, value: string | number | undefined): string {
  const known = new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`).exec(tag);
  const text = value === undefined ? '' : attrs({ [name]: value });
  if (known) {
    return tag.slice(0, known.index) + text + tag.slice(known.index + known[0].length);
  }
  const end = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1;
  return tag.slice(0, end) + text + tag.slice(end);
}

/** A self-closing tag as an opening one. */
export const opened = (tag: string): string => tag.replace(/\s*\/>$/, '>');

/** The namespace prefix of a tag's name with its colon, or nothing. */
export const prefixOf = (tag: string): string => /^<([^\s/>:]+:)/.exec(tag)?.[1] ?? '';

/** The namespaces `tag` declares, by prefix; the one of names without a prefix has an empty one. */
export const namespacesIn = (tag: string): Map<string, string> =>
  new Map(
    [...tag.matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(
      ([, prefix = '', double, single]) => [prefix, double ?? single],
    ),
  );

/** The prefix `tag` declares for `namespace`, without a colon; undefined when it declares none. */
const prefixFor = (tag: string, namespace: string): string | undefined =>
  [...namespacesIn(tag)].find(([prefix, known]) => prefix !== '' && known === namespace)?.[0];

/** The element `name` for a worksheet whose root has the start tag `root`, about the part its relationship `id` names. */
export function relatedElement(root: string, name: string, id: string, namespace: string): string {
  const known = prefixFor(root, namespace);
  return `<${prefixOf(root)}${name}${known ? '' : ` xmlns:r="${namespace}"`} ${known ?? 'r'}:id="${id}"/>`;
}

/** Whether every prefix in `xml` is declared where it is used. */
export function isBound(xml: string): boolean {
  const scan = new XmlScanner(xml);
  const open: Array<ReadonlySet<string>> = [new Set(['xml', 'xmlns'])];
  while (scan.next()) {
    if (scan.closing) {
      open.pop();
      continue;
    }
    const tag = xml.slice(scan.from, scan.to);
    const around = open[open.length - 1] ?? new Set();
    const own = namespacesIn(tag);
    const known = own.size === 0 ? around : new Set([...around, ...own.keys()]);
    const used = tag.replace(/"[^"]*"|'[^']*'/g, '""').matchAll(/(?:^<|\s)([^\s:/>="]+):/g);
    if ([...used].some(([, prefix]) => !known.has(prefix))) {
      return false;
    }
    if (!scan.empty) open.push(known);
  }
  return true;
}

/** XML of this app's own making with `prefix` on its elements that have none of their own. */
export const prefixed = (xml: string, prefix: string): string =>
  prefix === '' ? xml : xml.replace(/<(\/?)(?![\w.-]+:)/g, `<$1${prefix}`);

export function takeApart(xml: string): RawElement {
  const scan = new XmlScanner(xml);
  scan.next();
  const element: RawElement = { tag: opened(xml.slice(scan.from, scan.to)), children: [] };
  if (!scan.empty) {
    while (scan.next() && !scan.closing) {
      const { name, from } = scan;
      scan.skipElement();
      element.children.push({ name, xml: xml.slice(from, scan.to) });
    }
  }
  return element;
}

export function putTogether({ tag, children }: RawElement): string {
  const name = /^<([^\s/>]+)/.exec(tag)![1];
  return children.length === 0
    ? `${tag.slice(0, -1)}/>`
    : `${tag}${children.map((child) => child.xml).join('')}</${name}>`;
}

/** An element under another name. */
export function renamed(xml: string, name: string): string {
  const { tag, children } = takeApart(xml);
  return putTogether({ tag: tag.replace(/^(<(?:[^\s/>:]+:)?)[^\s/>]+/, `$1${name}`), children });
}

/**
 * Give `element` the child `xml` in place of those named `name`, or none when
 * it is null. A new one goes where `order`, the format's order of the
 * children, wants it.
 */
export function setChild(
  element: RawElement,
  order: readonly string[],
  name: string,
  xml: string | null,
): void {
  const child = xml === null ? null : { name, xml: prefixed(xml, prefixOf(element.tag)) };
  element.children = withChild(element.children, order, [name], child);
}

/** `children` with `child` as it is written in place of those with one of `names`, or without them when it is null. */
export function withChild<T extends { name: string }>(
  children: readonly T[],
  order: readonly string[],
  names: readonly string[],
  child: T | null,
): T[] {
  const isOne = ({ name }: T): boolean => names.includes(name);
  const rest = children.filter((own) => !isOne(own));
  if (child === null) {
    return rest;
  }
  const known = children.findIndex(isOne);
  const place = order.indexOf(child.name);
  const after = rest.findIndex(({ name }) => order.indexOf(name) > place);
  const at = known >= 0 ? known : after >= 0 ? after : rest.length;
  return [...rest.slice(0, at), child, ...rest.slice(at)];
}

/** The element `xml` with its child `name` as `change` gives it, which gets null when there is none. */
export function onChild(
  xml: string,
  order: readonly string[],
  names: string | readonly string[],
  change: (child: string | null) => RawChild | null,
): string {
  const { tag, children } = takeApart(xml);
  const all = typeof names === 'string' ? [names] : names;
  const known = children.find(({ name }) => all.includes(name));
  const now = change(known?.xml ?? null);
  return known === undefined && now === null
    ? xml
    : putTogether({ tag, children: withChild(children, order, all, now) });
}

/** The element `xml` with its child `name` as `change` gives it back, when it has one. */
export const within = (xml: string, name: string, change: (own: string) => string): string =>
  onChild(xml, [], name, (own) => (own === null ? null : { name, xml: change(own) }));

/**
 * What `path` leads to inside `xml`, to be written somewhere else: with the
 * namespaces declared on the way to it. Null when there is none.
 */
export function pieceOf(xml: string, ...path: readonly string[]): string | null {
  return path.reduce<string | null>((own, name) => {
    const { tag, children } = takeApart(own ?? '<none/>');
    const piece = children.find((child) => child.name === name)?.xml;
    return piece === undefined ? null : withNamespaces(piece, namespacesIn(tag));
  }, xml);
}

function withNamespaces(xml: string, all: ReadonlyMap<string, string>): string {
  const scan = new XmlScanner(xml);
  scan.next();
  const own = namespacesIn(xml.slice(0, scan.to));
  const missing = [...all].filter(([prefix]) => !own.has(prefix));
  const names = missing.map(([prefix, name]) =>
    attrs({ [prefix === '' ? 'xmlns' : `xmlns:${prefix}`]: name }),
  );
  const end = scan.to - (scan.empty ? 2 : 1);
  return xml.slice(0, end) + names.join('') + xml.slice(end);
}

/** The offset where an element named `name` belongs among `present`, which start at `start` and are in `order`. */
export function placeFor(
  name: string,
  order: readonly string[],
  present: readonly ElementSpan[],
  start: number,
): number {
  const before = present.filter((element) => order.indexOf(element.name) < order.indexOf(name));
  return before.reduce((at, { to }) => Math.max(at, to), start);
}

/** `src` with `splices` made to it, which do not overlap. Those at one place stay in the order they are given. */
export function spliced(src: string, splices: readonly Splice[]): string[] {
  const out: string[] = [];
  let at = 0;
  for (const { from, to, text } of [...splices].sort((a, b) => a.from - b.from)) {
    out.push(src.slice(at, from), text);
    at = to;
  }
  out.push(src.slice(at));
  return out;
}

/** The first child `name` of an element taken apart. */
export const childOf = ({ children }: RawElement, name: string): string | undefined =>
  children.find((own) => own.name === name)?.xml;
