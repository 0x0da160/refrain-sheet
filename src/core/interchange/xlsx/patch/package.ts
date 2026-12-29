// SPDX-License-Identifier: MIT
/**
 * Changes to the parts of an `.xlsx` package, gathered until the file is
 * written: parts given another text, added or taken out, with the
 * relationships and content types that go with them. What is not changed is
 * never touched.
 */
import { XmlSink } from '../write/package';
import { relsPathOf, type XlsxPackage } from '../package';
import type { MadePart } from '../zip';
import { attrOf, mapTags } from '../move/xml';
import { prefixOf, withAttr } from '../raw-xml';
import { attrs, RELATIONSHIP_NS, SPREADSHEET_NS, XML_DECLARATION, XmlScanner } from '../xml';
import type { LinkTarget } from '../write/links';

const CONTENT_TYPES = '[Content_Types].xml';
const NO_RELATIONSHIPS = `${XML_DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`;
/** Where the strict variant of the format has names of its own for the same things. */
const STRICT = 'http://purl.oclc.org/ooxml/';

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

/** `xml` with one more element for each of `all` at the end of its root, null when it has no root that ends. */
function withLast(
  xml: string,
  name: string,
  ...all: ReadonlyArray<Readonly<Record<string, string>>>
): string | null {
  const scan = new XmlScanner(xml);
  if (!scan.next()) {
    return null;
  }
  const { from, to, empty } = scan;
  const prefix = prefixOf(xml.slice(from, to));
  const elements = all.map((values) => `<${prefix}${name}${attrs(values)}/>`).join('');
  if (empty) {
    const tag = xml.slice(from, to).replace(/\s*\/>$/, '>');
    return `${xml.slice(0, from)}${tag}${elements}</${prefix}${scan.name}>${xml.slice(to)}`;
  }
  const end = xml.lastIndexOf('</');
  return end < to ? null : `${xml.slice(0, end)}${elements}${xml.slice(end)}`;
}

/** Whether two names stand for one part, which their case does not change. */
const isSamePart = (name: string | null, path: string): boolean =>
  name?.toLowerCase() === `/${path}`.toLowerCase();

/** The list of content types with the one of a new part: by its extension, or for itself where that says another. */
function withType(listed: string, path: string, type: string): string | null {
  // A list may name a part the file does not have, and a second type for one part leaves a file nobody opens.
  const types = without(
    listed,
    (scan) => scan.name === 'Override' && isSamePart(scan.attr('PartName'), path),
  );
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  const scan = new XmlScanner(types);
  const byExtension = new Map<string | undefined, string | null>();
  let first = -1;
  while (scan.next()) {
    if (!scan.closing && scan.name === 'Default') {
      first = first < 0 ? scan.from : first;
      byExtension.set(scan.attr('Extension')?.toLowerCase(), scan.attr('ContentType'));
    }
  }
  if (byExtension.get(extension) === type) {
    return types;
  }
  if (first < 0 || extension === 'xml' || byExtension.has(extension)) {
    return withLast(types, 'Override', { PartName: `/${path}`, ContentType: type });
  }
  const tag = `<${prefixOf(types.slice(first))}Default${attrs({ Extension: extension, ContentType: type })}/>`;
  return types.slice(0, first) + tag + types.slice(first);
}

export class PackagePatch {
  /** Set when a part that has to change cannot be read, so that nothing can be written. */
  failed = false;
  /** The new content of each part that changes, by its path in lower case; null when it goes. */
  readonly parts: Map<string, Uint8Array | MadePart | null>;
  /** The paths of the parts as they are written, by the same in lower case. */
  readonly names: Map<string, string>;

  /** Goes on from the changes of `patch`, which keeps its own. */
  constructor(
    readonly base: XlsxPackage,
    patch?: PackagePatch,
  ) {
    this.parts = new Map(patch?.parts);
    this.names = new Map(patch?.names);
  }

  /** Take over what was changed in `other`, which went on from this one. */
  adopt(other: PackagePatch): void {
    other.parts.forEach((content, path) => this.parts.set(path, content));
    other.names.forEach((name, path) => this.names.set(path, name));
  }

  /** The package as it is with the changes made so far. */
  view(): XlsxPackage {
    return this.base.with(this.parts);
  }

