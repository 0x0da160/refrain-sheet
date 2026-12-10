// SPDX-License-Identifier: MIT
// Read a built landing page as Markdown, for llms-full.txt (see
// scripts/build/landing.mjs). It reads the page the build has just written,
// so the Markdown always says exactly what the page says: headings stay
// headings, lists stay lists, the comparison stays a table, each FAQ entry
// becomes a heading and its answer, and links and images get absolute URLs.
// What a reader cannot see as text is left out: decoration hidden from
// assistive technology (aria-hidden, such as the drawn app screens),
// controls that only appear with JavaScript ([hidden]), icons, and the
// small English chapter labels. A drawn diagram (role="img", such as the
// offline guide's) reads as its label, as assistive technology reads it.

import { URL } from 'node:url';

const SKIP = 'script, style, svg, template, [hidden], [aria-hidden="true"], .rb-eyebrow, .proof-bar';
const ELEMENT = 1;
const TEXT = 3;

const squash = (text) => text.replace(/\s+/g, ' ').trim();
const escapeCell = (text) => text.replaceAll('|', '\\|');

/**
 * The Markdown text of one page's `main` element.
 * @param {Document} doc a built page
 * @param {string} pageUrl the page's own absolute URL, which relative links resolve against
 * @returns {string}
 */
export function pageToMarkdown(doc, pageUrl) {
  // A "\n" in the copy becomes a <br>: a space between English words, nothing
  // between Japanese ones.
  const lineBreak = doc.documentElement.getAttribute('lang') === 'ja' ? '' : ' ';
  const absolute = (url) => new URL(url, pageUrl).href;
  const link = (a) => `[${squash(inline(a))}](${absolute(a.getAttribute('href'))})`;
  const image = (img) =>
    img.getAttribute('alt') ? `![${img.getAttribute('alt')}](${absolute(img.getAttribute('src'))})` : '';

  function inline(node) {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === TEXT) {
        out += child.textContent;
      } else if (child.nodeType === ELEMENT && !child.matches(SKIP)) {
        if (child.tagName === 'BR') {
          out += lineBreak;
        } else if (child.tagName === 'A') {
          out += link(child);
        } else if (child.tagName === 'S' || child.tagName === 'DEL') {
          out += `~~${squash(inline(child))}~~`;
        } else if (child.tagName === 'IMG') {
          out += ` ${image(child)} `;
        } else {
          out += inline(child);
        }
      }
    }
    return out;
  }

  const blocks = [];
  const push = (block) => {
    if (block) blocks.push(block);
  };
  const isBlock = (el) =>
    /^(H[1-6]|P|UL|OL|LI|TABLE|DETAILS|FIGURE|FIGCAPTION|SECTION|DIV|ARTICLE|BLOCKQUOTE)$/.test(el.tagName);
  const visibleChildren = (el) => [...el.children].filter((child) => !child.matches(SKIP));
  // Links side by side with no text of their own around them.
  const isLinkRow = (el) =>
    visibleChildren(el).length > 0 &&
    [...el.childNodes].every((node) =>
      node.nodeType === ELEMENT ? node.tagName === 'A' || node.matches(SKIP) : !node.textContent.trim(),
    );

  function list(el) {
    const ordered = el.tagName === 'OL';
    let items = [];
    const flush = () => {
      push(items.join('\n'));
      items = [];
    };
    for (const li of visibleChildren(el)) {
      if (visibleChildren(li).some(isBlock)) {
        // An item with its own heading and text reads as a small section.
        flush();
        walk(li);
      } else {
        const text = squash(inline(li));
        if (text) items.push(`${ordered ? `${items.length + 1}.` : '-'} ${text}`);
      }
    }
    flush();
  }

  function table(el) {
    const rows = [...el.querySelectorAll('tr')].map((tr) =>
      [...tr.children].map((cell) => escapeCell(squash(inline(cell)))),
    );
    if (!rows.length) return;
    const [head, ...body] = rows;
    push([head, head.map(() => '---'), ...body].map((cells) => `| ${cells.join(' | ')} |`).join('\n'));
  }

  function walk(el) {
    for (const child of visibleChildren(el)) {
      const heading = /^H([1-6])$/.exec(child.tagName);
      if (heading) {
        push(`${'#'.repeat(Number(heading[1]))} ${squash(inline(child))}`);
      } else if (child.tagName === 'IMG') {
        push(image(child));
      } else if (child.getAttribute('role') === 'img') {
        push(squash(child.getAttribute('aria-label') ?? ''));
      } else if (child.tagName === 'UL' || child.tagName === 'OL') {
        list(child);
      } else if (child.tagName === 'TABLE') {
        table(child);
      } else if (child.tagName === 'DETAILS') {
        // A question and its answer: the question is a heading one level
        // below the section's own.
        const summary = child.querySelector('summary');
        push(`### ${squash(inline(summary))}`);
        for (const part of visibleChildren(child)) if (part !== summary) push(squash(inline(part)));
      } else if (isLinkRow(child)) {
        // A row of links, such as the calls to action.
        push(
          visibleChildren(child)
            .map((a) => `- ${link(a)}`)
            .join('\n'),
        );
      } else if (visibleChildren(child).some(isBlock)) {
        walk(child);
      } else {
        push(squash(inline(child)));
      }
    }
  }

  const main = doc.querySelector('main');
  if (main) walk(main);
  return blocks.join('\n\n') + '\n';
}
