// SPDX-License-Identifier: MIT
/**
 * The response headers of the app and the landing site
 * (`scripts/lib/site-headers.mjs`), written as the `_headers` file that
 * Cloudflare Pages reads.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { selectPrecacheList } from '../../scripts/lib/pwa.mjs';
import {
  APP_HEADERS,
  HEADERS_FILE,
  headersFile,
  headersForEveryAddress,
  landingHeaders,
} from '../../scripts/lib/site-headers.mjs';

const SCRIPT = "document.documentElement.setAttribute('data-theme', 'dark');";
const STYLE = '--kept: 1; --total: 2';
const landing = landingHeaders({ scripts: [SCRIPT, SCRIPT], styles: [STYLE] });
const directives = (policy: string): Map<string, string[]> =>
  new Map(policy.split('; ').map((part) => [part.split(' ')[0], part.split(' ').slice(1)]));

describe('the headers of both sites', () => {
  it.each([
    ['app', APP_HEADERS],
    ['landing', landing],
  ])('%s: HTTPS only, in no frame, and without the device features no page uses', (_name, headers) => {
    expect(headers['Strict-Transport-Security']).toMatch(/^max-age=\d{8,}$/);
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(headers['Permissions-Policy'].split(', ')).toContain('camera=()');
    expect(headers['Permissions-Policy']).not.toContain('clipboard'); // copy and paste need it
  });

  it('leaves the rest of the app policy to the page, which holds it for a page without headers too', () => {
    expect(APP_HEADERS['Content-Security-Policy']).toBe("frame-ancestors 'none'");
  });
});

describe('the landing site policy', () => {
  const policy = directives(landing['Content-Security-Policy']);

  it('allows the inline code of the pages by its hash, once each, and no other', () => {
    const hash = (text: string): string => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
    expect(policy.get('script-src')).toEqual(["'self'", hash(SCRIPT), 'https://www.googletagmanager.com']);
    expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-hashes'", hash(STYLE)]);
    expect(landing['Content-Security-Policy']).not.toMatch(/'unsafe-(?:inline|eval)'|\bhttps?:(?!\/\/)| \* /);
  });

  it('refuses everything it does not name', () => {
    expect(policy.get('default-src')).toEqual(["'none'"]);
    expect(policy.get('base-uri')).toEqual(["'none'"]);
    expect(policy.get('form-action')).toEqual(["'none'"]);
  });
});

describe('the headers file', () => {
  const text = headersFile([
    ['/*', APP_HEADERS],
    ['/llms.txt', { 'X-Robots-Tag': 'noindex' }],
  ]);

  it('holds a rule for each address pattern, which a local server can read back', () => {
    expect(text.startsWith('/*\n  Strict-Transport-Security: max-age=')).toBe(true);
    expect(text.endsWith('\n\n/llms.txt\n  X-Robots-Tag: noindex\n')).toBe(true);
    expect(headersForEveryAddress(text)).toEqual(APP_HEADERS);
    expect(headersForEveryAddress('/a\n  X: 1\n')).toEqual({});
  });

  it('refuses a line Pages would drop', () => {
    expect(() => headersFile([['/*', { 'X-Long': 'x'.repeat(2000) }]])).toThrow('over 2000 characters');
  });

  it('is never precached: the host does not serve it, and one missing file would stop the worker', () => {
    expect(selectPrecacheList(['index.html', HEADERS_FILE])).toEqual(['index.html']);
  });
});
