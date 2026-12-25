// SPDX-License-Identifier: MIT
/** The settings of later versions at the end of a worksheet part: one `<ext>` for each kind, told by its `uri`. */
import { attrOf } from '../move/xml';
import { putTogether, takeApart } from '../raw-xml';

/** Where the entries of one kind are: in the list `list`, in the `<ext>` with this `uri`. */
export interface ExtensionList {
  uri: string;
  list: string;
}

/** Names of these settings never take the prefix a worksheet has for its own elements. */
const OWN_NAMES = /<(\/?)(?!\/|x14:|xm:)/g;

/** `xml`, written for a part without prefixes, for one whose elements have the prefix `prefix`. */
export const withPrefix = (xml: string, prefix: string): string =>
  prefix === '' ? xml : xml.replace(OWN_NAMES, `<$1${prefix}`);

/**
 * The extension lists of a worksheet with `entries` added to those of their
 * kind; `whole` is an `<ext>` with nothing but them, for a worksheet that has
 * none of the kind yet.
 */
export function withEntries(
  lists: readonly string[],
  { uri, list }: ExtensionList,
  entries: ReadonlyArray<{ name: string; xml: string }>,
  whole: string,
  prefix: string,
): string[] {
  let isIn = false;
  const known = lists.map((own) => {
    const { tag: open, children } = takeApart(own);
    return putTogether({
      tag: open,
      children: children.map((ext) => {
        if (isIn || attrOf(ext.xml, 'uri')?.toUpperCase() !== uri.toUpperCase()) {
          return ext;
        }
        const outer = takeApart(ext.xml);
        const at = outer.children.findIndex(({ name }) => name === list);
        if (at < 0) {
          return ext;
        }
        isIn = true;
        const inner = takeApart(outer.children[at].xml);
        const all = putTogether({ tag: inner.tag, children: [...inner.children, ...entries] });
        const now = outer.children.map((child, i) => (i === at ? { ...child, xml: all } : child));
        return { ...ext, xml: putTogether({ tag: outer.tag, children: now }) };
      }),
    });
  });
  if (isIn) {
    return known;
  }
  const ext = { name: 'ext', xml: withPrefix(whole, prefix) };
  const { tag: open, children } = takeApart(lists[0] ?? `<${prefix}extLst/>`);
  return [putTogether({ tag: open, children: [ext, ...children] }), ...lists.slice(1)];
}
