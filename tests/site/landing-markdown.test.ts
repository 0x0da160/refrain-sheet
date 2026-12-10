// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// Covers the reader that turns a built landing page into the Markdown of
// llms-full.txt (scripts/build/landing-markdown.mjs): it must keep what the
// page says, in the page's own order and structure, and leave out what a
// reader cannot see as text.
import { describe, expect, it } from 'vitest';
import { pageToMarkdown } from '../../scripts/build/landing-markdown.mjs';

const page = (lang: string, main: string): Document =>
  new DOMParser().parseFromString(
    `<html lang="${lang}"><body><main>${main}</main></body></html>`,
    'text/html',
  );
const URL_EN = 'https://refrain-sheet.com/en/';

describe('pageToMarkdown', () => {
  it('keeps headings, paragraphs and the order they come in', () => {
    const md = pageToMarkdown(
      page(
        'en',
        '<section><h1>Title</h1><p>Lead   text\n  here.</p><h2>Part</h2><h3>Point</h3><p>Body.</p></section>',
      ),
      URL_EN,
    );
    expect(md).toBe('# Title\n\nLead text here.\n\n## Part\n\n### Point\n\nBody.\n');
  });

  it('turns a <br> into a space between English words and into nothing between Japanese ones', () => {
    expect(pageToMarkdown(page('en', '<h2>Only the cells<br>you edit</h2>'), URL_EN)).toBe(
      '## Only the cells you edit\n',
    );
    expect(pageToMarkdown(page('ja', '<h2>変わるのは、<br>直したセルだけ。</h2>'), URL_EN)).toBe(
      '## 変わるのは、直したセルだけ。\n',
    );
  });

  it('writes simple lists as lists, and an item with its own heading as a small section', () => {
    const md = pageToMarkdown(
      page(
        'en',
        '<ul><li>Leading zeros: kept</li><li>Encoding: kept</li></ul>' +
          '<ol><li>Open</li><li>Edit</li></ol>' +
          '<ul><li><h3>Sort</h3><p>By up to eight columns.</p></li></ul>',
      ),
      URL_EN,
    );
    expect(md).toBe(
      '- Leading zeros: kept\n- Encoding: kept\n\n1. Open\n2. Edit\n\n### Sort\n\nBy up to eight columns.\n',
    );
  });

  it('reads a drawn diagram (role="img") as its label, not as the names drawn in it', () => {
    const md = pageToMarkdown(
      page(
        'en',
        '<ol><li><div role="img" aria-label="The files, with a mark on the .zip">' +
          '<p>Assets</p><ul><li>a.zip</li><li>b.json</li></ul></div>' +
          '<h3>Download the ZIP</h3><p>Click the .zip.</p></li></ol>',
      ),
      URL_EN,
    );
    expect(md).toBe('The files, with a mark on the .zip\n\n### Download the ZIP\n\nClick the .zip.\n');
  });

  it('writes a table as a Markdown table, escaping a | in a cell', () => {
    const md = pageToMarkdown(
      page(
        'en',
        '<table><thead><tr><th>What</th><th>Here</th></tr></thead>' +
          '<tbody><tr><th>A|B</th><td><span>kept</span></td></tr></tbody></table>',
      ),
      URL_EN,
    );
    expect(md).toBe('| What | Here |\n| --- | --- |\n| A\\|B | kept |\n');
  });

  it('writes each FAQ entry as a heading and its answer', () => {
    const md = pageToMarkdown(
      page('en', '<details class="qa"><summary>Is it free?</summary><p>Yes.</p></details>'),
      URL_EN,
    );
    expect(md).toBe('### Is it free?\n\nYes.\n');
  });

  it('makes links and images absolute, and lists a row of links', () => {
    const md = pageToMarkdown(
      page(
        'en',
        '<p>See <a href="../privacy.html">the policy</a>.</p>' +
          '<div class="rb-actions"><a href="https://app.refrain-sheet.com/">Open</a><a href="./#faq">FAQ</a></div>' +
          '<figure><img alt="The app" src="../assets/a.webp?v=1"><figcaption>Caption.</figcaption></figure>' +
          '<figure><img alt="" src="decor.png"></figure>',
      ),
      URL_EN,
    );
    expect(md).toBe(
      'See [the policy](https://refrain-sheet.com/privacy.html).\n\n' +
        '- [Open](https://app.refrain-sheet.com/)\n- [FAQ](https://refrain-sheet.com/en/#faq)\n\n' +
        '![The app](https://refrain-sheet.com/assets/a.webp?v=1)\n\nCaption.\n',
    );
  });

  it('marks struck-out text, and leaves out what is hidden, decorative or a chapter label', () => {
    const md = pageToMarkdown(
      page(
        'en',
        '<p class="rb-eyebrow">01 Why</p>' +
          '<p>May turn into <s>12</s></p>' +
          '<div aria-hidden="true"><p>Drawn app screen</p></div>' +
          '<div hidden><button>Switch</button></div>' +
          '<p>Icon <svg><text>x</text></svg>here</p>',
      ),
      URL_EN,
    );
    expect(md).toBe('May turn into ~~12~~\n\nIcon here\n');
  });
});
