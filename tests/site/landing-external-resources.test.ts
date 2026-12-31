// SPDX-License-Identifier: MIT
// Guards the landing page against reintroducing an external network
// dependency (Google Fonts) or the incorrect "unofficial page" disclaimer,
// and guards the one intentional external dependency it does have — Google
// Analytics — so it can only ever load behind explicit visitor consent.
// `fs` is declared ambiently in tests/support/node-shims.d.ts (no @types/node needed).
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';

// The index page is a skeleton that includes one partial per section; the
// header, footer and consent banner partials are shared by every page.
const PARTIALS = [
  'header',
  'hero',
  'why',
  'csv',
  'use',
  'features',
  'xlsx',
  'text',
  'mobile',
  'security',
  'offline',
  'compare',
  'faq',
  'start',
  'footer',
  'consent',
];
const template = [
  'site/template.html',
  'site/privacy.html',
  'site/terms.html',
  'site/it-review.html',
  'site/404.html',
  ...PARTIALS.map((name) => `site/partials/${name}.html`),
]
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const consentBanner = readFileSync('site/partials/consent.html', 'utf8');
const styles = readFileSync('site/styles.css', 'utf8');
const i18n = readFileSync('site/i18n.js', 'utf8');
const consent = readFileSync('site/consent.js', 'utf8');

describe('landing page has no external resource dependency', () => {
  it('does not reference the Google Fonts CDN', () => {
    for (const source of [template, styles, i18n]) {
      expect(source).not.toMatch(/fonts\.googleapis\.com/);
      expect(source).not.toMatch(/fonts\.gstatic\.com/);
    }
  });

  it('has no CSS @import (the only way a stylesheet could fetch a remote resource)', () => {
    expect(styles).not.toMatch(/@import/);
  });
});

describe('landing page footer does not claim to be unofficial', () => {
  it('does not describe the page as unofficial, in either language', () => {
    expect(template).not.toMatch(/非公式/);
    expect(i18n).not.toMatch(/非公式/);
    expect(i18n).not.toMatch(/unofficial/i);
  });
});

describe('landing page analytics is consent-gated', () => {
  it('never references googletagmanager.com in the static template or styles', () => {
    // Only site/consent.js may reference it, and only from behind
    // the consent checks asserted below — the pre-rendered HTML/CSS must
    // never load it unconditionally.
    expect(template).not.toMatch(/googletagmanager\.com/);
    expect(styles).not.toMatch(/googletagmanager\.com/);
  });

  it('only appends the gtag.js script from inside loadGtag()', () => {
    const loadGtagBody = consent.match(/function loadGtag\(\) \{([\s\S]*?)\n {2}\}/)?.[1];
    expect(loadGtagBody).toBeDefined();
    expect(loadGtagBody).toMatch(/googletagmanager\.com/);
    expect(loadGtagBody).toMatch(/document\.head\.appendChild/);

    // No other function in the file calls appendChild — the only way a
    // <script> element reaches the document is through loadGtag().
    const withoutLoadGtag = consent.replace(/function loadGtag\(\) \{[\s\S]*?\n {2}\}/, '');
    expect(withoutLoadGtag).not.toMatch(/appendChild/);
  });

  it('only calls loadGtag() from behind an explicit accept or a stored "granted" choice', () => {
    expect(consent).toMatch(/if \(accepted\) loadGtag\(\);/);
    expect(consent).toMatch(/if \(choice === 'granted'\) \{\s*loadGtag\(\);/);
  });

  it('shows the consent banner hidden by default, so it never flashes as loaded', () => {
    expect(consentBanner).toMatch(/<div class="cookie-consent" hidden id="cookie-consent"/);
    for (const page of [
      'site/template.html',
      'site/privacy.html',
      'site/terms.html',
      'site/it-review.html',
      'site/404.html',
    ]) {
      expect(readFileSync(page, 'utf8'), page).toMatch(/<!-- @include partials\/consent\.html -->/);
    }
  });

  it('has matching consent and cookie-settings copy in both locales', () => {
    for (const key of ['consent.text', 'consent.decline', 'consent.accept', 'footer.privacy']) {
      const matches = i18n.match(new RegExp(`'${key.replace('.', '\\.')}':`, 'g'));
      expect(matches, `expected 2 occurrences (ja + en) of "${key}"`).toHaveLength(2);
    }
  });
});
