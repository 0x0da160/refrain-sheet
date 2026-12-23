// SPDX-License-Identifier: MIT
/**
 * Changes to the parts of an `.xlsx` package, gathered until the file is
 * written: parts given another text, added or taken out, with the
 * relationships and content types that go with them. What is not changed is
 * never touched.
 */
import { XmlSink } from './package-write';
import { relsPathOf, type XlsxPackage } from './package';
import { prefixOf } from './raw-xml';
import { attrs, XmlScanner } from './xml';

const CONTENT_TYPES = '[Content_Types].xml';

/** `xml` without the elements `matches` says yes to at their opening tag. */
function without(xml: string, matches: (scan: XmlScanner) => boolean): string {
  const scan = new XmlScanner(xml);
  let out = '';
  let copied = 0;
  while (scan.next()) {
    if (!scan.closing && matches(scan)) {
      out += xml.slice(copied, scan.from);
      scan.skipElement();
      copied = scan.to;
    }
  }
  return out + xml.slice(copied);
}

/** `xml` with one more element at the end of its root, null when it has no root that ends. */
function withLast(xml: string, name: string, values: Readonly<Record<string, string>>): string | null {
  const scan = new XmlScanner(xml);
  if (!scan.next()) {
    return null;
  }
  const { from, to, empty } = scan;
  const prefix = prefixOf(xml.slice(from, to));
  const element = `<${prefix}${name}${attrs(values)}/>`;
  if (empty) {
    const tag = xml.slice(from, to).replace(/\s*\/>$/, '>');
    return `${xml.slice(0, from)}${tag}${element}</${prefix}${scan.name}>${xml.slice(to)}`;
  }
  const end = xml.lastIndexOf('</');
  return end < to ? null : `${xml.slice(0, end)}${element}${xml.slice(end)}`;
}

export class PackagePatch {
  /** Set when a part that has to change cannot be read, so that nothing can be written. */
  failed = false;

  constructor(
    readonly base: XlsxPackage,
    /** The new content of each part that changes, by its path in lower case; null when it goes. */
    readonly parts = new Map<string, Uint8Array | null>(),
  ) {}

  /** The package as it is with the changes made so far. */
  view(): XlsxPackage {
    return this.base.with(this.parts);
  }

  set(path: string, text: string | Uint8Array | readonly string[]): void {
    if (text instanceof Uint8Array) {
      this.parts.set(path.toLowerCase(), text);
      return;
    }
    const sink = new XmlSink('');
    (typeof text === 'string' ? [text] : text).forEach((piece) => sink.push(piece));
    this.parts.set(path.toLowerCase(), sink.bytes());
  }

  /** Have the part at `path` hold what `change` makes of its text. */
  edit(path: string, change: (text: string) => string | null): void {
    const text = this.view().source(path);
    const now = text === null ? null : change(text);
    if (now === null) {
      this.failed = true;
    } else if (now !== text) {
      this.set(path, now);
    }
  }

  /** Add the part at `path`, related to the one at `owner`; returns the relationship's id. */
  add(path: string, text: string, contentType: string, owner: string, type: string): string {
    this.set(path, text);
    this.edit(CONTENT_TYPES, (types) =>
      withLast(types, 'Override', { PartName: `/${path}`, ContentType: contentType }),
    );
    const taken = new Set(
      this.view()
        .rels(owner)
        .map(({ id }) => id),
    );
    let n = taken.size + 1;
    while (taken.has(`rId${n}`)) n += 1;
    const id = `rId${n}`;
    this.edit(relsPathOf(owner), (rels) =>
      withLast(rels, 'Relationship', { Id: id, Type: type, Target: `/${path}` }),
    );
    return id;
  }

  /** Take the parts of this type that the one at `owner` is related to away. */
  removeRelated(owner: string, type: string): void {
    const rels = this.view().rels(owner);
    this.unrelate(owner, new Set(rels.flatMap((rel) => (rel.type === type ? [rel.id] : []))));
  }

  /** Take these relationships of the part at `owner` away, and every part nothing else is related to. */
  unrelate(owner: string, ids: ReadonlySet<string>): void {
    if (ids.size === 0) {
      return;
    }
    const before = related(this.view());
    this.edit(relsPathOf(owner), (rels) =>
      without(rels, (scan) => scan.name === 'Relationship' && ids.has(scan.attr('Id') ?? '')),
    );
    const after = related(this.view());
    const gone = new Set([...before].filter((path) => !after.has(path)));
    if (gone.size === 0) {
      return;
    }
    for (const path of gone) {
      this.parts.set(path, null);
      if (this.base.has(relsPathOf(path))) this.parts.set(relsPathOf(path), null);
    }
    if (!this.view().has(CONTENT_TYPES)) {
      return;
    }
    this.edit(CONTENT_TYPES, (types) =>
      without(types, (scan) => {
        const name = scan.name === 'Override' ? scan.attr('PartName') : null;
        // Some files list the parts of relationships too.
        return name !== null && this.parts.get(name.slice(1).toLowerCase()) === null;
      }),
    );
  }
}

/** Every part that can be reached from the package itself, by its path in lower case. */
function related(pack: XlsxPackage): Set<string> {
  const found = new Set<string>();
  const open = [''];
  for (let path = open.pop(); path !== undefined; path = open.pop()) {
    for (const { target, external } of pack.rels(path)) {
      const part = target.toLowerCase();
      if (!external && !found.has(part) && pack.has(part)) {
        found.add(part);
        open.push(part);
      }
    }
  }
  return found;
}
