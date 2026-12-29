// SPDX-License-Identifier: MIT
/**
 * The parts of an `.xlsx` file and the relationships between them (Open
 * Packaging Conventions): which part a relationship id names, and a part's
 * content as text or as an XML tree. Relationships to anything outside the
 * file are reported as external and never followed.
 */
import type { ZipData } from '../../csv/engine';
import { boolAttr, childrenOf, parseXml, type XmlNode } from './xml';
import { type DeflatedEntry, type MadePart, ZipArchive, type ZipPart } from './zip';

export interface Relationship {
  id: string;
  /** The last segment of the relationship type (`worksheet`, `drawing`, …), in lower case. */
  type: string;
  /** The part's path in the package, or the address of an external one. */
  target: string;
  external: boolean;
}

/** The part `target` names, seen from the part at `from`. */
function resolvePart(from: string, target: string): string {
  let path = target.replace(/\\/g, '/').replace(/[?#].*$/, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not percent-encoded: the name is meant as written.
  }
  const base = path.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const step of path.split('/')) {
    if (step === '..') {
      base.pop();
    } else if (step !== '' && step !== '.') {
      base.push(step);
    }
  }
  return base.join('/');
}

/**
 * Most text of one package read into trees (UTF-16 code units). Everything
 * but the cells is read this way and is small in real files, while a part
 * named by thousands of relationships would be read thousands of times.
 */
const MAX_TREE_TEXT = 128 * 1024 * 1024;

/** The relationships of one part, in order and by id (the first one of an id counts). */
interface Relationships {
  readonly list: readonly Relationship[];
  readonly byId: ReadonlyMap<string, Relationship>;
}

/** The path of the part with the relationships of the one at `path` (`''`: of the package itself). */
export function relsPathOf(path: string): string {
  const cut = path.lastIndexOf('/') + 1;
  return `${path.slice(0, cut)}_rels/${path.slice(cut)}.rels`;
}

export class XlsxPackage {
  private readonly relationships = new Map<string, Relationships>();
  private readonly entries = new Map<string, DeflatedEntry>();
  private treeText = 0;

  private constructor(
    private readonly zip: ZipArchive,
    /** Parts that hold something else than in the archive, or are gone, by their path in lower case. */
    private readonly changed: ReadonlyMap<string, Uint8Array | MadePart | null> = new Map(),
  ) {}

  static open(bytes: Uint8Array): XlsxPackage | null {
    const zip = ZipArchive.open(bytes);
    return zip ? new XlsxPackage(zip) : null;
  }

  /** The package with other content for some of its parts, null for one that is gone. */
  with(changed: ReadonlyMap<string, Uint8Array | MadePart | null>): XlsxPackage {
    return new XlsxPackage(this.zip, new Map([...this.changed, ...changed]));
  }

  has(path: string): boolean {
    const own = this.changed.get(path.toLowerCase());
    return own === undefined ? this.zip.has(path) : own !== null;
  }

  /** Whether any part lies under `folder` (`xl/pivotTables/`). */
  hasUnder(folder: string): boolean {
    const prefix = folder.toLowerCase();
    for (const name of [...this.zip.names(), ...this.changed.keys()]) {
      if (name.startsWith(prefix) && this.has(name)) {
        return true;
      }
    }
    return false;
  }

  /** A part's bytes; one of more than `most` bytes is too large, and is not decompressed to find out. */
  read(path: string, most?: number): ZipPart {
    const own = this.changed.get(path.toLowerCase());
    if (own === undefined) {
      return this.zip.read(path, most);
    }
    return own ? { ok: true, bytes: 'packed' in own ? own.bytes() : own } : { ok: false, error: 'missing' };
  }

  /** A part as the file holds it, or null when it is missing or cannot be read. */
  data(path: string): ZipData | null {
    return this.zip.data(path);
  }

  /** A part as text, or null when it is missing or cannot be read. */
  text(path: string): string | null {
    const part = this.read(path);
    return part.ok ? decodeText(part.bytes) : null;
  }

  /**
   * A part's text exactly as it is, to be changed and written again as UTF-8:
   * for a part in UTF-8 that gives its bytes back, and one in another encoding
   * comes with a declaration that says UTF-8. Null when it is missing or
   * cannot be read.
   */
  source(path: string): string | null {
    const part = this.read(path);
    if (!part.ok) {
      return null;
    }
    const encoding = encodingOf(part.bytes);
    try {
      if (encoding === 'utf-8') {
        const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(part.bytes);
        if (part.entry) {
          this.entries.set(path.toLowerCase(), part.entry);
        }
        return text;
      }
      const text = new TextDecoder(encoding, { fatal: true }).decode(part.bytes);
      return text.replace(/^<\?xml\s[^>]*>/, (tag) => tag.replace(DECLARED_ENCODING, '$1UTF-8'));
    } catch {
      return null; // not in the encoding it says, or longer than a string can be
    }
  }

