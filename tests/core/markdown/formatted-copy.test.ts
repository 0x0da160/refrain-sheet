// SPDX-License-Identifier: MIT
/** What goes on the clipboard when formatted Markdown is copied (`copiedAsFormatted`): text, and HTML beside it. */
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../../../src/core/markdown';
import { copiedAsFormatted } from '../../../src/core/markdown/formatted-copy';

const copied = (source: string): { text: string; html: string } => copiedAsFormatted(parseMarkdown(source));

/** One data cell of a one-column table with `text` in it. */
const cell = (text: string): string =>
  /<tbody><tr>(.*)<\/tr><\/tbody>/.exec(copied(`| a |\n| --- |\n| ${text} |`).html)![1];

describe('a copied table', () => {
  it('is tab-separated text, a cell with a line break or a quote in quotes', () => {
    const { text } = copied('| Item | Qty |\n| --- | --- |\n| りんご | 30 |\n| a<br>b | say "x" |');
    expect(text).toBe('Item\tQty\nりんご\t30\n"a\nb"\t"say ""x"""');
  });

  it('is an HTML table beside it, with its alignment and marks', () => {
    const { html } = copied('| Item | Qty |\n| --- | ---: |\n| **a** | [b](https://example.com/) |');
    expect(html).toBe(
      '<meta charset="utf-8"><table>' +
        '<thead><tr><th>Item</th><th style="text-align:right">Qty</th></tr></thead>' +
        '<tbody><tr><td><strong>a</strong></td>' +
        '<td style="text-align:right"><a href="https://example.com/">b</a></td></tr></tbody></table>',
    );
  });

  it('says which cells are text, so a spreadsheet does not change them', () => {
    for (const text of ['007', '=1+1', '+cmd', '@sum', '1234567890123456']) {
      expect(cell(text), text).toContain(`mso-number-format:'\\@'`);
      expect(cell(text), text).toContain('data-sheets-value=');
    }
    for (const text of ['30', '1,200', '-5', '+3.5', '12%', '0', '0.5', '2026-11-01', 'りんご', '-']) {
      expect(cell(text), text).toBe(`<td>${text}</td>`);
    }
  });

  it('keeps a line break inside its cell', () => {
    expect(cell('a<br>b')).toBe('<td>a<br style="mso-data-placement:same-cell">b</td>');
  });
});

describe('other copied blocks', () => {
  it('are plain text without the Markdown marks', () => {
    const { text } = copied(
      '# Title\n\nSome **bold** text.\n\n- a\n- b\n\n1. c\n2. d\n\n- [x] e\n- [ ] f\n\n> g',
    );
    expect(text).toBe('Title\n\nSome bold text.\n\n- a\n- b\n\n1. c\n2. d\n\n☑ e\n☐ f\n\ng');
  });

  it('never let text from the document become markup', () => {
    const { html } = copied('A <script>alert(1)</script> & "b"\n\n`<i>`\n\n```\n<b>\n```');
    expect(html).not.toMatch(/<script|<i>|<b>/i);
    expect(html).toContain('&lt;script&gt;');
  });

  it('link only to addresses another app can open', () => {
    expect(copied('[a](notes.md) [b](mailto:x@example.com)').html).toBe(
      '<meta charset="utf-8"><p>a <a href="mailto:x@example.com">b</a></p>',
    );
  });
});
