// SPDX-License-Identifier: MIT
/**
 * An XML text in a formula as nodes in document order. It is read strictly:
 * a text that is not well-formed is refused, as is one with a document type,
 * whose entities could stand for far more text than there is.
 */

export type NodeKind = 'root' | 'element' | 'attribute' | 'text' | 'comment' | 'instruction';

export interface XmlNode {
  readonly kind: NodeKind;
  /** The name as it is written, and its two parts; empty for what has none. */
  readonly name: string;
  readonly local: string;
  readonly space: string;
  /** What an attribute, a text, a comment or an instruction holds. */
  readonly data: string;
  readonly parent: XmlNode | null;
  /** Its place in the list of all nodes, and that of the last one inside it. */
  readonly order: number;
  last: number;
}

export interface XmlDocument {
  /** Every node: an element comes before its attributes, and these before what is inside it. */
  readonly nodes: readonly XmlNode[];
  /** The namespaces by the prefixes that the root element and those inside it declare. */
  readonly spaces: ReadonlyMap<string, string>;
}

const NAME = /[\p{L}_][\p{L}\p{N}\p{M}._\u00b7-]*(?::[\p{L}_][\p{L}\p{N}\p{M}._\u00b7-]*)?/uy;
const SPACE = /[ \t\r\n]+/y;
const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const XML_SPACE = 'http://www.w3.org/XML/1998/namespace';
/** Characters that no XML text can have. */
// eslint-disable-next-line no-control-regex -- it is these that are looked for
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/;

/** Thrown inside this module for a text that is not XML. */
class NotXml extends Error {}

type Spaces = ReadonlyMap<string, string>;

class Reader {
  private at = 0;
  readonly nodes: XmlNode[] = [];
  readonly spaces = new Map<string, string>([['xml', XML_SPACE]]);

  constructor(private readonly text: string) {}

  read(): XmlDocument {
    const root = this.add('root', null, {});
    if (FORBIDDEN.test(this.text)) {
      throw new NotXml();
    }
    this.take(/\ufeff/y);
    if (this.take(/<\?xml(?=\s)/y)) {
      this.upTo('?>');
    }
    this.inside(root);
    if (this.nodes.filter(({ kind, parent }) => kind === 'element' && parent === root).length !== 1) {
      throw new NotXml();
    }
    return this;
  }

  private add(
    kind: NodeKind,
    parent: XmlNode | null,
    { name = '', local = name, space = '', data = '' }: Partial<XmlNode>,
  ): XmlNode {
    const order = this.nodes.length;
    const node: XmlNode = { kind, name, local, space, data, parent, order, last: order };
    this.nodes.push(node);
    return node;
  }

