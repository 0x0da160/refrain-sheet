// SPDX-License-Identifier: MIT
// Guards the hosted page's search title and description (scripts/lib/hosted-page.mjs).
// Only the hosted build applies them; the offline build's index.html keeps its
// own title and carries no description.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyHostedPageMetadata, HOSTED_DESCRIPTION, HOSTED_TITLE } from '../../scripts/lib/hosted-page.mjs';

const INDEX_HTML = readFileSync('index.html', 'utf8');

describe('hosted page metadata', () => {
  it('leaves the source index.html with its own English title and no description', () => {
    expect(INDEX_HTML).toContain(
      '<title>Refrain Sheet — A local-first, format-preserving CSV and spreadsheet editor</title>',
    );
    expect(INDEX_HTML).not.toContain('name="description"');
  });

  it('replaces the title and adds one description', () => {
    const html = applyHostedPageMetadata(INDEX_HTML);
    expect(html.match(/<title>[^<]*<\/title>/g)).toEqual([`<title>${HOSTED_TITLE}</title>`]);
    expect(html.match(/<meta name="description" content="[^"]*" \/>/g)).toEqual([
      `<meta name="description" content="${HOSTED_DESCRIPTION}" />`,
    ]);
    expect(html).not.toContain('A local-first, format-preserving CSV and spreadsheet editor');
  });

  it('changes nothing else in the page', () => {
    const html = applyHostedPageMetadata(INDEX_HTML);
    const strip = (page: string) =>
      page.replace(/<title>[^<]*<\/title>/, '').replace(/\n {4}<meta name="description"[^>]*>/, '');
    expect(strip(html)).toBe(strip(INDEX_HTML));
  });

  it('leads with the name and Japanese, and ends with English', () => {
    expect(HOSTED_TITLE.startsWith('Refrain Sheet — CSVを壊さず編集できる')).toBe(true);
    expect(HOSTED_DESCRIPTION.startsWith('CSVを壊さず編集できる')).toBe(true);
    for (const text of [HOSTED_TITLE, HOSTED_DESCRIPTION]) {
      expect(text).toContain('CSV editor');
    }
  });

  it('needs no escaping, so the page shows the text exactly as written', () => {
    for (const text of [HOSTED_TITLE, HOSTED_DESCRIPTION]) {
      expect(text).not.toMatch(/[&<>"]/);
    }
  });

  it('refuses a page with no title or one that already has a description', () => {
    expect(() => applyHostedPageMetadata('<html><head></head></html>')).toThrow(/exactly one <title>/);
    expect(() =>
      applyHostedPageMetadata('<head><title>x</title><meta name="description" content="y" /></head>'),
    ).toThrow(/already has a description/);
  });
});
