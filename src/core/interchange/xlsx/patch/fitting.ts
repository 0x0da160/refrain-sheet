// SPDX-License-Identifier: MIT
/** What elements of drawings and charts need to go into a part that exists: its prefixes, and the order of their children. */
import { namespacesIn, type RawChild } from '../raw-xml';
import { CHART_NS, DRAWING_NS, RELATIONSHIP_NS, SHEET_DRAWING_NS } from '../xml';

/** The namespaces of drawings, and the names the strict variant of the format has for them. */
const NAMESPACES: ReadonlyArray<readonly [prefix: string, usual: string, strict: string]> = [
  ['xdr', SHEET_DRAWING_NS, 'http://purl.oclc.org/ooxml/drawingml/spreadsheetDrawing'],
  ['a', DRAWING_NS, 'http://purl.oclc.org/ooxml/drawingml/main'],
  ['c', CHART_NS, 'http://purl.oclc.org/ooxml/drawingml/chart'],
  ['r', RELATIONSHIP_NS, 'http://purl.oclc.org/ooxml/officeDocument/relationships'],
];

/** Fits XML of this app's own making into a part, whose elements may have other prefixes. */
export class Fitting {
  private readonly known: ReadonlyMap<string, string>;

  constructor(
    /** The start tag of the part's root. */
    root: string,
    private readonly strict: boolean,
  ) {
    this.known = namespacesIn(root);
  }

  /** `xml`, one element, with the namespaces it uses and the part does not declare; as the variant has it. */
  fit(xml: string): string {
    const own = namespacesIn(xml.slice(0, xml.indexOf('>') + 1));
    const used = new Set([...xml.matchAll(/<([\w.-]+):/g)].map(([, prefix]) => prefix));
    const missing = NAMESPACES.flatMap(([prefix, usual, strict]) => {
      const name = this.strict ? strict : usual;
      const isGiven = this.known.get(prefix) === name || own.has(prefix);
      return used.has(prefix) && !isGiven ? [` xmlns:${prefix}="${usual}"`] : [];
    });
    const whole = xml.replace(/^<[^\s/>]+/, (name) => name + missing.join(''));
    return this.strict ? inStrict(whole) : whole;
  }

  /** The same as the child of an element. */
  child(xml: string): RawChild {
    return { name: nameOf(xml), xml: this.fit(xml) };
  }
}

const inStrict = (xml: string): string =>
  NAMESPACES.reduce((now, [, usual, strict]) => now.split(`"${usual}"`).join(`"${strict}"`), xml).replace(
    /<a:srcRect[^<>]*>/g,
    (tag) => tag.replace(/"(\d+)"/g, (_, share: string) => `"${Number(share) / 1000}%"`),
  );

const nameOf = (xml: string): string => /^<(?:[^\s/>:]+:)?([^\s/>]+)/.exec(xml)![1];

export const FILLS = ['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill'];
export const SHAPE_ORDER = [
  ...['xfrm', 'custGeom', 'prstGeom', ...FILLS, 'ln', 'effectLst', 'effectDag', 'scene3d', 'sp3d', 'extLst'],
];
export const LINE_ORDER = [
  ...[...FILLS, 'prstDash', 'custDash', 'round', 'bevel', 'miter', 'headEnd', 'tailEnd', 'extLst'],
];
export const FONT_ORDER = [
  ...['ln', ...FILLS, 'effectLst', 'effectDag', 'highlight', 'uLnTx', 'uLn', 'uFillTx', 'uFill'],
  ...['latin', 'ea', 'cs', 'sym', 'hlinkClick', 'hlinkMouseOver', 'rtl', 'extLst'],
];
