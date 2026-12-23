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

interface RawChild {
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

/** The prefix `tag` declares for `namespace`, without a colon; undefined when it declares none. */
export const prefixFor = (tag: string, namespace: string): string | undefined =>
  [...tag.matchAll(/\sxmlns:([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].find(
    ([, , double, single]) => (double ?? single) === namespace,
  )?.[1];

/** XML of this app's own making with `prefix` on its elements. */
export const prefixed = (xml: string, prefix: string): string =>
  prefix === '' ? xml : xml.replace(/<(\/?)/g, `<$1${prefix}`);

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

/**
 * Give `element` the child `xml` in place of those named `name`, or none when
 * it is null. A new one goes where `order`, the format's order of the
 * children, wants it.
 */
export function setChild(
  { tag, children }: RawElement,
  order: readonly string[],
  name: string,
  xml: string | null,
): void {
  const known = children.findIndex((child) => child.name === name);
  const after = children.findIndex((child) => order.indexOf(child.name) > order.indexOf(name));
  const at = known >= 0 ? known : after >= 0 ? after : children.length;
  for (let i = children.length - 1; i >= 0; i--) {
    if (children[i].name === name) children.splice(i, 1);
  }
  if (xml !== null) {
    children.splice(at, 0, { name, xml: prefixed(xml, prefixOf(tag)) });
  }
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