  set(path: string, text: string | Uint8Array | MadePart | readonly string[]): void {
    this.names.set(path.toLowerCase(), path);
    if (typeof text === 'object' && ('packed' in text || text instanceof Uint8Array)) {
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

  /** Whether the file is of the strict variant of the format. */
  get isStrict(): boolean {
    return this.base.text(relsPathOf(''))?.includes(`${STRICT}officeDocument/`) === true;
  }

  /** The namespace of relationships and of worksheets, as the file writes them. */
  get namespaces(): { relationships: string; spreadsheet: string } {
    return this.isStrict
      ? {
          relationships: `${STRICT}officeDocument/relationships`,
          spreadsheet: `${STRICT}spreadsheetml/main`,
        }
      : { relationships: RELATIONSHIP_NS, spreadsheet: SPREADSHEET_NS };
  }

  /** The path of a new part: `stem` with the first number that is free, and `end`. */
  freePath(stem: string, end: string): string {
    const pack = this.view();
    let n = 1;
    // The relationships of a part that is not there would become those of the new one.
    while (pack.has(`${stem}${n}${end}`) || pack.has(relsPathOf(`${stem}${n}${end}`))) n += 1;
    return `${stem}${n}${end}`;
  }

  /**
   * Add the part at `path`, related to the one at `owner` by a relationship
   * of the format's own `type` (`comments`); returns the relationship's id.
   */
  add(path: string, text: string, contentType: string, owner: string, type: string): string {
    this.addPart(path, text, contentType);
    return this.relate(owner, path, type);
  }

  addPart(path: string, content: string | Uint8Array, contentType: string): void {
    this.set(path, content);
    if (this.view().has(CONTENT_TYPES)) {
      this.edit(CONTENT_TYPES, (types) => withType(types, path, contentType));
    }
  }

  /** Relate the part at `owner` to the one at `path`; returns the relationship's id. */
  relate(owner: string, path: string, type: string): string {
    return this.addRelationships(owner, type, [{ Target: `/${path}` }])[0];
  }

  /** Relate the part at `owner` to addresses outside the file; returns the relationships' ids. */
  relateExternal(owner: string, type: string, addresses: readonly string[]): ReadonlyMap<string, string> {
    const targets = addresses.map((Target) => ({ Target, TargetMode: 'External' }));
    const ids = targets.length === 0 ? [] : this.addRelationships(owner, type, targets);
    return new Map(addresses.map((address, i) => [address, ids[i]]));
  }

  /** Relate the part at `owner` to an address or a place in the file; returns the relationship's id. */
  relateLink(owner: string, target: LinkTarget): string {
    return this.addRelationships(owner, 'hyperlink', [{ ...target }])[0];
  }

  private addRelationships(
    owner: string,
    type: string,
    targets: ReadonlyArray<Readonly<Record<string, string>>>,
  ): string[] {
    if (!this.view().has(relsPathOf(owner))) {
      this.set(relsPathOf(owner), NO_RELATIONSHIPS);
    }
    const taken = new Set(
      this.view()
        .rels(owner)
        .map(({ id }) => id),
    );
    let n = taken.size;
    const Type = `${this.namespaces.relationships}/${type}`;
    const added = targets.map((target) => {
      do n += 1;
      while (taken.has(`rId${n}`));
      return { Id: `rId${n}`, Type, ...target };
    });
    this.edit(relsPathOf(owner), (rels) => withLast(rels, 'Relationship', ...added));
    return added.map(({ Id }) => Id);
  }

  /** Have the part at `path`, which the one at `owner` is related to, be one of another type. */
  retype(path: string, contentType: string, owner: string, type: string): void {
    const isPart = (name: string | null): boolean => isSamePart(name, path);
    this.edit(CONTENT_TYPES, (types) =>
      mapTags(types, (name, tag) =>
        name === 'Override' && isPart(attrOf(tag, 'PartName'))
          ? withAttr(tag, 'ContentType', contentType)
          : tag,
      ),
    );
    const own = this.view().rels(owner);
    const ids = new Set(own.flatMap((rel) => (!rel.external && isPart(`/${rel.target}`) ? [rel.id] : [])));
    this.edit(relsPathOf(owner), (rels) =>
      mapTags(rels, (name, tag) =>
        name === 'Relationship' && ids.has(attrOf(tag, 'Id') ?? '')
          ? withAttr(tag, 'Type', `${this.namespaces.relationships}/${type}`)
          : tag,
      ),
    );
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
