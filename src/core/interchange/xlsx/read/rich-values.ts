// SPDX-License-Identifier: MIT
/**
 * What a cell holds beside the value written in it: `#VALUE!` stands in the
 * file for a picture placed in the cell and for the newer kinds of errors, and
 * the cell's `vm` leads to what it really is. The way there is long: the value
 * metadata, a block of future metadata, a rich value, its structure, and for a
 * picture a relationship and its part.
 */
import { pictureText } from '../../../formula/picture-value';
import type { ErrorCode } from '../../../formula/value';
import type { SheetImage } from '../../../workbook/sheet/images';
import type { XlsxPackage } from '../package';
import { child, childrenOf, decodeXString, descendants, numAttr, type XmlNode } from '../xml';
import { pictureOf } from './drawing';

/** A picture placed in a cell, with its alternative text, or the error the cell shows. */
export type RichValue = { picture: SheetImage; alt: string } | { error: ErrorCode };

/** The errors older applications do not know, by the number the file has for them. */
const NEWER_ERRORS: Readonly<Record<string, ErrorCode>> = { '8': '#SPILL!', '13': '#CALC!' };

interface Parts {
  /** For each `vm` (the first is 1) the place of its rich value, or null. */
  places: Array<number | null>;
  values: XmlNode[];
  structures: Array<{ kind: string; keys: string[] }>;
}

export class RichValues {
  private parts: Parts | null = null;
  private readonly known = new Map<number, RichValue | null>();

  constructor(
    private readonly pack: XlsxPackage,
    /** The workbook part. */
    private readonly book: string,
    /** The pictures read so far, by part. */
    private readonly pictures: Map<string, SheetImage | null>,
  ) {}

  /** How many different `vm` cells may have: 1 to this. */
  get count(): number {
    return (this.parts ??= this.readParts()).places.length;
  }

  /** What the cells with this `vm` hold, or null when the app does not know it. */
  at(vm: number): RichValue | null {
    let value = this.known.get(vm);
    if (value === undefined) {
      value = this.read(vm);
      this.known.set(vm, value);
    }
    return value;
  }

  private read(vm: number): RichValue | null {
    this.parts ??= this.readParts();
    const { places, values, structures } = this.parts;
    const own = values[places[vm - 1] ?? -1];
    const structure = structures[numAttr(own?.attrs.s) ?? -1];
    if (!own || !structure) {
      return null;
    }
    const held = childrenOf(own, 'v').map((node) => node.text);
    const value = (key: string): string | undefined => held[structure.keys.indexOf(key)];
    switch (structure.kind) {
      case '_error': {
        const error = NEWER_ERRORS[value('errorType') ?? ''];
        return error ? { error } : null;
      }
      case '_localImage':
        return this.picture(this.localPart(value('_rvRel:LocalImageIdentifier')), value('Text'));
      case '_webimage':
        // The picture as it was when the file was saved: its address is never opened.
        return this.picture(this.webPart(value('WebImageIdentifier')), value('Text'));
      default:
        return null;
    }
  }

  private picture(part: string | null, alt = ''): RichValue | null {
    const picture = part === null ? null : pictureOf(part, { pack: this.pack, pictures: this.pictures });
    return picture && { picture, alt: pictureText(decodeXString(alt)) };
  }

  private localPart(place: string | undefined): string | null {
    const from = this.pack.partOfType(this.book, 'richvaluerel');
    const node = from === null ? null : this.pack.xml(from);
    return from && node ? this.pack.partOf(from, childrenOf(node, 'rel')[Number(place)]?.attrs.id) : null;
  }

  private webPart(place: string | undefined): string | null {
    const from = this.pack.partOfType(this.book, 'rdrichvaluewebimage');
    const node = from === null ? null : this.pack.xml(from);
    const image = node ? descendants(node, 'webImageSrd')[Number(place)] : undefined;
    return from && image ? this.pack.partOf(from, child(image, 'blip')?.attrs.id) : null;
  }

  private readParts(): Parts {
    const xml = (type: string): XmlNode | null => {
      const path = this.pack.partOfType(this.book, type);
      return path === null ? null : this.pack.xml(path);
    };
    const metadata = xml('sheetmetadata') ?? undefined;
    return {
      places: placesOf(metadata),
      values: childrenOf(xml('rdrichvalue') ?? undefined, 'rv'),
      structures: childrenOf(xml('rdrichvaluestructure') ?? undefined, 's').map((node) => ({
        kind: node.attrs.t ?? '',
        keys: childrenOf(node, 'k').map((key) => key.attrs.n ?? ''),
      })),
    };
  }
}

/** For each block of value metadata, the place of the rich value it leads to. */
function placesOf(metadata: XmlNode | undefined): Array<number | null> {
  const types = childrenOf(child(metadata, 'metadataTypes'), 'metadataType').map((node) => node.attrs.name);
  const future = childrenOf(metadata, 'futureMetadata').find((node) => node.attrs.name === 'XLRICHVALUE');
  const blocks = childrenOf(future, 'bk').map((node) => numAttr(descendants(node, 'rvb')[0]?.attrs.i));
  return childrenOf(child(metadata, 'valueMetadata'), 'bk').map((node) => {
    const own = childrenOf(node, 'rc').find((rc) => types[(numAttr(rc.attrs.t) ?? 0) - 1] === 'XLRICHVALUE');
    return own ? (blocks[numAttr(own.attrs.v) ?? -1] ?? null) : null;
  });
}
