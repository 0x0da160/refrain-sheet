// SPDX-License-Identifier: MIT
/**
 * The parts of an `.xlsx` package being written: each part's content, its
 * content type, and the relationships that connect them.
 */
import { attrs, tag, XML_DECLARATION } from '../xml';
import { buildZip, type PackedPart, type ZipEntry } from '../zip';
import type { LinkTarget } from './links';

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const SHEET_ML = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** The content type of each part this app writes, by its relationship type. */
const CONTENT_TYPES = {
  officeDocument: `${SHEET_ML}.sheet.main+xml`,
  worksheet: `${SHEET_ML}.worksheet+xml`,
  styles: `${SHEET_ML}.styles+xml`,
  sharedStrings: `${SHEET_ML}.sharedStrings+xml`,
  sheetMetadata: `${SHEET_ML}.sheetMetadata+xml`,
  comments: `${SHEET_ML}.comments+xml`,
  table: `${SHEET_ML}.table+xml`,
  drawing: 'application/vnd.openxmlformats-officedocument.drawing+xml',
  chart: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
  richValueRel: 'application/vnd.ms-excel.richvaluerel+xml',
  rdRichValue: 'application/vnd.ms-excel.rdrichvalue+xml',
  rdRichValueStructure: 'application/vnd.ms-excel.rdrichvaluestructure+xml',
  rdRichValueTypes: 'application/vnd.ms-excel.rdrichvaluetypes+xml',
  /** Typed by its extension instead ({@link EXTENSIONS}). */
  image: null,
  vmlDrawing: null,
} as const;
export type PartType = keyof typeof CONTENT_TYPES;

const RICH_DATA = 'http://schemas.microsoft.com/office/2017/06/relationships';
/** The relationship types that are not among the format's own ({@link OFFICE}). */
const LATER_TYPES: Readonly<Partial<Record<string, string>>> = {
  richValueRel: 'http://schemas.microsoft.com/office/2022/10/relationships/richValueRel',
  rdRichValue: `${RICH_DATA}/rdRichValue`,
  rdRichValueStructure: `${RICH_DATA}/rdRichValueStructure`,
  rdRichValueTypes: `${RICH_DATA}/rdRichValueTypes`,
};

const EXTENSIONS: Readonly<Record<string, string>> = {
  rels: 'application/vnd.openxmlformats-package.relationships+xml',
  xml: 'application/xml',
  vml: 'application/vnd.openxmlformats-officedocument.vmlDrawing',
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

/** Text encoded piece by piece, so a large part never has to be one string. */
export class XmlSink {
  private readonly encoder = new TextEncoder();
  private readonly chunks: Uint8Array[] = [];
  private pending: string[] = [];
  private pendingLength = 0;

  constructor(start: string) {
    this.push(start);
  }

  push(text: string): void {
    this.pending.push(text);
    this.pendingLength += text.length;
    if (this.pendingLength > 1 << 20) {
      this.flush();
    }
  }

  /** Text already encoded, such as another sink's. */
  pushBytes(bytes: Uint8Array): void {
    this.flush();
    this.chunks.push(bytes);
  }

  bytes(): Uint8Array {
    this.flush();
    const out = new Uint8Array(this.chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let at = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }

  private flush(): void {
    if (this.pending.length > 0) {
      this.chunks.push(this.encoder.encode(this.pending.join('')));
      this.pending = [];
      this.pendingLength = 0;
    }
  }
}

/** The path of `to` as seen from the folder of `from` (`../../drawings/drawing1.xml`). */
function relativePath(from: string, to: string): string {
  const base = from.split('/').slice(0, -1);
  const target = to.split('/');
  let shared = 0;
  while (shared < base.length && base[shared] === target[shared]) shared += 1;
  return [...base.slice(shared).map(() => '..'), ...target.slice(shared)].join('/');
}

interface Part {
  path: string;
  data: Uint8Array | PackedPart;
  type: PartType;
}

export class PackageWriter {
  private readonly parts: Part[] = [];
  /** Relationships by the part they belong to ('' for the package). */
  private readonly rels = new Map<string, string[]>();

  /** Add the part at `path` (`xl/styles.xml`); a string gets the XML declaration. */
  add(path: string, type: PartType, content: string | Uint8Array | PackedPart): void {
    const data =
      typeof content === 'string' ? new TextEncoder().encode(`${XML_DECLARATION}${content}`) : content;
    this.parts.push({ path, data, type });
  }

  /** Connect `from` to the part `to`; returns the relationship id. */
  relate(from: string, type: PartType, to: string): string {
    return this.addRelationship(from, type, { Target: relativePath(from, to) });
  }

  /** Connect `from` to an address outside the file; returns the relationship id. */
  relateExternal(from: string, type: 'hyperlink', address: string): string {
    return this.relateLink(from, { Target: address, TargetMode: 'External' }, type);
  }

  /** Connect `from` to an address or a place in the file; returns the relationship id. */
  relateLink(from: string, target: LinkTarget, type = 'hyperlink'): string {
    return this.addRelationship(from, type, { ...target });
  }

  private addRelationship(from: string, type: string, target: Readonly<Record<string, string>>): string {
    const list = this.rels.get(from) ?? [];
    this.rels.set(from, list);
    const id = `rId${list.length + 1}`;
    list.push(tag('Relationship', { Id: id, Type: LATER_TYPES[type] ?? `${OFFICE}/${type}`, ...target }));
    return id;
  }

  zip(): Promise<Uint8Array> {
    const encoder = new TextEncoder();
    const rels: ZipEntry[] = [...this.rels].map(([from, list]) => {
      const slash = from.lastIndexOf('/');
      return {
        name: `${from.slice(0, slash + 1)}_rels/${from.slice(slash + 1)}.rels`,
        data: encoder.encode(
          `${XML_DECLARATION}<Relationships xmlns="${PACKAGE}/relationships">${list.join('')}</Relationships>`,
        ),
      };
    });
    const types = { name: '[Content_Types].xml', data: encoder.encode(this.contentTypes()) };
    return buildZip([types, ...rels, ...this.parts.map(({ path, data }) => ({ name: path, data }))]);
  }

  private contentTypes(): string {
    const used = new Set([
      'rels',
      'xml',
      ...this.parts.map(({ path }) => path.slice(path.lastIndexOf('.') + 1)),
    ]);
    const defaults = Object.entries(EXTENSIONS)
      .filter(([extension]) => used.has(extension))
      .map(([Extension, ContentType]) => `<Default${attrs({ Extension, ContentType })}/>`);
    const overrides = this.parts.flatMap(({ path, type }) => {
      const contentType = CONTENT_TYPES[type];
      return contentType === null
        ? []
        : [tag('Override', { PartName: `/${path}`, ContentType: contentType })];
    });
    return `${XML_DECLARATION}<Types xmlns="${PACKAGE}/content-types">${defaults.join('')}${overrides.join('')}</Types>`;
  }
}