  /** The text that `pattern` (a sticky one) matches here, which is passed over, or null. */
  private take(pattern: RegExp): string | null {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0] ?? null;
    this.at += found?.length ?? 0;
    return found;
  }

  private need(pattern: RegExp): string {
    const found = this.take(pattern);
    if (found === null) {
      throw new NotXml();
    }
    return found;
  }

  /** The text before `end`, which is passed over too. */
  private upTo(end: string): string {
    const to = this.text.indexOf(end, this.at);
    if (to < 0) {
      throw new NotXml();
    }
    const found = this.text.slice(this.at, to);
    this.at = to + end.length;
    return found;
  }

  /** Read everything there is, inside `root` and the elements open so far, whose number only the text limits. */
  private inside(root: XmlNode): void {
    const open: Array<{ node: XmlNode; spaces: Spaces }> = [{ node: root, spaces: this.spaces }];
    let text = '';
    let isKept = false;
    while (this.at < this.text.length) {
      const { node, spaces } = open[open.length - 1];
      if (this.text[this.at] !== '<') {
        const next = this.text.indexOf('<', this.at);
        const raw = this.text.slice(this.at, next < 0 ? undefined : next);
        this.at += raw.length;
        text += decoded(raw);
        continue;
      }
      if (this.take(/<!\[CDATA\[/y)) {
        text += this.upTo(']]>');
        isKept = true;
        continue;
      }
      // White space between elements is no text of its own.
      if (text !== '' && (isKept || /[^ \t\r\n]/.test(text))) {
        if (node === root) {
          throw new NotXml();
        }
        this.add('text', node, { data: text });
      }
      [text, isKept] = ['', false];
      if (this.take(/<!--/y)) {
        this.add('comment', node, { data: this.upTo('-->') });
      } else if (this.take(/<\?/y)) {
        const name = this.need(NAME);
        this.add('instruction', node, { name, data: this.upTo('?>').trim() });
      } else if (this.take(/<\//y)) {
        if (this.need(NAME) !== node.name || node === root) {
          throw new NotXml();
        }
        this.take(SPACE);
        this.need(/>/y);
        node.last = this.nodes.length - 1;
        open.pop();
      } else {
        const element = this.element(node, spaces);
        if (element) {
          open.push(element);
        }
      }
    }
    if (open.length > 1 || /[^ \t\r\n]/.test(text)) {
      throw new NotXml();
    }
    root.last = this.nodes.length - 1;
  }

  /** The element that starts here, with its attributes, or null when it is closed at once. */
  private element(parent: XmlNode, outer: Spaces): { node: XmlNode; spaces: Spaces } | null {
    this.need(/</y);
    const name = this.need(NAME);
    const attributes = new Map<string, string>();
    let spaces = outer;
    while (this.take(SPACE) && !/[/>]/.test(this.text[this.at] ?? '')) {
      const key = this.need(NAME);
      this.need(/[ \t\r\n]*=[ \t\r\n]*/y);
      const quoted = this.need(/"[^"<]*"|'[^'<]*'/y);
      if (attributes.has(key)) {
        throw new NotXml();
      }
      const value = decoded(quoted.slice(1, -1)).replace(/[\t\r\n]/g, ' ');
      attributes.set(key, value);
      const declared = /^xmlns(?::(.+))?$/.exec(key);
      if (declared) {
        const prefix = declared[1] ?? '';
        spaces = new Map([...spaces, [prefix, value]]);
        if (prefix !== '' && !this.spaces.has(prefix)) this.spaces.set(prefix, value);
      }
    }
    const node = this.add('element', parent, inSpace(name, spaces, true));
    for (const [key, data] of attributes) {
      if (!/^xmlns(?::|$)/.test(key)) {
        this.add('attribute', node, { ...inSpace(key, spaces, false), data });
      }
    }
    node.last = this.nodes.length - 1;
    if (this.need(/\/?>/y) === '/>') {
      return null;
    }
    return { node, spaces };
  }
}

/** The parts of a name; one without a prefix is in the default namespace only when it is an element's. */
function inSpace(
  name: string,
  spaces: Spaces,
  isElement: boolean,
): Pick<XmlNode, 'name' | 'local' | 'space'> {
  const colon = name.indexOf(':');
  if (colon < 0) {
    return { name, local: name, space: (isElement && spaces.get('')) || '' };
  }
  const space = spaces.get(name.slice(0, colon));
  if (!space) {
    throw new NotXml();
  }
  return { name, local: name.slice(colon + 1), space };
}

function decoded(raw: string): string {
  if (raw.includes(']]>')) {
    throw new NotXml();
  }
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/&(?:#(\d{1,7})|#x([\da-fA-F]{1,6})|(\w+))?(;?)/g, (_whole, decimal, hex, name, end) => {
      const code = decimal ? Number(decimal) : hex ? parseInt(hex as string, 16) : null;
      const char =
        code === null
          ? ENTITIES[name as string]
          : code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000)
            ? String.fromCodePoint(code)
            : undefined;
      if (char === undefined || end === '' || FORBIDDEN.test(char)) {
        throw new NotXml();
      }
      return char;
    });
}

/** `text` as an XML document, or null when it is none. */
export function readXml(text: string): XmlDocument | null {
  try {
    return new Reader(text).read();
  } catch (error) {
    if (error instanceof NotXml) {
      return null;
    }
    throw error;
  }
}
