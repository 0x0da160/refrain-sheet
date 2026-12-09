// SPDX-License-Identifier: MIT
/** Building SVG elements: charts, drawn shapes, and their exported pictures. */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** An SVG `tag` element with `attrs` set as attributes and, when given, `text` as its content. */
export function svgNode(tag: string, attrs: Record<string, string | number> = {}, text?: string): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) {
    node.setAttribute(name, String(value));
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}
