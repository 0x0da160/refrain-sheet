// SPDX-License-Identifier: MIT
/**
 * The XML the parts of an `.xlsx` file are written in: a forward scanner fast
 * enough for a worksheet of millions of cells, a small tree for the parts
 * that are read whole (styles, drawings, charts), and the escaping the writer
 * uses.
 *
 * Names are compared without their namespace prefix, because applications
 * choose different prefixes for the same elements (`<row>`, `<x:row>`).
 * The input is untrusted: a document type declaration is skipped, no entity
 * it defines is ever expanded, nothing is fetched, and nothing recurses.
 */

const ENTITY_RE = /&(#x[0-9a-fA-F]{1,8}|#[0-9]{1,8}|amp|lt|gt|quot|apos);/g;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** Text with the predefined and numeric entities replaced; any other entity stays as written. */
function decodeEntities(text: string): string {
  if (!text.includes('&')) {
    return text;
  }
  return text.replace(ENTITY_RE, (match, entity: string) => {
    if (entity[0] !== '#') {
      return NAMED_ENTITIES[entity];
    }
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

const enum Ch {
  Tab = 9,
  Lf = 10,
  Cr = 13,
  Space = 32,
  Bang = 33,
  Quote = 34,
  Apos = 39,
  Slash = 47,
  Colon = 58,
  Lt = 60,
  Eq = 61,
  Gt = 62,
  Question = 63,
}

function isSpace(code: number): boolean {
  return code === Ch.Space || code === Ch.Lf || code === Ch.Cr || code === Ch.Tab;
}

/**
 * Walks a document tag by tag. After {@link next} returns true, the fields
 * describe the current tag; `<a/>` is one opening tag with `empty` set.
 */
export class XmlScanner {
  /** The tag's name without its prefix. */
  name = '';
  /** `</a>`. */
  closing = false;
  /** `<a/>`: no closing tag follows. */
  empty = false;
  /** The document ended inside a tag, a comment or a CDATA section. */
  truncated = false;

  /** Where the text before the current tag starts and ends. */
  private textFrom = 0;
  private textTo = 0;
  /** Text gathered from before CDATA sections and comments, null when there were none. */
  private pieces: string[] | null = null;
  /** Four offsets per attribute: name start, name end, value start, value end. */
  private readonly attrs: number[] = [];
  private attrCount = 0;

  /** Starts at `pos`, which must not be inside a tag. */
  constructor(
    private readonly src: string,
    private pos = 0,
  ) {}

  /** The offset of the current tag's `<`. */
  get from(): number {
    return this.textTo;
  }

  /** The offset after the current tag's `>`. */
  get to(): number {
    return this.pos;
  }

  /** Go on from `pos`, which must not be inside a tag. */
  seek(pos: number): void {
    this.pos = pos;
  }

  /** Move to the next tag; false at the end of the document. */
  next(): boolean {
    const { src } = this;
    this.textFrom = this.pos;
    this.pieces = null;
    for (;;) {
      const open = src.indexOf('<', this.pos);
      if (open < 0) {
        this.textTo = src.length;
        this.pos = src.length;
        return false;
      }
      const code = src.charCodeAt(open + 1);
      if (code !== Ch.Bang && code !== Ch.Question) {
        this.textTo = open;
        return this.readTag(open, code === Ch.Slash);
      }
      if (!this.skipMarkup(open)) {
        this.truncated = true;
        this.textTo = open;
        this.pos = src.length;
        return false;
      }
    }
  }

  /** The text between the previous tag and this one, entities replaced and line ends as `\n`. */
  text(): string {
    const { src, pieces } = this;
    const last = normalText(src.slice(this.textFrom, this.textTo));
    return pieces ? pieces.join('') + last : last;
  }

  /** An attribute's value by its name without prefix, or null. An unprefixed one wins over a prefixed one. */
  attr(name: string): string | null {
    const { src, attrs } = this;
    let found = -1;
    for (let i = 0; i < this.attrCount * 4; i += 4) {
      const end = attrs[i + 1];
      const start = end - name.length;
      if (start < attrs[i] || !src.startsWith(name, start)) {
        continue;
      }
      if (start === attrs[i]) {
        found = i;
        break;
      }
      if (src.charCodeAt(start - 1) === Ch.Colon && !src.startsWith('xmlns', attrs[i])) {
        found = i;
      }
    }
    return found < 0 ? null : decodeEntities(src.slice(attrs[found + 2], attrs[found + 3]));
  }

  /** Every attribute but namespace declarations, by name without prefix. */
  allAttrs(): Record<string, string> {
    const out: Record<string, string> = Object.create(null) as Record<string, string>;
    const { src, attrs } = this;
    for (let i = 0; i < this.attrCount * 4; i += 4) {
      const full = src.slice(attrs[i], attrs[i + 1]);
      if (full.startsWith('xmlns')) {
        continue;
      }
      const colon = full.indexOf(':');
      const name = full.slice(colon + 1);
      if (colon < 0 || !(name in out)) {
        out[name] = decodeEntities(src.slice(attrs[i + 2], attrs[i + 3]));
      }
    }
    return out;
  }

  /** Skip to the closing tag of the element just opened. */
  skipElement(): void {
    if (this.empty || this.closing) {
      return;
    }
    for (let depth = 1; depth > 0;) {
      depth = this.passTags(depth);
      if (!this.next()) {
        return;
      }
      depth += this.closing ? -1 : this.empty ? 0 : 1;
    }
  }

  /**
   * Go past the tags inside an element `depth` levels up, which only have to
   * be counted; gives the levels there are to go up then. It stops before the
   * tag that closes the element, and before the last tag ahead of what
   * {@link next} has to look at: comments and the like, tags that are not
   * plain, and the end of a document that ends first.
   */
  private passTags(depth: number): number {
    const { src } = this;
    let at = this.pos;
    let before = depth;
    for (;;) {
      const from = at;
      while (at < src.length && src.charCodeAt(at) !== Ch.Lt) at++;
      let code = src.charCodeAt(at + 1);
      const closing = code === Ch.Slash;
      if (closing && depth === 1) {
        this.pos = from;
        return depth;
      }
      if (at >= src.length || code === Ch.Bang || code === Ch.Question) {
        return before;
      }
      at += closing ? 2 : 1;
      while ((code = src.charCodeAt(at)) !== Ch.Gt && code !== Ch.Slash && code > Ch.Space) at++;
      // The attributes: a quote ends only with its like, whatever is between them.
      while (code !== Ch.Gt && code !== Ch.Slash) {
        if (isSpace(code)) {
          code = src.charCodeAt(++at);
          continue;
        }
        while ((code = src.charCodeAt(at)) !== Ch.Eq && code !== Ch.Gt && code > Ch.Space) at++;
        const quote = src.charCodeAt(at + 1);
        if (code !== Ch.Eq || (quote !== Ch.Quote && quote !== Ch.Apos)) {
          return before;
        }
        at += 2;
        while (at < src.length && src.charCodeAt(at) !== quote) at++;
        code = src.charCodeAt(++at);
      }
      const empty = code === Ch.Slash;
      if (empty && src.charCodeAt(++at) !== Ch.Gt) {
        return before;
      }
      at += 1;
      this.pos = from;
      before = depth;
      depth += closing ? -1 : empty ? 0 : 1;
    }
  }

  /** Step over a comment, processing instruction or doctype, or gather a CDATA section's text. */
  private skipMarkup(open: number): boolean {
    const { src } = this;
    if (src.startsWith('<![CDATA[', open)) {
      const end = src.indexOf(']]>', open + 9);
      if (end < 0) {
        return false;
      }
      (this.pieces ??= []).push(normalText(src.slice(this.textFrom, open)), src.slice(open + 9, end));
      this.pos = end + 3;
      this.textFrom = this.pos;
      return true;
    }
    let end: number;
    if (src.startsWith('<!--', open)) {
      end = src.indexOf('-->', open + 4);
      end = end < 0 ? -1 : end + 3;
    } else if (src.charCodeAt(open + 1) === Ch.Question) {
      end = src.indexOf('?>', open + 2);
      end = end < 0 ? -1 : end + 2;
    } else {
      end = endOfDoctype(src, open);
    }
    if (end < 0) {
      return false;
    }
    (this.pieces ??= []).push(normalText(src.slice(this.textFrom, open)));
    this.pos = end;
    this.textFrom = end;
    return true;
  }

  private readTag(open: number, closing: boolean): boolean {
    const { src } = this;
    const { length } = src;
    let i = closing ? open + 2 : open + 1;
    let nameStart = i;
    for (; i < length; i++) {
      const code = src.charCodeAt(i);
      if (code === Ch.Gt || code === Ch.Slash || isSpace(code)) {
        break;
      }
      if (code === Ch.Colon) {
        nameStart = i + 1;
      }
    }
    this.name = src.slice(nameStart, i);
    this.closing = closing;
    this.empty = false;
    this.attrCount = 0;
    while (i < length) {
      const code = src.charCodeAt(i);
      if (code === Ch.Gt) {
        this.pos = i + 1;
        return true;
      }
      if (code === Ch.Slash) {
        this.empty = true;
        i += 1;
      } else if (isSpace(code)) {
        i += 1;
      } else {
        i = this.readAttr(i);
      }
    }
    this.truncated = true;
    this.pos = length;
    return false;
  }

  /** Record the attribute at `i`; returns the offset after it (the document's end when it does not close). */
  private readAttr(i: number): number {
    const { src } = this;
    const { length } = src;
    const start = i;
    for (; i < length; i++) {
      const code = src.charCodeAt(i);
      if (code === Ch.Eq || code === Ch.Gt || isSpace(code)) {
        break;
      }
    }
    const nameEnd = i;
    while (i < length && isSpace(src.charCodeAt(i))) i++;
    if (src.charCodeAt(i) !== Ch.Eq) {
      return Math.max(i, start + 1); // a name with no value: not XML, ignored
    }
    i += 1;
    while (i < length && isSpace(src.charCodeAt(i))) i++;
    const quote = src.charCodeAt(i);
    if (quote !== Ch.Quote && quote !== Ch.Apos) {
      return i;
    }
    const end = src.indexOf(quote === Ch.Quote ? '"' : "'", i + 1);
    if (end < 0) {
      return length;
    }
    const at = this.attrCount * 4;
    this.attrs[at] = start;
    this.attrs[at + 1] = nameEnd;
    this.attrs[at + 2] = i + 1;
    this.attrs[at + 3] = end;
    this.attrCount += 1;
    return end + 1;
  }
}

function normalText(raw: string): string {
  return decodeEntities(raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw);
}

/** The offset after `<!DOCTYPE … [ … ]>`, or -1. */
function endOfDoctype(src: string, open: number): number {
  const gt = src.indexOf('>', open);
  if (gt < 0) {
    return -1;
  }
  // Looked for up to the `>` only, not in the rest of the document each time.
  const inside = src.slice(open, gt).indexOf('[');
  if (inside < 0) {
    return gt + 1;
  }
  const bracket = open + inside;
  const close = src.indexOf(']', bracket);
  const end = close < 0 ? -1 : src.indexOf('>', close);
  return end < 0 ? -1 : end + 1;
}

// ----- Tree -----

/** One element of a part read whole. */
export interface XmlNode {
  /** The name without its prefix. */
  readonly name: string;
  /** Attributes by name without prefix (namespace declarations left out). */
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: XmlNode[];
  /** The element's own text, its children's left out. */
  text: string;
}

/** Longest part (UTF-16 code units) read into a tree, and most elements and nesting in one. */
const MAX_TREE_CHARS = 64 * 1024 * 1024;
const MAX_TREE_NODES = 2_000_000;
const MAX_TREE_DEPTH = 256;

/** The document's root element, or null when it is not XML or beyond the limits. */
export function parseXml(src: string): XmlNode | null {
  if (src.length > MAX_TREE_CHARS) {
    return null;
  }
  const scan = new XmlScanner(src);
  return scan.next() && !scan.closing ? readNode(scan) : null;
}

/**
 * The element whose opening tag `scan` is at, with everything in it; the
 * scanner is left at its closing tag. Null when the document ends inside it,
 * its tags do not match, or it is beyond the limits.
 */
export function readNode(scan: XmlScanner): XmlNode | null {
  const open = (): XmlNode => ({ name: scan.name, attrs: scan.allAttrs(), children: [], text: '' });
  const root = open();
  if (scan.empty) {
    return root;
  }
  const stack: XmlNode[] = [root];
  let count = 1;
  while (scan.next()) {
    const parent = stack[stack.length - 1];
    parent.text += scan.text();
    if (scan.closing) {
      if (parent.name !== scan.name) {
        return null;
      }
      stack.pop();
      if (stack.length === 0) {
        return root;
      }
      continue;
    }
    const node = open();
    count += 1;
    if (count > MAX_TREE_NODES || stack.length >= MAX_TREE_DEPTH) {
      return null;
    }
    parent.children.push(node);
    if (!scan.empty) {
      stack.push(node);
    }
  }
  return null;
}

/** The first child named `name`, or undefined. */
export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((c) => c.name === name);
}

/** The element reached by following `path`, one child name at a time. */
export function descend(node: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  let at = node;
  for (const name of path) {
    at = child(at, name);
  }
  return at;
}

/** Every child named `name`. */
export function childrenOf(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => c.name === name) : [];
}

/** Every element named `name` below `node`, in document order. */
export function descendants(node: XmlNode | undefined, name: string): XmlNode[] {
  const out: XmlNode[] = [];
  const stack = node ? [...node.children].reverse() : [];
  for (let at = stack.pop(); at; at = stack.pop()) {
    if (at.name === name) {
      out.push(at);
    }
    for (let i = at.children.length - 1; i >= 0; i--) {
      stack.push(at.children[i]);
    }
  }
  return out;
}

/** An XML Schema boolean attribute (`1`, `true`, `on`); absent is `fallback`. */
export function boolAttr(value: string | null | undefined, fallback = false): boolean {
  return value === null || value === undefined ? fallback : /^(?:1|true|on)$/i.test(value.trim());
}

/** A finite number attribute, or null. */
export function numAttr(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A share of a drawing in percent: in thousandths, or in the strict variant of the format with a percent sign. */
export function percentAttr(value: string | undefined): number | null {
  const own = /^\s*(.*)%\s*$/.exec(value ?? '');
  const n = numAttr(own ? own[1] : value);
  return n === null || own ? n : n / 1000;
}

// ----- Excel's string escape -----

const X_ESCAPE_RE = /_x([0-9a-fA-F]{4})_/g;

/** A string value with `_x000D_`-style character escapes replaced, and CR LF as LF. */
export function decodeXString(text: string): string {
  const out = text.includes('_x')
    ? text.replace(X_ESCAPE_RE, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    : text;
  return out.includes('\r') ? out.replace(/\r\n?/g, '\n') : out;
}

// ----- Writing -----

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** The namespaces of the parts written. */
export const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const SHEET_DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
export const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** Characters XML 1.0 forbids outright: most controls, lone surrogates, U+FFFE and U+FFFF. */
const ILLEGAL_CHARS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** The controls among them, which a string value can name (`_x000B_`). */
// eslint-disable-next-line no-control-regex
const ILLEGAL_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
const NEEDS_ESCAPE = /[&<>"\r]/;

/** Text for element content or a double-quoted attribute; characters XML forbids are dropped. */
export function escapeXml(text: string): string {
  const clean = text.replace(ILLEGAL_CHARS, '');
  if (!NEEDS_ESCAPE.test(clean)) {
    return clean;
  }
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;');
}

/** {@link escapeXml} for an attribute, where a line break would otherwise be read back as a space. */
function escapeAttr(text: string): string {
  return escapeXml(text).replace(/\n/g, '&#10;').replace(/\t/g, '&#9;');
}

/**
 * `text` as {@link decodeXString} reads it back: a control character is
 * written as `_x000B_`, and text that already looks like that is kept from
 * being decoded.
 */
export function encodeXString(text: string): string {
  const safe = text.includes('_x') ? text.replace(/_(?=x[0-9a-fA-F]{4}_)/g, '_x005F_') : text;
  return safe.replace(
    ILLEGAL_CONTROLS,
    (ch) => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`,
  );
}

/** {@link escapeXml} for a string value. */
export const escapeXString = (text: string): string => escapeXml(encodeXString(text));

/** Attributes as ` name="value"`; undefined, null and false are left out, true is `1`. */
export function attrs(
  values: Readonly<Record<string, string | number | boolean | null | undefined>>,
): string {
  let out = '';
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== false) {
      out += ` ${name}="${value === true ? '1' : escapeAttr(String(value))}"`;
    }
  }
  return out;
}

/** An element, self-closed when it has no content. */
export function tag(
  name: string,
  values: Readonly<Record<string, string | number | boolean | null | undefined>> = {},
  content = '',
): string {
  return content === '' ? `<${name}${attrs(values)}/>` : `<${name}${attrs(values)}>${content}</${name}>`;
}