  /** The entry whose bytes are those of the text {@link source} gave, or null when it is small or that is another text. */
  entryOf(path: string): DeflatedEntry | null {
    return this.entries.get(path.toLowerCase()) ?? null;
  }

  /**
   * A part as a tree, or null when it is missing, is not XML, or is past what
   * one package may hold. `change` is made to its text first.
   */
  xml(path: string, change?: (text: string) => string): XmlNode | null {
    const text = this.treeText > MAX_TREE_TEXT ? null : this.text(path);
    if (text === null) {
      return null;
    }
    this.treeText += text.length;
    return parseXml(change ? change(text) : text);
  }

  /** The relationships of the part at `path` (`''`: of the package itself). */
  rels(path: string): readonly Relationship[] {
    return this.relationshipsOf(path).list;
  }

  /** The relationship of the part at `from` with this id, or undefined. */
  rel(from: string, id: string | null | undefined): Relationship | undefined {
    return id === null || id === undefined ? undefined : this.relationshipsOf(from).byId.get(id);
  }

  private relationshipsOf(path: string): Relationships {
    const known = this.relationships.get(path);
    if (known) {
      return known;
    }
    const root = this.xml(relsPathOf(path));
    const list = childrenOf(root ?? undefined, 'Relationship').flatMap((node): Relationship[] => {
      const { Id: id, Target: target, Type: type = '', TargetMode: mode } = node.attrs;
      if (id === undefined || target === undefined) {
        return [];
      }
      const external = mode?.toLowerCase() === 'external';
      return [
        {
          id,
          type: type.slice(type.lastIndexOf('/') + 1).toLowerCase(),
          // A link to a place in the file names no part.
          target: external || target.startsWith('#') ? target : resolvePart(path, target),
          external,
        },
      ];
    });
    const byId = new Map<string, Relationship>();
    for (const rel of list) {
      if (!byId.has(rel.id)) {
        byId.set(rel.id, rel);
      }
    }
    const read = { list, byId };
    this.relationships.set(path, read);
    return read;
  }

  /** The part a relationship id of the part at `from` names, or null. */
  partOf(from: string, id: string | null | undefined): string | null {
    const rel = this.rel(from, id);
    return rel && !rel.external ? rel.target : null;
  }

  /** The first part related to `from` by a relationship of this type, or null. */
  partOfType(from: string, type: string): string | null {
    return this.partsOfType(from, type)[0] ?? null;
  }

  /** Every part related to `from` by a relationship of this type, each once. */
  partsOfType(from: string, type: string): string[] {
    const found = this.rels(from).filter((r) => r.type === type && !r.external);
    return [...new Set(found.map((r) => r.target))];
  }
}

/** The encoding an XML declaration names, after what stands before the name. */
const DECLARED_ENCODING = /(\sencoding\s*=\s*["'])([\w.:-]+)/;

/** The encoding of a part: the one its first bytes or its declaration say, and UTF-8 otherwise. */
function encodingOf(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff || (first === 0x3c && second === 0)) {
    return 'utf-16le';
  }
  if (first === 0xfe || (first === 0 && second === 0x3c)) {
    return 'utf-16be';
  }
  const start = String.fromCharCode(...bytes.subarray(0, 200));
  const declared = start.startsWith('<?xml')
    ? DECLARED_ENCODING.exec(start.slice(0, start.indexOf('>')))?.[2]
    : undefined;
  try {
    const { encoding } = new TextDecoder(declared);
    return encoding.startsWith('utf-16') ? 'utf-8' : encoding; // its declaration would not be readable
  } catch {
    return 'utf-8'; // a name no decoder knows
  }
}

/** A part's text, in whatever encoding it is. */
export function decodeText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(encodingOf(bytes)).decode(bytes);
  } catch {
    return null; // longer than a string can be
  }
}

/** The branch of an `mc:AlternateContent` to read: the first choice this reader may understand, else the fallback. */
export function alternateBranch(node: XmlNode): XmlNode | undefined {
  const known = node.children.find(
    (c) => c.name === 'Choice' && /^(?:a14|xdr14|x14|c14)?$/.test(c.attrs.Requires ?? ''),
  );
  return known ?? node.children.find((c) => c.name === 'Fallback') ?? node.children[0];
}

/** A `CT_Boolean`-style element (`<b/>`, `<b val="0"/>`): absent is false. */
export function flagElement(node: XmlNode | undefined): boolean {
  return node !== undefined && boolAttr(node.attrs.val, true);
}
