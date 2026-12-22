// SPDX-License-Identifier: MIT
/**
 * The parts of an `.xlsx` file and the relationships between them (Open
 * Packaging Conventions): which part a relationship id names, and a part's
 * content as text or as an XML tree. Relationships to anything outside the
 * file are reported as external and never followed.
 */
import type { ZipData } from '../../csv/csv-engine';
import { boolAttr, childrenOf, parseXml, type XmlNode } from './xml';
import { ZipArchive, type ZipPart } from './zip';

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

export class XlsxPackage {
  private readonly relationships = new Map<string, Relationship[]>();

  constructor(private readonly zip: ZipArchive) {}

  static open(bytes: Uint8Array): XlsxPackage | null {
    const zip = ZipArchive.open(bytes);
    return zip ? new XlsxPackage(zip) : null;
  }

  has(path: string): boolean {
    return this.zip.has(path);
  }

  /** Whether any part lies under `folder` (`xl/pivotTables/`). */
  hasUnder(folder: string): boolean {
    const prefix = folder.toLowerCase();
    for (const name of this.zip.names()) {
      if (name.startsWith(prefix)) {
        return true;
      }
    }
    return false;
  }

  read(path: string): ZipPart {
    return this.zip.read(path);
  }

  /** A part as the file holds it, or null when it is missing or cannot be read. */
  data(path: string): ZipData | null {
    return this.zip.data(path);
  }

  /** A part as text, or null when it is missing or cannot be read. */
  text(path: string): string | null {
    const part = this.zip.read(path);
    return part.ok ? decodeText(part.bytes) : null;
  }

  /** A part as a tree, or null when it is missing or is not XML. */
  xml(path: string): XmlNode | null {
    const text = this.text(path);
    return text === null ? null : parseXml(text);
  }

  /** The relationships of the part at `path` (`''`: of the package itself). */
  rels(path: string): readonly Relationship[] {
    const known = this.relationships.get(path);
    if (known) {
      return known;
    }
    const cut = path.lastIndexOf('/') + 1;
    const root = this.xml(`${path.slice(0, cut)}_rels/${path.slice(cut)}.rels`);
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
          target: external ? target : resolvePart(path, target),
          external,
        },
      ];
    });
    this.relationships.set(path, list);
    return list;
  }

  /** The part a relationship id of the part at `from` names, or null. */
  partOf(from: string, id: string | null | undefined): string | null {
    const rel = id === null || id === undefined ? undefined : this.rels(from).find((r) => r.id === id);
    return rel && !rel.external ? rel.target : null;
  }

  /** The first part related to `from` by a relationship of this type, or null. */
  partOfType(from: string, type: string): string | null {
    return this.rels(from).find((r) => r.type === type && !r.external)?.target ?? null;
  }
}

/** A part's text: UTF-8, or UTF-16 when its byte order mark says so. */
export function decodeText(bytes: Uint8Array): string | null {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';
  try {
    return new TextDecoder(encoding).decode(bytes);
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
